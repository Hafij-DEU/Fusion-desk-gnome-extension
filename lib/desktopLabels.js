// Desktop icon labels (Desktop Icons NG) under Lumina Blush look like
// Windows: white text with a dark shadow, readable on any part of any
// wallpaper (light or dark). Only while Blush is on; the user's own choice
// comes back afterwards.
import Gio from 'gi://Gio';
import {luminaSeeThrough} from './glass.js';

const DING = 'org.gnome.shell.extensions.ding';
const KEY = 'dark-text-in-labels';
const IFACE = 'org.gnome.desktop.interface';

export class DesktopLabels {
    constructor(ext) {
        this._s = ext.settings;
        const src = Gio.SettingsSchemaSource.get_default();
        this._ding = src?.lookup(DING, true)?.has_key(KEY) ? new Gio.Settings({schema_id: DING}) : null;
        this._iface = new Gio.Settings({schema_id: IFACE});
        this._saved = null;
        this._ids = ['glass-style', 'glass-lumina', 'glass-lumina-colours', 'glass-blush']
            .map(k => this._s.connect(`changed::${k}`, () => this._sync()));
        this._ifaceId = this._iface.connect('changed::color-scheme', () => this._sync());
        this._sync();
    }

    _sync() {
        if (!this._ding)
            return;
        if (luminaSeeThrough(this._s)) {
            if (this._saved === null)
                this._saved = this._ding.get_boolean(KEY);
            // false = DING's white labels with a black glow
            if (this._ding.get_boolean(KEY))
                this._ding.set_boolean(KEY, false);
        } else {
            this._restore();
        }
    }

    _restore() {
        if (this._ding && this._saved !== null && this._ding.get_boolean(KEY) !== this._saved)
            this._ding.set_boolean(KEY, this._saved);
        this._saved = null;
    }

    destroy() {
        this._ids.forEach(id => this._s.disconnect(id));
        this._iface.disconnect(this._ifaceId);
        this._restore();
    }
}
