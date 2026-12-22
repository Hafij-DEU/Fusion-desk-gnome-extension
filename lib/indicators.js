// Hides the built-in status icons the user switched off (hidden-indicators).
// GNOME keeps re-showing them as state changes, so each hidden icon is
// re-hidden on notify::visible and handed back to GNOME's own sync on destroy.
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {INDICATORS} from './indicatorList.js';

export class Indicators {
    constructor(ext) {
        this._hidden = new Set(ext.settings.get_strv('hidden-indicators'));
        this._actors = [];
        this._attach();
        // At login GNOME creates its status icons only after extensions have
        // started: look again whenever an icon is added to the box.
        this._box = Main.panel.statusArea.quickSettings?._indicators ?? null;
        this._box?.connectObject('child-added', () => this._attach(), this);
    }

    /** Hide every switched-off icon that exists by now and is not handled yet. */
    _attach() {
        const qs = Main.panel.statusArea.quickSettings;
        for (const [id, , , prop] of INDICATORS) {
            if (!this._hidden.has(id) || this._actors.some(([done]) => done === id))
                continue;
            const actor = id === 'battery-percentage' ? qs?._system?._percentageLabel : qs?.[prop];
            if (!actor)
                continue;
            const wasVisible = actor.visible;
            actor.connectObject('notify::visible', () => {
                if (actor.visible)
                    actor.hide();
            }, this);
            actor.hide();
            this._actors.push([id, actor, wasVisible]);
        }
    }

    destroy() {
        this._box?.disconnectObject(this);
        this._box = null;
        const qs = Main.panel.statusArea.quickSettings;
        for (const [id, actor, wasVisible] of this._actors) {
            actor.disconnectObject(this);
            if (id === 'battery-percentage')
                qs?._system?._sync?.();
            else if (actor._syncIndicatorsVisible)
                actor._syncIndicatorsVisible();
            else if (wasVisible)
                actor.show();
        }
        this._actors = [];
    }
}
