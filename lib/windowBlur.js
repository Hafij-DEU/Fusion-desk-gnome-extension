// Blurred, see-through app windows: windows of the chosen apps turn
// slightly transparent and get a blurred copy of whatever is behind them
// (the wallpaper, other windows), like frosted glass. Written for Fusion
// Desk. A blur surface sits right below each window, follows it and hides
// with it; full-screen windows stay solid.
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

import {SETTINGS_APP_IDS} from './reeforaSettings.js';
import {addSurfaceBlur, glassBlur} from './style.js';

// Harbor apps paint their own see-through glass; they only need the blur.
export const HARBOR_APPS = [
    'io.github.hafij_deu.Harbor.Files.desktop',
    'io.github.hafij_deu.Harbor.TaskManager.desktop',
    ...SETTINGS_APP_IDS,
    // The user's other apps read the same glass files (glass-<app>) and
    // paint their own see-through PLANNER glass.
    'io.github.hafij_bge.AppHub.desktop',
    'io.github.draco.DracoDM.desktop',
    'io.github.hafij.AstraPlayer.desktop',
    'sysmic-recorder.desktop',
    'extendo.desktop',
];

// Reefora Settings draws its own shadow in a clear margin around the window
// body (not when maximized or full screen); the blur stays inside it.
const FRAME_MARGINS = Object.fromEntries(SETTINGS_APP_IDS.map(id => [id, 14]));
// Window corner radius, so the blur stays inside the round corners (GTK 4 /
// libadwaita windows and the Harbor apps' own frames are about this round).
const CORNER = 12;
const DIAGONAL = 1 - Math.SQRT1_2;


export class WindowBlur {
    /**
     * `harbor`: blur behind the Harbor apps only and leave their opacity
     * alone (they draw their own see-through glass, text stays solid).
     */
    constructor(ext, harbor = false) {
        const s = ext.settings;
        this._tracker = Shell.WindowTracker.get_default();
        this._windows = new Map(); // MetaWindow -> {actor, bin}
        this._fade = !harbor;
        this._apps = new Set(harbor ? HARBOR_APPS : s.get_strv('window-blur-apps'));
        this._opacity = Math.round(s.get_int('window-blur-opacity') * 2.55);
        this._radius = harbor ? glassBlur(s) : Math.max(10, Math.round(s.get_int('window-blur-strength') * 0.8));
        this._brightness = harbor ? 1.0 : 0.9;

        global.display.connectObject('window-created', (_d, win) => this._queue(win),
            'restacked', () => this._restack(), this);
        this._tracker.connectObject('tracked-windows-changed', () => this._scan(), this);
        // A close animation (GNOME's or Burn My Windows) keeps the window
        // actor alive for a while: drop its blur as soon as closing starts,
        // or a frosted rectangle stays on the desktop.
        global.window_manager.connectObject('destroy', (_wm, actor) => {
            const win = actor?.meta_window;
            if (win)
                this._remove(win);
        }, 'minimize', (_wm, actor) => {
            const entry = this._windows.get(actor?.meta_window);
            if (entry)
                entry.bins.forEach(bin => (bin.visible = false));
        }, this);
        this._scan();
    }

    _scan() {
        for (const actor of global.get_window_actors())
            this._queue(actor.meta_window);
    }

    /** The app is known only once the tracker has matched the window. */
    _queue(win) {
        if (!win || this._windows.has(win) || win.get_window_type() !== Meta.WindowType.NORMAL)
            return;
        const id = this._tracker.get_window_app(win)?.get_id();
        if (id && this._apps.has(id))
            this._add(win, this._fade ? 0 : FRAME_MARGINS[id] ?? 0);
    }

    _add(win, margin = 0) {
        const actor = win.get_compositor_private();
        if (!actor)
            return;
        // Three blur layers (wide band, tall band, inset band) that together
        // fill the window inside its round corners: one rectangle would show
        // its square corners outside them.
        const bins = [0, 1, 2].map(() => {
            const bin = new St.Widget({reactive: false});
            addSurfaceBlur(bin, this._radius, this._brightness);
            global.window_group.insert_child_below(bin, actor);
            return bin;
        });
        const entry = {actor, bins, margin};
        this._windows.set(win, entry);

        const sync = () => this._sync(win, entry);
        win.connectObject('position-changed', sync, 'size-changed', sync,
            'notify::fullscreen', sync, 'workspace-changed', sync, 'unmanaged', () => this._remove(win), this);
        actor.connectObject('notify::visible', sync, 'notify::opacity', () => this._applyOpacity(win, entry),
            'destroy', () => this._remove(win), this);
        sync();
        // Open animations end on full opacity: set ours again afterwards.
        entry.later = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1500, () => {
            entry.later = 0;
            this._applyOpacity(win, entry);
            return GLib.SOURCE_REMOVE;
        });
    }

    _applyOpacity(win, entry) {
        if (!this._fade)
            return;
        // Only when nothing (an open / close animation) is fading the window.
        if (entry.actor.get_transition('opacity'))
            return;
        const want = win.is_fullscreen() ? 255 : this._opacity;
        if (entry.actor.opacity === 255 || entry.actor.opacity === this._opacity)
            entry.actor.opacity = want;
    }

    _sync(win, entry) {
        const rect = win.get_frame_rect();
        const maximized = win.is_maximized?.() ?? win.get_maximized?.() === Meta.MaximizeFlags.BOTH;
        const m = entry.margin && !maximized && !win.is_fullscreen() ? entry.margin : 0;
        const [x, y, w, h] = [rect.x + m, rect.y + m, Math.max(1, rect.width - 2 * m), Math.max(1, rect.height - 2 * m)];
        const r = maximized || win.is_fullscreen() ? 0 : Math.min(CORNER, w / 2, h / 2);
        const k = Math.round(r * DIAGONAL);
        const rects = r ? [[x, y + r, w, h - 2 * r], [x + r, y, w - 2 * r, h], [x + k, y + k, w - 2 * k, h - 2 * k]]
            : [[x, y, w, h], null, null];
        const show = entry.actor.visible && !win.minimized && !win.is_fullscreen();
        entry.bins.forEach((bin, i) => {
            const b = rects[i];
            bin.visible = show && !!b;
            if (!b)
                return;
            bin.set_position(b[0], b[1]);
            bin.set_size(Math.max(1, b[2]), Math.max(1, b[3]));
        });
        this._applyOpacity(win, entry);
    }

    /** Keep every blur surface right below its window. */
    _restack() {
        for (const {actor, bins} of this._windows.values()) {
            for (const bin of bins) {
                if (actor.get_parent() === bin.get_parent())
                    global.window_group.set_child_below_sibling(bin, actor);
            }
        }
    }

    _remove(win) {
        const entry = this._windows.get(win);
        if (!entry)
            return;
        this._windows.delete(win);
        if (entry.later)
            GLib.source_remove(entry.later);
        win.disconnectObject(this);
        entry.actor.disconnectObject(this);
        if (this._fade && entry.actor.opacity === this._opacity)
            entry.actor.opacity = 255;
        for (const bin of entry.bins)
            bin.destroy();
    }

    destroy() {
        global.display.disconnectObject(this);
        global.window_manager.disconnectObject(this);
        this._tracker.disconnectObject(this);
        for (const win of [...this._windows.keys()])
            this._remove(win);
    }
}

/** Blur behind Harbor windows (setting harbor-glass-blur). */
export class HarborBlur extends WindowBlur {
    constructor(ext) {
        super(ext, true);
    }
}
