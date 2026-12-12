// "Show hidden icons" arrow: other apps' tray icons (AppIndicator /
// StatusNotifier and legacy tray icons) move into a small grid that opens
// from an arrow on the panel, like the Windows 11 overflow flyout. Icons the
// user pins (dragged onto the taskbar, or switched on in the flyout's
// "Taskbar icons" list) stay on the panel, next to the arrow. Menus of hidden
// icons open from the arrow.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as BoxPointer from 'resource:///org/gnome/shell/ui/boxpointer.js';
import * as DND from 'resource:///org/gnome/shell/ui/dnd.js';
import {analyse, isAppTrayIcon} from './trayTint.js';
import {removeTint, tintWithForeground} from './style.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

const COLUMNS = 5;
const TRAY_ROLE = /^appindicator-/;

/** Stable id for a tray icon (its role contains a bus name that changes every run). */
function trayKey(role, indicator) {
    const id = indicator._indicator?.id;
    if (id)
        return id;
    // Legacy tray icons: "appindicator-legacy:<wm_class>:<pid>".
    const legacy = /^appindicator-(legacy:[^:]+)/.exec(role);
    return legacy ? legacy[1] : role;
}

function findIcon(actor) {
    if (actor instanceof St.Icon)
        return actor;
    for (const child of actor.get_children()) {
        const icon = findIcon(child);
        if (icon)
            return icon;
    }
    return null;
}

function trayTitle(indicator, key) {
    return indicator._indicator?.title || indicator.accessible_name || key.replace(/^legacy:/, '');
}

const OverflowButton = GObject.registerClass(
class FusionOverflowButton extends PanelMenu.Button {
    _init(ext) {
        super._init(0.5, 'Show hidden icons', false);
        this._settings = ext.settings;
        this.add_style_class_name('fusion-overflow-button');
        this.add_child(new St.Icon({
            icon_name: ext.panelAtBottom ? 'pan-up-symbolic' : 'pan-down-symbolic',
            style_class: 'system-status-icon',
        }));
        this.menu.actor.add_style_class_name('fusion-overflow-menu');

        this._grid = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            style_class: 'fusion-overflow-grid',
        });
        this._empty = new St.Label({text: 'All tray icons are on the taskbar', style_class: 'fusion-overflow-empty'});

        // Grid view: the icons, and a small button for the pin list.
        this._gridView = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-overflow-view'});
        this._gridView.add_child(this._grid);
        this._gridView.add_child(this._empty);
        const footer = new St.BoxLayout({style_class: 'fusion-overflow-footer'});
        footer.add_child(new St.Widget({x_expand: true}));
        const listButton = new St.Button({
            style_class: 'fusion-overflow-small',
            can_focus: true,
            accessible_name: 'Taskbar icons',
            child: new St.Icon({icon_name: 'view-pin-symbolic', icon_size: 14}),
        });
        listButton.connect('clicked', () => this._showList(true));
        footer.add_child(listButton);
        this._gridView.add_child(footer);

        // List view: one switch per tray icon, on = stays on the taskbar.
        this._listView = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-overflow-view', visible: false});
        const head = new St.BoxLayout({style_class: 'fusion-overflow-list-head'});
        const back = new St.Button({
            style_class: 'fusion-overflow-small',
            can_focus: true,
            accessible_name: 'Back',
            child: new St.Icon({icon_name: 'go-previous-symbolic', icon_size: 14}),
        });
        back.connect('clicked', () => this._showList(false));
        head.add_child(back);
        head.add_child(new St.Label({text: 'Taskbar icons', style_class: 'fusion-overflow-list-title', y_align: Clutter.ActorAlign.CENTER}));
        this._listView.add_child(head);
        this._pinList = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-overflow-list'});
        this._listView.add_child(this._pinList);
        this._listView.add_child(new St.Label({text: 'Tip: drag an icon from this flyout onto the taskbar to keep it there.', style_class: 'fusion-overflow-hint'}));
        this._listView.get_last_child().clutter_text.line_wrap = true;

        const section = new PopupMenu.PopupMenuSection();
        section.actor.add_child(this._gridView);
        section.actor.add_child(this._listView);
        this.menu.addMenuItem(section);

        this.menu.connect('open-state-changed', (_m, open) => {
            if (open)
                this._showList(false);
        });
        // An app activated from the grid (no menu) gets focus: close the grid like Windows does.
        global.display.connectObject('notify::focus-window', () => {
            if (this.menu.isOpen && global.display.focus_window)
                this.menu.close();
        }, this);
    }

    _showList(on) {
        if (on)
            this._fillPinMenu();
        this._gridView.visible = !on;
        this._listView.visible = on;
    }

    _fillPinMenu() {
        this._pinList.destroy_all_children();
        const pinned = this._settings.get_strv('overflow-pinned');
        const icons = this._owner.trayIcons();
        if (!icons.length) {
            this._pinList.add_child(new St.Label({text: 'No app tray icons', style_class: 'fusion-overflow-empty'}));
            return;
        }
        for (const {key, indicator} of icons) {
            const row = new St.BoxLayout({style_class: 'fusion-overflow-list-row'});
            row.add_child(new St.Label({text: trayTitle(indicator, key), x_expand: true, y_align: Clutter.ActorAlign.CENTER}));
            const toggle = new PopupMenu.Switch(pinned.includes(key));
            const button = new St.Button({child: toggle, can_focus: true, accessible_name: trayTitle(indicator, key), style_class: 'fusion-clip-switch'});
            button.connect('clicked', () => {
                toggle.toggle();
                this._owner.setPinned(key, toggle.state);
            });
            row.add_child(button);
            this._pinList.add_child(row);
        }
    }

    _onDestroy() {
        global.display.disconnectObject(this);
        super._onDestroy();
    }
});

export class TrayOverflow {
    constructor(ext) {
        this._settings = ext.settings;
        this._moved = new Map(); // container -> {indicator, cell}

        this._button = new OverflowButton(ext);
        this._button._owner = this;
        Main.panel.addToStatusArea('fusion-overflow', this._button, 0, 'right');
        this.actor = this._button.container;

        // Hidden icons' menus anchor here: an invisible copy of the arrow's
        // rectangle. GNOME switches menus when the pointer hovers a menu's
        // anchor, so the icon (inside the grid) must not be that anchor.
        this._anchor = new St.Widget({reactive: false, opacity: 0});
        Main.uiGroup.add_child(this._anchor);
        this._button.connectObject('notify::allocation', () => this._syncAnchor(), this);

        // While the grid is closed, hidden icons wait in an invisible but mapped
        // holder: tray icons only load and update their pictures while mapped.
        this._holder = new St.BoxLayout({opacity: 0, reactive: false});
        this._holder.set_position(-10000, -10000);
        Main.uiGroup.add_child(this._holder);
        this._button.menu.connect('open-state-changed', () => this._layoutGrid());

        // New tray icons can appear at any time; GNOME adds them to a panel box.
        for (const box of [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox])
            box.connectObject('child-added', () => this._queueSync(), this);
        this._settings.connectObject('changed::overflow-pinned', () => this._queueSync(), this);
        this._queueSync();
    }

    trayIcons() {
        return Object.entries(Main.panel.statusArea)
            .filter(([role, indicator]) => indicator && TRAY_ROLE.test(role) && !indicator._destroyed)
            .map(([role, indicator]) => ({indicator, key: trayKey(role, indicator)}));
    }

    setPinned(key, on) {
        const list = this._settings.get_strv('overflow-pinned').filter(k => k !== key);
        if (on)
            list.push(key);
        this._settings.set_strv('overflow-pinned', list);
    }

    _queueSync() {
        if (this._syncId || this._destroyed)
            return;
        this._syncId = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._syncId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _sync() {
        const pinned = this._settings.get_strv('overflow-pinned');
        const icons = this.trayIcons();
        const hide = icons.filter(i => !pinned.includes(i.key));
        const keep = icons.filter(i => pinned.includes(i.key));

        // Pinned icons go back to the panel, right before the arrow (also after
        // the panel layout re-adds Fusion's own items behind other icons).
        for (const {indicator} of keep)
            this._restore(indicator.container);
        this._placeBeforeArrow(keep.map(i => i.indicator.container));
        for (const {indicator} of hide) {
            if (!this._moved.has(indicator.container))
                this._hide(indicator);
        }
        this._layoutGrid();
        this.actor.visible = icons.length > 0;
        this._button._empty.visible = hide.length === 0;
        if (this._button._listView.visible)
            this._button._fillPinMenu();
    }

    _hide(indicator) {
        const container = indicator.container;
        container.get_parent()?.remove_child(container);
        // x_expand off: a panel button would otherwise stretch its cell across the row.
        const cell = new St.Bin({style_class: 'fusion-overflow-cell', child: container, x_expand: false, y_expand: false});
        // The app quit (or its tray extension was turned off). The cell is the
        // icon's parent: destroying it inside the icon's own destroy makes
        // Clutter abort, so drop it on the next idle instead.
        let cellGone = false;
        cell.connect('destroy', () => {
            cellGone = true;
        });
        container.connectObject('destroy', () => {
            this._moved.delete(container);
            GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
                if (!cellGone)
                    cell.destroy();
                if (!this._destroyed)
                    this._queueSync();
                return GLib.SOURCE_REMOVE;
            });
        }, this);

        // Clicks on AppIndicator icons are handled here, Windows-style: the grid
        // closes first, then left click activates the app, middle click is the
        // app's secondary action and right click opens its menu from the arrow.
        // (Letting the icon open its own menu from inside this menu fails: the
        // release lands outside the new menu and closes it.) Legacy tray icons
        // keep their own handling.
        if (indicator.menu)
            indicator.menu.sourceActor = this._anchor;
        if (indicator._indicator) {
            // The cell takes the clicks (the icon itself is left out of picking),
            // so a click and a drag on the cell can tell themselves apart.
            Shell.util_set_hidden_from_pick(container, true);
            cell.reactive = true;
            cell.track_hover = true;
            for (const button of [Clutter.BUTTON_PRIMARY, Clutter.BUTTON_MIDDLE, Clutter.BUTTON_SECONDARY]) {
                const gesture = new Clutter.ClickGesture({required_button: button});
                gesture.connect('recognize', () => this._onCellClick(indicator, button));
                cell.add_action(gesture);
            }
        }
        this._makeDraggable(cell, indicator);
        this._moved.set(container, {indicator, cell});
        this._tintPlain(container);
    }

    /**
     * Drag an icon out of the flyout onto the taskbar to pin it there, like on
     * Windows. The flyout closes as the drag starts; the taskbar takes the drop.
     */
    _makeDraggable(cell, indicator) {
        const key = this.trayIcons().find(i => i.indicator === indicator)?.key;
        if (!key)
            return;
        const icon = findIcon(indicator.container) ?? indicator.container;
        cell._delegate = {
            fusionTrayKey: key,
            getDragActor: () => {
                const [w, h] = icon.get_transformed_size();
                return new Clutter.Clone({source: icon, width: w || 24, height: h || 24});
            },
            getDragActorSource: () => icon,
        };
        const draggable = DND.makeDraggable(cell, {dragActorOpacity: 220});
        draggable.connect('drag-begin', () => {
            this._button.menu.close();
            this._setPanelDrop(true);
        });
        draggable.connect('drag-end', () => this._setPanelDrop(false));
        draggable.connect('drag-cancelled', () => this._setPanelDrop(false));
    }

    /** While a tray icon is dragged, the panel accepts it as a drop target (= pin it). */
    _setPanelDrop(on) {
        // The bar's box (the panel actor on screen is not always Main.panel).
        const panel = Main.layoutManager.panelBox;
        if (on) {
            if (panel._delegate && !panel._delegate.fusionTrayDrop)
                return;
            panel._delegate = {
                fusionTrayDrop: true,
                handleDragOver: source => (source?.fusionTrayKey ? DND.DragMotionResult.MOVE_DROP : DND.DragMotionResult.CONTINUE),
                acceptDrop: source => {
                    if (!source?.fusionTrayKey)
                        return false;
                    this.setPinned(source.fusionTrayKey, true);
                    return true;
                },
            };
        } else if (panel._delegate?.fusionTrayDrop) {
            delete panel._delegate;
        }
    }

    /**
     * Plain (white / black / grey) icons are drawn for the dark taskbar and
     * vanish on a light popup: paint them in the popup's text colour (black
     * in light mode, white in dark). Colourful icons keep their colours.
     */
    _tintPlain(actor) {
        if (isAppTrayIcon(actor)) {
            const check = () => {
                const [, plain] = analyse(actor);
                if (plain && !actor.get_effect('fusion-accent-tint')) {
                    tintWithForeground(actor);
                    actor._fusionGridTint = true;
                } else if (plain === false && actor._fusionGridTint) {
                    removeTint(actor);
                    actor._fusionGridTint = false;
                }
            };
            actor.connectObject('notify::gicon', check, this);
            check();
        }
        for (const child of actor.get_children())
            this._tintPlain(child);
    }

    /** Undo _tintPlain when the icon goes back to the taskbar (where TrayTint decides). */
    _untint(actor) {
        if (isAppTrayIcon(actor)) {
            actor.disconnectObject(this);
            if (actor._fusionGridTint && this._settings.get_string('tray-app-icons') !== 'MATCH')
                removeTint(actor);
            actor._fusionGridTint = false;
        }
        for (const child of actor.get_children())
            this._untint(child);
    }

    _onCellClick(indicator, button) {
        const [x, y] = global.get_pointer();
        const time = global.get_current_time();
        const app = indicator._indicator;
        this._button.menu.close();
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (button === Clutter.BUTTON_MIDDLE)
                app.secondaryActivate?.(time, x, y);
            else if (button === Clutter.BUTTON_PRIMARY && app.supportsActivation !== false)
                app.open?.(x, y, time);
            else
                this._openMenuFromArrow(indicator);
            return GLib.SOURCE_REMOVE;
        });
    }

    _syncAnchor() {
        const [x, y] = this._button.get_transformed_position();
        const [w, h] = this._button.get_transformed_size();
        if (Number.isFinite(x) && Number.isFinite(y))
            this._anchor.set_position(Math.round(x), Math.round(y));
        this._anchor.set_size(Math.max(1, w), Math.max(1, h));
    }

    _openMenuFromArrow(indicator) {
        const menu = indicator.menu;
        if (menu?.numMenuItems)
            menu.open(BoxPointer.PopupAnimation.FULL);
    }

    _restore(container) {
        const entry = this._moved.get(container);
        if (!entry)
            return;
        this._moved.delete(container);
        container.disconnectObject(this);
        this._untint(container);
        const {indicator, cell} = entry;
        Shell.util_set_hidden_from_pick(container, false);
        cell.disconnectObject(this);
        cell.set_child(null);
        cell.destroy();
        if (indicator.menu)
            indicator.menu.sourceActor = indicator;
        this._placeBeforeArrow([container]);
    }

    /** Puts `containers`, in this order, right before the arrow. */
    _placeBeforeArrow(containers) {
        const box = Main.panel._rightBox;
        if (this.actor.get_parent() !== box) {
            for (const container of containers) {
                if (!container.get_parent())
                    box.add_child(container);
            }
            return;
        }
        // A move fires the box's child-added, which queues another sync. Move
        // only when the order is wrong, or two pinned icons keep swapping places
        // on every idle and the shell freezes.
        let prev = this.actor;
        if ([...containers].reverse().every(c => (prev = prev?.get_previous_sibling()) === c))
            return;
        for (const container of containers) {
            container.get_parent()?.remove_child(container);
            box.insert_child_below(container, this.actor);
        }
    }

    /** Cells go into the grid while it is open, into the holder otherwise. */
    _layoutGrid() {
        const grid = this._button._grid;
        const cells = [...this._moved.values()].map(v => v.cell);
        for (const cell of cells)
            cell.get_parent()?.remove_child(cell);
        grid.destroy_all_children();

        if (this._button.menu.isOpen) {
            let row = null;
            cells.forEach((cell, i) => {
                if (i % COLUMNS === 0) {
                    row = new St.BoxLayout({style_class: 'fusion-overflow-row', x_expand: false, x_align: Clutter.ActorAlign.CENTER});
                    grid.add_child(row);
                }
                row.add_child(cell);
            });
        } else {
            cells.forEach(cell => this._holder.add_child(cell));
        }
        grid.visible = this._moved.size > 0;
    }

    destroy() {
        this._destroyed = true;
        if (this._syncId)
            GLib.source_remove(this._syncId);
        for (const box of [Main.panel._leftBox, Main.panel._centerBox, Main.panel._rightBox])
            box.disconnectObject(this);
        this._settings.disconnectObject(this);
        this._setPanelDrop(false);
        for (const container of [...this._moved.keys()])
            this._restore(container);
        this._button.destroy();
        this._anchor.destroy();
        this._holder.destroy();
    }
}
