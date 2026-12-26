// "This needs …" notification with an Install button, for features whose
// Ubuntu packages are missing. Pressing it asks for the password, installs
// them and starts the feature.
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {canInstall, installPackages, missingPackages} from './aptInstall.js';

let source = null;
let installing = false; // apt-get runs one at a time
let generation = 0; // goes up when a feature stops, so late results are dropped

/** Show a notification in Fusion Desk's own source, replacing the one before. */
function show(title, body, action = null) {
    if (!source) {
        source = new MessageTray.Source({title: 'Fusion Desk', iconName: 'system-software-install-symbolic'});
        source.connect('destroy', () => {
            source = null;
        });
        Main.messageTray.add(source);
    }
    // Stays until answered when there is something to press.
    const n = new MessageTray.Notification({source, title, body,
        urgency: action ? MessageTray.Urgency.CRITICAL : MessageTray.Urgency.NORMAL});
    if (action) {
        const [label, callback] = action;
        // The shell closes a notification after its button's callback: run it
        // later, so the notification it shows does not close this one twice.
        const gen = generation;
        n.addAction(label, () => GLib.idle_add_once(GLib.PRIORITY_DEFAULT, () => {
            if (gen === generation)
                callback();
        }));
    }
    const old = [...source.notifications];
    source.addNotification(n);
    old.forEach(o => o.destroy(MessageTray.NotificationDestroyedReason.REPLACED));
}

/**
 * Offer to install what is missing of `packages` for the feature `title`;
 * `start` runs once it is installed. Without apt, or when no package is
 * missing after all, `fallback` is shown as a plain error.
 */
export function offerInstall(title, packages, fallback, start) {
    if (installing) {
        show(title, 'Still installing. It starts by itself when that is done.');
        return;
    }
    const gen = generation;
    missingPackages(packages, missing => {
        if (gen !== generation)
            return;
        if (!missing.length || !canInstall()) {
            Main.notifyError(title, fallback);
            return;
        }
        const names = missing.join(', ');
        const install = () => {
            if (installing)
                return;
            installing = true;
            show(title, `Installing ${names}…`);
            installPackages(missing, (state, error) => {
                installing = false;
                if (gen !== generation)
                    return;
                if (state === 'installed') {
                    show(title, `Installed ${names}.`);
                    start();
                } else if (state === 'cancelled') {
                    show(title, `Not installed: ${names}.`, ['Install', install]);
                } else {
                    show(title, `Could not install ${names}.\n${error}`, ['Try again', install]);
                }
            });
        };
        show(title, `This needs ${names}. Install now? You will be asked for your password.`, ['Install', install]);
    });
}

/** Drop open offers (the extension stops). A running install finishes on its own. */
export function closeInstallOffers() {
    generation++;
    source?.destroy();
    source = null;
}
