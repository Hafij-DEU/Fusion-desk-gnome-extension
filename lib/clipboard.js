// Clipboard history with search, private mode and optional persistence.
// Copied images are kept too: each is saved once as a file (named by its
// checksum) and the history holds a link to it, so it can be pasted later or
// its file path copied.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {listDir, readText} from './files.js';
import {Accelerators} from './accelerators.js';
import {looksSecret} from './secrets.js';
import {EMOJI_GROUPS, KAOMOJI, SYMBOL_GROUPS} from './clipboardData.js';

const KEYBINDINGS_SCHEMA = 'org.gnome.shell.keybindings';
const PASTE_DELAY = 90; // ms the window keeps focus, after the menu let go, before Ctrl+V is sent
const PASTE_WAIT = 3000; // ms, give up when the window never gets focus back
const KEY_GAP = 12; // ms between the synthetic key events
const HELD_MODIFIERS = Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.MOD4_MASK |
    Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.SHIFT_MASK;
// Evdev key codes: they work whatever the keyboard layout (keyvals fail on layouts without a Latin V).
const KEY_CTRL = 29, KEY_SHIFT = 42, KEY_V = 47;
// Terminals paste with Ctrl+Shift+V (Ctrl+V is a control character there).
const TERMINAL = /terminal|ptyxis|kgx|console|tilix|kitty|alacritty|konsole|xterm|terminator|wezterm|foot|blackbox|guake|tilda|warp/i;
const SUPER_V = /^<super>v$/i;
const CACHE = GLib.build_filenamev([GLib.get_user_cache_dir(), 'fusion-desk', 'clipboard.json']);
// Password managers (KeePassXC, KDE) mark secrets with this type; they are never recorded.
const SECRET_HINT = 'x-kde-passwordManagerHint';
const IMAGES = GLib.build_filenamev([GLib.get_user_data_dir(), 'fusion-desk', 'clipboard-images']);
// Preferred image types, best first; any other image/* is taken as a last resort.
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'];
const TEXT_TYPES = ['text/plain', 'text/plain;charset=utf-8', 'UTF8_STRING', 'STRING', 'TEXT'];
const MAX_IMAGE = 25 * 1024 * 1024; // bytes

/** History entries are strings (text) or {image, mime, width, height} (a saved image). */
const isImage = entry => typeof entry === 'object';
const sameEntry = (a, b) => (isImage(a) && isImage(b) ? a.image === b.image : a === b);
const searchText = entry => (isImage(entry) ? `image ${entry.width}×${entry.height}` : entry);

Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');
Gio._promisify(Gio.File.prototype, 'load_bytes_async', 'load_bytes_finish');
Gio._promisify(Gio.File.prototype, 'delete_async', 'delete_finish');

function deleteFile(path) {
    Gio.File.new_for_path(path).delete_async(GLib.PRIORITY_DEFAULT, null).catch(() => {});
}

/** Delete the saved history and its image files (used when the screen locks). */
function wipeStoredHistory() {
    deleteFile(CACHE);
    listDir(IMAGES).then(names => names.forEach(name => deleteFile(GLib.build_filenamev([IMAGES, name]))))
        .catch(() => {});
}

const TABS = [
    {id: 'emoji', icon: 'face-smile-symbolic', name: 'Emoji'},
    {id: 'kaomoji', text: ';-)', name: 'Kaomoji'},
    {id: 'symbols', text: 'Ω', name: 'Symbols'},
    {id: 'clipboard', icon: 'edit-paste-symbolic', name: 'Clipboard history'},
];
const PIN_ICON = 'view-pin-symbolic';
const RECENT_EMOJI = 16;
const PREVIEW_LINES = 3;
const PREVIEW_CHARS = 240;

/** Key of an entry in the pinned list. */
const entryKey = entry => (isImage(entry) ? `image:${entry.image}` : `text:${entry}`);

/** First lines of a text entry for its card (long lines wrap, so they are cut too). */
function preview(text) {
    const lines = text.replace(/\t/g, '    ').split('\n').map(l => l.trimEnd());
    while (lines.length && !lines[0].trim())
        lines.shift();
    let shown = lines.slice(0, PREVIEW_LINES).join('\n');
    if (shown.length > PREVIEW_CHARS)
        shown = shown.slice(0, PREVIEW_CHARS);
    return shown.length < text.trim().length ? `${shown.trimEnd()}…` : shown;
}

const ClipboardButton = GObject.registerClass(
class FusionClipboard extends PanelMenu.Button {
    _init(ext) {
        super._init(0.5, 'Fusion Clipboard', false);
        this._settings = ext.settings;
        // History lives in extension state so rebuilding the button keeps it.
        if (!ext.state.clipboard) {
            ext.state.clipboard = {items: [], pinned: [], recentEmoji: [], paused: false};
            this._load(ext.state.clipboard);
        }
        this._store = ext.state.clipboard;
        this._store.pinned ??= [];
        this._store.recentEmoji ??= [];
        this._tab = 'clipboard';

        this.add_child(new St.Icon({icon_name: 'edit-paste-symbolic', style_class: 'system-status-icon'}));
        this.menu.actor.add_style_class_name('fusion-clip-menu');

        const panel = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-clip-panel', x_expand: true});

        // Tab strip like the Win+V panel: emoji, kaomoji, symbols, clipboard.
        const tabs = new St.BoxLayout({style_class: 'fusion-clip-tabs'});
        this._tabButtons = new Map();
        for (const tab of TABS) {
            const button = new St.Button({
                style_class: 'fusion-clip-tab',
                can_focus: true,
                toggle_mode: true,
                accessible_name: tab.name,
                child: tab.icon
                    ? new St.Icon({icon_name: tab.icon, icon_size: 16})
                    : new St.Label({text: tab.text, y_align: Clutter.ActorAlign.CENTER}),
            });
            button.connect('clicked', () => this._showTab(tab.id));
            tabs.add_child(button);
            this._tabButtons.set(tab.id, button);
        }
        panel.add_child(tabs);

        this._search = new St.Entry({hint_text: 'Search clipboard…', can_focus: true, x_expand: true, style_class: 'fusion-clip-search'});
        this._search.set_primary_icon(new St.Icon({icon_name: 'edit-find-symbolic', style_class: 'fusion-clip-search-icon'}));
        this._search.clutter_text.connect('text-changed', () => this._render());
        this._search.clutter_text.connect('activate', () => this._activateFirst());
        panel.add_child(this._search);

        // "Clipboard" heading with Clear all, as on Windows.
        this._header = new St.BoxLayout({style_class: 'fusion-clip-header'});
        this._title = new St.Label({text: 'Clipboard', style_class: 'fusion-clip-title', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this._header.add_child(this._title);
        this._clearButton = new St.Button({label: 'Clear all', style_class: 'fusion-clip-clear', can_focus: true});
        this._clearButton.connect('clicked', () => this._clear());
        this._header.add_child(this._clearButton);
        panel.add_child(this._header);

        this._list = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-clip-list'});
        const scroll = new St.ScrollView({
            style_class: 'fusion-clip-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            x_expand: true,
        });
        scroll.set_child(this._list);
        this._scroll = scroll;
        panel.add_child(scroll);

        // Private mode stays one tap away, at the bottom.
        this._privateRow = new St.BoxLayout({style_class: 'fusion-clip-footer'});
        this._privateRow.add_child(new St.Label({text: 'Private mode (pause recording)', x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
        this._pauseSwitch = new PopupMenu.Switch(this._store.paused);
        const pauseButton = new St.Button({child: this._pauseSwitch, can_focus: true, accessible_name: 'Private mode', style_class: 'fusion-clip-switch'});
        pauseButton.connect('clicked', () => {
            this._pauseSwitch.toggle();
            this._store.paused = this._pauseSwitch.state;
        });
        this._privateRow.add_child(pauseButton);
        panel.add_child(this._privateRow);

        const wrap = new PopupMenu.PopupMenuSection();
        wrap.actor.add_child(panel);
        this.menu.addMenuItem(wrap);

        this.menu.connectObject('open-state-changed', (_m, open) => {
            if (!open) {
                // The next open (Super+V) starts on the clipboard, like Win+V. The
                // list is built before the menu opens, so it is placed at its size.
                this._showTab('clipboard');
            } else {
                this._pauseSwitch.state = this._store.paused;
                if (this._focusId)
                    GLib.source_remove(this._focusId);
                this._focusId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                    this._focusId = 0;
                    this._search.grab_key_focus();
                    return GLib.SOURCE_REMOVE;
                });
            }
        }, this);

        global.display.get_selection().connectObject('owner-changed', (_sel, type) => {
            if (type === Meta.SelectionType.SELECTION_CLIPBOARD)
                this._fetch();
        }, this);
        this._showTab('clipboard');
    }

    _showTab(id) {
        this._tab = id;
        for (const [tab, button] of this._tabButtons)
            button.checked = tab === id;
        const clip = id === 'clipboard';
        this._search.visible = clip || id === 'emoji';
        this._search.hint_text = clip ? 'Search clipboard…' : 'Search emoji…';
        this._search.text = '';
        this._header.visible = true;
        this._title.text = TABS.find(t => t.id === id).name.replace(' history', '');
        this._clearButton.visible = clip;
        this._privateRow.visible = clip;
        this._render();
        this._scroll.vadjustment.value = 0;
    }

    _fetch() {
        if (this._store.paused)
            return;
        const clipboard = St.Clipboard.get_default();
        const mimes = clipboard.get_mimetypes(St.ClipboardType.CLIPBOARD);
        if (mimes.includes(SECRET_HINT))
            return;
        // Text wins when both are offered (office apps add a picture of the selection).
        const image = !mimes.some(m => TEXT_TYPES.includes(m)) && this._settings.get_boolean('clipboard-images') &&
            (IMAGE_TYPES.find(m => mimes.includes(m)) ?? mimes.find(m => m.startsWith('image/') && !m.includes('svg')));
        if (image) {
            clipboard.get_content(St.ClipboardType.CLIPBOARD, image, (_c, bytes) => {
                if (!this._destroyed && !this._store.paused)
                    this._keepImage(image, bytes).catch(e => console.warn(`Fusion Desk: clipboard image not kept: ${e.message}`));
            });
            return;
        }
        clipboard.get_text(St.ClipboardType.CLIPBOARD, (_c, text) => {
            if (this._destroyed || !text || !text.trim() || this._store.paused)
                return;
            // The file path of an image entry, copied from its link button, or an
            // emoji / symbol that went through the clipboard to reach the window.
            if (text === this._ownLink || text === this._ownInsert)
                return;
            // Tokens, API keys and private keys copied from terminals or browsers.
            if (this._settings.get_boolean('clipboard-skip-secrets') && looksSecret(text))
                return;
            this._add(text);
        });
    }

    /** Save the image once (by checksum) and put a link to it at the top. */
    async _keepImage(mime, bytes) {
        const size = bytes?.get_size() ?? 0;
        if (!size || size > MAX_IMAGE)
            return;
        const sum = GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA1, bytes);
        const ext = mime.split('/')[1].replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '').slice(0, 5) || 'img';
        const path = GLib.build_filenamev([IMAGES, `${sum}.${ext}`]);
        if (!GLib.file_test(path, GLib.FileTest.EXISTS)) {
            GLib.mkdir_with_parents(IMAGES, 0o700);
            await Gio.File.new_for_path(path).replace_contents_bytes_async(bytes, null, false,
                Gio.FileCreateFlags.PRIVATE, null);
        }
        if (this._destroyed || this._store.paused)
            return;
        const [, width = 0, height = 0] = GdkPixbuf.Pixbuf.get_file_info(path) ?? [];
        this._add({image: path, mime, width, height});
    }

    _isPinned(entry) {
        return this._store.pinned.includes(entryKey(entry));
    }

    /** Put `entry` at the top of the history (moving it if it is already there). */
    _add(entry) {
        const items = this._store.items;
        const idx = items.findIndex(e => sameEntry(e, entry));
        if (idx === 0)
            return;
        if (idx >= 0)
            items.splice(idx, 1);
        items.unshift(entry);
        this._trim();
        this._save();
        if (this._tab === 'clipboard')
            this._render();
    }

    /**
     * Keep the history at its size; pinned entries never fall off (and do not
     * count). Files of images that fall off are deleted.
     */
    _trim() {
        const size = this._settings.get_int('clipboard-size');
        let unpinned = 0;
        const dropped = [];
        this._store.items = this._store.items.filter(e => {
            if (this._isPinned(e) || ++unpinned <= size)
                return true;
            dropped.push(e);
            return false;
        });
        dropped.filter(isImage).forEach(e => this._forgetImage(e));
    }

    _forgetImage(entry) {
        if (!this._store.items.some(e => sameEntry(e, entry)))
            deleteFile(entry.image);
    }

    _remove(entry) {
        const i = this._store.items.findIndex(e => sameEntry(e, entry));
        if (i >= 0)
            this._store.items.splice(i, 1);
        this._store.pinned = this._store.pinned.filter(k => k !== entryKey(entry));
        if (isImage(entry))
            this._forgetImage(entry);
        this._save();
        this._render();
    }

    _togglePin(entry) {
        const key = entryKey(entry);
        const pinned = this._store.pinned.filter(k => k !== key);
        if (pinned.length === this._store.pinned.length)
            pinned.push(key);
        this._store.pinned = pinned;
        this._trim();
        this._save();
        this._render();
    }

    _filtered() {
        const q = this._search.text.toLowerCase();
        return q ? this._store.items.filter(e => searchText(e).toLowerCase().includes(q)) : this._store.items;
    }

    _activateFirst() {
        if (this._tab === 'clipboard') {
            const first = this._filtered()[0];
            if (first !== undefined)
                this._select(first);
        } else if (this._tab === 'emoji') {
            const first = this._emojiMatches()[0];
            if (first)
                this._insert(first[0], true);
        }
    }

    _render() {
        if (!this._list)
            return;
        this._list.destroy_all_children();
        if (this._tab === 'emoji')
            this._renderEmoji();
        else if (this._tab === 'kaomoji')
            this._renderChips(KAOMOJI, 'fusion-clip-kaomoji');
        else if (this._tab === 'symbols')
            this._renderSymbols();
        else
            this._renderClipboard();
    }

    _renderClipboard() {
        const items = this._filtered();
        const canClear = this._store.items.some(e => !this._isPinned(e));
        this._clearButton.reactive = canClear;
        if (canClear)
            this._clearButton.remove_style_pseudo_class('insensitive');
        else
            this._clearButton.add_style_pseudo_class('insensitive');
        if (!items.length) {
            const empty = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-clip-empty-box', x_expand: true});
            empty.add_child(new St.Icon({icon_name: 'edit-paste-symbolic', icon_size: 32, style_class: 'fusion-clip-empty-icon', x_align: Clutter.ActorAlign.CENTER}));
            empty.add_child(new St.Label({
                text: this._search.text ? 'No matches.' : "You'll see your clipboard history here once you've copied something.",
                style_class: 'fusion-clip-empty',
                x_align: Clutter.ActorAlign.CENTER,
            }));
            empty.get_last_child().clutter_text.line_wrap = true;
            this._list.add_child(empty);
            return;
        }
        for (const entry of items)
            this._list.add_child(this._card(entry));
    }

    /** One history entry as a card: the content, then pin / link / delete. */
    _card(entry) {
        const pinned = this._isPinned(entry);
        const card = new St.BoxLayout({style_class: 'fusion-clip-card', x_expand: true});
        if (pinned)
            card.add_style_class_name('pinned');
        const button = new St.Button({style_class: 'fusion-clip-item', can_focus: true, track_hover: true, x_expand: true});
        if (isImage(entry)) {
            const box = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-clip-image', x_expand: true});
            box.add_child(new St.Icon({
                gicon: Gio.FileIcon.new(Gio.File.new_for_path(entry.image)),
                icon_size: 112,
                style_class: 'fusion-clip-thumb',
                x_align: Clutter.ActorAlign.START,
            }));
            box.add_child(new St.Label({text: entry.width ? `Image · ${entry.width} × ${entry.height}` : 'Image', style_class: 'fusion-clip-meta'}));
            button.set_child(box);
        } else {
            const label = new St.Label({text: preview(entry), x_expand: true, x_align: Clutter.ActorAlign.START, style_class: 'fusion-clip-text'});
            label.clutter_text.line_wrap = true;
            label.clutter_text.line_wrap_mode = Pango.WrapMode.WORD_CHAR;
            label.clutter_text.ellipsize = Pango.EllipsizeMode.NONE;
            button.set_child(label);
        }
        button.connect('clicked', () => this._select(entry));
        card.add_child(button);

        const actions = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-clip-actions'});
        const action = (icon, name, cls, cb) => {
            const b = new St.Button({
                style_class: `fusion-clip-action ${cls}`,
                child: new St.Icon({icon_name: icon, icon_size: 14}),
                accessible_name: name,
                can_focus: true,
            });
            b.connect('clicked', cb);
            actions.add_child(b);
            return b;
        };
        const pin = action(PIN_ICON, pinned ? 'Unpin' : 'Pin', 'fusion-clip-pin', () => this._togglePin(entry));
        if (pinned)
            pin.add_style_class_name('checked');
        if (isImage(entry))
            action('insert-link-symbolic', 'Copy the file path', 'fusion-clip-link', () => this._copyLink(entry));
        action('edit-delete-symbolic', 'Delete', 'fusion-clip-delete', () => this._remove(entry));
        card.add_child(actions);
        return card;
    }

    _emojiMatches() {
        const q = this._search.text.trim().toLowerCase();
        const all = EMOJI_GROUPS.flatMap(([, list]) => list);
        return q ? all.filter(([, words]) => words.includes(q)) : [];
    }

    _grid(chars, styleClass, columns, onPick) {
        const grid = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-clip-grid'});
        let row = null;
        chars.forEach((ch, i) => {
            if (i % columns === 0) {
                row = new St.BoxLayout({style_class: 'fusion-clip-grid-row'});
                grid.add_child(row);
            }
            const b = new St.Button({label: ch, style_class: styleClass, can_focus: true, accessible_name: ch});
            b.connect('clicked', () => onPick(ch));
            row.add_child(b);
        });
        return grid;
    }

    _heading(text) {
        return new St.Label({text, style_class: 'fusion-clip-group'});
    }

    _renderEmoji() {
        const pick = ch => this._insert(ch, true);
        if (this._search.text.trim()) {
            const found = this._emojiMatches().map(([e]) => e);
            if (!found.length)
                this._list.add_child(new St.Label({text: 'No emoji found.', style_class: 'fusion-clip-empty'}));
            else
                this._list.add_child(this._grid(found, 'fusion-clip-emoji', 8, pick));
            return;
        }
        if (this._store.recentEmoji.length) {
            this._list.add_child(this._heading('Most recently used'));
            this._list.add_child(this._grid(this._store.recentEmoji, 'fusion-clip-emoji', 8, pick));
        }
        for (const [name, list] of EMOJI_GROUPS) {
            this._list.add_child(this._heading(name));
            this._list.add_child(this._grid(list.map(([e]) => e), 'fusion-clip-emoji', 8, pick));
        }
    }

    _renderChips(list, styleClass) {
        this._list.add_child(this._grid(list, styleClass, 3, s => this._insert(s)));
    }

    _renderSymbols() {
        for (const [name, chars] of SYMBOL_GROUPS) {
            this._list.add_child(this._heading(name));
            this._list.add_child(this._grid([...chars], 'fusion-clip-symbol', 8, s => this._insert(s)));
        }
    }

    _select(entry) {
        if (isImage(entry)) {
            this._selectImage(entry);
            return;
        }
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, entry);
        this.menu.close();
        if (this._settings.get_boolean('clipboard-auto-paste'))
            this._queuePaste();
    }

    /** Put the saved image back on the clipboard, ready to paste. */
    async _selectImage(entry) {
        this.menu.close();
        let bytes;
        try {
            [bytes] = await Gio.File.new_for_path(entry.image).load_bytes_async(null);
        } catch {
            Main.notify('Clipboard', 'This image is gone from disk.');
            this._remove(entry);
            return;
        }
        if (this._destroyed)
            return;
        St.Clipboard.get_default().set_content(St.ClipboardType.CLIPBOARD, entry.mime, bytes);
        if (this._settings.get_boolean('clipboard-auto-paste'))
            this._queuePaste();
    }

    /**
     * Type an emoji, kaomoji or symbol into the focused window: straight
     * through the input method when the window takes text input, else via
     * the clipboard (without adding it to the history) and Ctrl+V.
     */
    _insert(text, isEmoji = false) {
        if (isEmoji) {
            this._store.recentEmoji = [text, ...this._store.recentEmoji.filter(e => e !== text)].slice(0, RECENT_EMOJI);
            this._save();
        }
        this.menu.close();
        this._queuePaste(text);
    }

    /** Copy the image's file path, to paste it as a link (file pickers, terminals, chats). */
    _copyLink(entry) {
        this._ownLink = entry.image;
        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, entry.image);
        this.menu.close();
    }

    /**
     * Paste into the focused window once nothing holds the keyboard any more:
     * the menu has closed and let go of its grab, no other grab or modal
     * dialog is up, a window has focus and no modifier key is still held
     * (Super from Super+V would turn Ctrl+V into Super+Ctrl+V). With `text`,
     * that text is typed instead of the clipboard being pasted.
     */
    _queuePaste(text = null) {
        if (this._pasteId)
            GLib.source_remove(this._pasteId);
        const deadline = GLib.get_monotonic_time() + PASTE_WAIT * 1000;
        let readySince = 0;
        this._pasteId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, PASTE_DELAY / 3, () => {
            const win = global.display.focus_window;
            const [, , mods] = global.get_pointer();
            const busy = !win ? 'no focused window'
                : this.menu.isOpen ? 'menu still open'
                    : Main.modalCount > 0 ? `modal ${Main.modalCount}`
                        : global.stage.get_grab_actor?.() ? 'grab active'
                            : mods & HELD_MODIFIERS ? 'modifier held' : '';
            const now = GLib.get_monotonic_time();
            if (busy) {
                readySince = 0;
                if (now < deadline)
                    return GLib.SOURCE_CONTINUE;
                console.warn(`Fusion Desk: clipboard paste skipped (${busy})`);
                this._pasteId = 0;
                return GLib.SOURCE_REMOVE;
            }
            // Give the window a moment to get its keyboard focus back.
            readySince ||= now;
            const imReady = text && Main.inputMethod?.currentFocus;
            if (now - readySince < PASTE_DELAY * 1000 && !(imReady && now - readySince > PASTE_DELAY * 500))
                return GLib.SOURCE_CONTINUE;
            this._pasteId = 0;
            if (text) {
                if (imReady) {
                    Main.inputMethod.commit(text);
                    return GLib.SOURCE_REMOVE;
                }
                this._ownInsert = text;
                St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, text);
            }
            this._sendPaste(win);
            return GLib.SOURCE_REMOVE;
        });
    }

    /** Ctrl+V, or Ctrl+Shift+V in a terminal, a few ms apart so every app sees the modifier. */
    _sendPaste(win) {
        const ids = [win.get_wm_class(), win.get_wm_class_instance(), win.get_gtk_application_id(), win.get_sandboxed_app_id()];
        const keys = ids.some(id => id && TERMINAL.test(id)) ? [KEY_CTRL, KEY_SHIFT, KEY_V] : [KEY_CTRL, KEY_V];
        this._keyboard ??= Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const steps = [...keys.map(k => [k, Clutter.KeyState.PRESSED]),
            ...[...keys].reverse().map(k => [k, Clutter.KeyState.RELEASED])];
        const next = () => {
            const [key, state] = steps.shift();
            this._keyboard?.notify_key(GLib.get_monotonic_time(), key, state);
            if (!steps.length) {
                this._keyId = 0;
                return GLib.SOURCE_REMOVE;
            }
            return GLib.SOURCE_CONTINUE;
        };
        next();
        this._keyId = GLib.timeout_add(GLib.PRIORITY_HIGH, KEY_GAP, next);
    }

    /** Restore the saved history (only when "Remember after restart" is on). */
    async _load(store) {
        if (!this._settings.get_boolean('clipboard-persist')) {
            // Nothing is remembered: images from an earlier session are not needed.
            for (const name of await listDir(IMAGES))
                deleteFile(GLib.build_filenamev([IMAGES, name]));
            return;
        }
        const text = await readText(CACHE);
        if (!text || this._destroyed)
            return;
        try {
            let data = JSON.parse(text);
            // Version 1 saved the bare list; version 2 adds pins and recent emoji.
            if (!Array.isArray(data) && Array.isArray(data?.items)) {
                const pins = Array.isArray(data.pinned) ? data.pinned.filter(k => typeof k === 'string') : [];
                store.pinned = [...new Set([...store.pinned, ...pins])];
                if (Array.isArray(data.recentEmoji) && !store.recentEmoji.length)
                    store.recentEmoji = data.recentEmoji.filter(e => typeof e === 'string').slice(0, RECENT_EMOJI);
                data = data.items;
            }
            if (Array.isArray(data)) {
                // Keep anything copied while the file was loading in front.
                const valid = x => typeof x === 'string' || (typeof x?.image === 'string' &&
                    GLib.path_get_dirname(x.image) === IMAGES && typeof x.mime === 'string' &&
                    GLib.file_test(x.image, GLib.FileTest.EXISTS));
                const skip = this._settings.get_boolean('clipboard-skip-secrets');
                const kept = data.filter(x => valid(x) && !(skip && looksSecret(x)));
                const saved = kept.filter(x => !store.items.some(e => sameEntry(e, x)));
                store.items.push(...saved);
                // Pins of entries that are gone are dropped.
                store.pinned = store.pinned.filter(k => store.items.some(e => entryKey(e) === k));
                this._trim();
                // Secrets saved by an older version: rewrite the file without them.
                if (kept.length < data.length)
                    this._save();
            }
        } catch {
            // Corrupt cache: start empty.
        }
        if (this._tab === 'clipboard')
            this._render();
    }

    _save() {
        const file = Gio.File.new_for_path(CACHE);
        if (!this._settings.get_boolean('clipboard-persist')) {
            // Remembering is off: remove any old copy.
            deleteFile(CACHE);
            return;
        }
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(CACHE), 0o700);
            const {items, pinned, recentEmoji} = this._store;
            const bytes = new GLib.Bytes(new TextEncoder().encode(JSON.stringify({version: 2, items, pinned, recentEmoji})));
            file.replace_contents_bytes_async(bytes, null, false, Gio.FileCreateFlags.PRIVATE, null, (f, res) => {
                try {
                    f.replace_contents_finish(res);
                } catch (e) {
                    console.error('Fusion Desk: saving clipboard failed', e);
                }
            });
        } catch (e) {
            console.error('Fusion Desk: saving clipboard failed', e);
        }
    }

    /** Forget every entry except pinned ones (Clear all on Windows keeps pins too). */
    _clear() {
        const gone = this._store.items.filter(e => !this._isPinned(e));
        this._store.items = this._store.items.filter(e => this._isPinned(e));
        gone.filter(isImage).forEach(e => this._forgetImage(e));
        this._save();
        this._render();
    }

    _onDestroy() {
        this._destroyed = true;
        // GNOME disables extensions when the screen locks; with "Clear when the
        // screen locks" on, nothing copied before the lock survives it.
        if ((Main.sessionMode.isLocked || Main.screenShield?.locked) &&
            this._settings.get_boolean('clipboard-clear-on-lock'))
            wipeStoredHistory();
        if (this._pasteId)
            GLib.source_remove(this._pasteId);
        if (this._keyId)
            GLib.source_remove(this._keyId);
        if (this._focusId)
            GLib.source_remove(this._focusId);
        this._keyboard = null;
        global.display.get_selection().disconnectObject(this);
        this.menu.disconnectObject(this);
        this._search = this._list = null;
        super._onDestroy();
    }
});

/**
 * Super+V opens the clipboard history. GNOME binds Super+V (and Super+M) to the
 * notification list, so that binding is taken over while we run and its other
 * accelerators keep opening the notification list.
 */
class SuperVBinding {
    constructor(onClipboard) {
        const trayAccels = new Gio.Settings({schema_id: KEYBINDINGS_SCHEMA}).get_strv('toggle-message-tray');
        Main.wm.removeKeybinding('toggle-message-tray');
        this._keys = new Accelerators();
        this._keys.add('<Super>v', onClipboard);
        for (const accel of trayAccels) {
            if (!SUPER_V.test(accel))
                this._keys.add(accel, () => Main.panel.toggleCalendar());
        }
    }

    destroy() {
        this._keys.destroy();
        Main.wm.addKeybinding('toggle-message-tray',
            new Gio.Settings({schema_id: KEYBINDINGS_SCHEMA}),
            Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            Main.wm._toggleCalendar.bind(Main.wm));
    }
}

export class ClipboardHistory {
    constructor(ext) {
        this._button = new ClipboardButton(ext);
        Main.panel.addToStatusArea('fusion-clipboard', this._button, 0, 'right');
        // The icon can be hidden; history and Super+V keep working without it.
        this._iconVisible = ext.settings.get_boolean('clipboard-visible');
        if (this._iconVisible) {
            this.actor = this._button.container;
        } else {
            this._button.container.hide();
            this.actor = null;
        }
        this._button.menu.connectObject('open-state-changed', (_m, open) => {
            if (open && this._anchor)
                this._button.menu._boxPointer.setPosition(this._anchor, 0.5);
        }, this);
        if (ext.settings.get_boolean('clipboard-super-v'))
            this._superV = new SuperVBinding(() => this._toggle());
    }

    _toggle() {
        if (Main.overview.visible)
            Main.overview.hide();
        if (!this._iconVisible && !this._button.menu.isOpen) {
            // No icon to point at: open next to the mouse pointer, like Win+V.
            this._anchor ??= new St.Widget({width: 1, height: 1, opacity: 0, reactive: false});
            if (!this._anchor.get_parent())
                Main.uiGroup.add_child(this._anchor);
            const [x, y] = global.get_pointer();
            // Below the pointer when it fits, else above it, else as low as fits.
            const box = this._button.menu._boxPointer;
            const area = Main.layoutManager.getWorkAreaForMonitor(global.display.get_current_monitor());
            const height = box.get_preferred_height(-1)[1] + 24; // + the box's frame
            const bottom = area.y + area.height;
            let side = St.Side.TOP, top = y;
            if (y + height > bottom) {
                if (y - height >= area.y)
                    side = St.Side.BOTTOM;
                else
                    top = Math.max(area.y, bottom - height);
            }
            box.updateArrowSide(side);
            this._anchor.set_position(x, top);
        }
        this._button.menu.toggle();
    }

    destroy() {
        this._superV?.destroy();
        this._button.menu.disconnectObject(this);
        this._button.destroy();
        this._anchor?.destroy();
    }
}
