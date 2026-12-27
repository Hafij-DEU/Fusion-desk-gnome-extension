// Looks for a newer Fusion Desk once a day and offers it in a dialog. Nothing
// is downloaded or installed before Update is pressed.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Dialog from 'resource:///org/gnome/shell/ui/dialog.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as ModalDialog from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {prefersDark} from './style.js';
import {checkDue, mayOffer} from './updateCore.js';
import {canInstallFusion, installFusion, installedVersion, isCancelled, latestFusion, newSession,
    nowSeconds} from './updateNet.js';

const FIRST_CHECK = 30; // after What's new (lib/whatsNew.js) had its turn
const NEXT_CHECK = 3600; // looks at the clock; the network is asked once a day
const RETRY_OPEN = 10; // while something else is on screen
// Extension settings windows, where What's new is.
const PREFS_APP = 'org.gnome.Shell.Extensions';

/** Whether the dialog would come up on top of something that should not be disturbed. */
function screenBusy() {
    const lm = Main.layoutManager;
    return lm._startingUp || Main.sessionMode.isLocked || Main.modalCount > 0 ||
        lm.monitors.some(m => m.inFullscreen) ||
        global.display.list_all_windows().some(w =>
            w.get_wm_class() === PREFS_APP || w.get_gtk_application_id() === PREFS_APP);
}

export class Updater {
    constructor(extension, settings) {
        this._path = extension.path;
        this._settings = settings;
        this._session = newSession();
        this._cancellable = new Gio.Cancellable();
        this._installCancellable = null;
        this._checkId = 0;
        this._openId = 0;
        this._dialog = null;
        this._checking = false;
        this._schedule(FIRST_CHECK);
    }

    _schedule(seconds) {
        this._checkId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, seconds, () => {
            this._checkId = 0;
            this._schedule(NEXT_CHECK);
            this._check();
            return GLib.SOURCE_REMOVE;
        });
    }

    _mayOffer(release) {
        const s = this._settings;
        return s.get_boolean('update-check') &&
            mayOffer(release, installedVersion(this._path), s.get_string('update-skip-version'));
    }

    /** The answer was seen: look again tomorrow. */
    _done() {
        this._settings.set_int64('update-last-check', nowSeconds());
    }

    async _check() {
        const s = this._settings;
        if (this._checking || this._openId || this._dialog ||
            !checkDue(s.get_boolean('update-check'), s.get_int64('update-last-check'), nowSeconds()))
            return;
        this._checking = true;
        try {
            const release = await latestFusion(this._session, this._cancellable);
            if (this._mayOffer(release))
                this._openWhenFree(release);
            else
                this._done();
        } catch (e) {
            // Offline or stopped: the next look tries again.
            if (!isCancelled(e) && !this._cancellable.is_cancelled())
                console.debug(`Fusion Desk: update check failed: ${e.message}`);
        }
        this._checking = false;
    }

    /**
     * The time of the check is only stored once the dialog is answered: the
     * lock screen turns the extension off, and it is offered again after it.
     */
    _openWhenFree(release) {
        if (!screenBusy()) {
            this._open(release);
            return;
        }
        this._openId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, RETRY_OPEN, () => {
            if (screenBusy())
                return GLib.SOURCE_CONTINUE;
            this._openId = 0;
            try {
                // It may have been skipped, installed or turned off in Settings meanwhile.
                if (this._mayOffer(release))
                    this._open(release);
            } catch (e) {
                console.warn(`Fusion Desk: cannot offer the update: ${e.message}`);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _open(release) {
        const dialog = new ModalDialog.ModalDialog({
            styleClass: `fusion-update-dialog ${prefersDark() ? 'fusion-update-dark' : 'fusion-update-light'}`,
        });
        this._dialog = dialog;
        dialog.connect('destroy', () => {
            if (this._dialog === dialog)
                this._dialog = null;
        });

        const content = new Dialog.MessageDialogContent({
            title: `Fusion Desk ${release.version} is available`,
            description: `You have ${installedVersion(this._path)}.`,
        });
        const list = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL, style_class: 'fusion-update-notes'});
        for (const note of release.notes) {
            // Plain text, never markup.
            const label = new St.Label({text: `•  ${note}`, x_expand: true});
            label.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR,
                ellipsize: Pango.EllipsizeMode.NONE});
            list.add_child(label);
        }
        const scroll = new St.ScrollView({style_class: 'fusion-update-scroll', child: list,
            hscrollbar_policy: St.PolicyType.NEVER, visible: release.notes.length > 0});
        dialog.contentLayout.add_child(content);
        dialog.contentLayout.add_child(scroll);

        const close = () => {
            this._done();
            dialog.close();
        };
        const openPage = () => {
            close();
            try {
                Gio.AppInfo.launch_default_for_uri(release.page, global.create_app_launch_context(0, -1));
            } catch (e) {
                Main.notifyError('Fusion Desk', `Cannot open ${release.page}: ${e.message}`);
            }
        };
        const install = async () => {
            // The dialog has its own cancellable: Cancel must not stop later checks.
            const cancellable = this._installCancellable = new Gio.Cancellable();
            scroll.hide();
            content.description = 'Downloading and installing…';
            dialog.setButtons([{label: 'Cancel', key: Clutter.KEY_Escape, action: () => {
                cancellable.cancel();
                close();
            }}]);
            let error = null;
            try {
                await installFusion(this._session, release, cancellable);
            } catch (e) {
                error = e;
            }
            // The extension was turned off, or Cancel was pressed in time.
            if (this._cancellable.is_cancelled() || (error && isCancelled(error)))
                return;
            if (this._dialog !== dialog || dialog.state === ModalDialog.State.CLOSING) {
                // Cancel came too late: the files were already being replaced.
                if (!error)
                    Main.notify('Fusion Desk', `Version ${release.version} is installed. It is active after you log out and back in.`);
                return;
            }
            if (error) {
                content.title = 'The update was not installed';
                content.description = error.message;
                dialog.setButtons([
                    {label: 'Close', key: Clutter.KEY_Escape, action: close},
                    {label: 'Open download page', default: true, action: openPage},
                ]);
            } else {
                content.title = `Fusion Desk ${release.version} is installed`;
                content.description = 'It is active after you log out and back in.';
                dialog.setButtons([{label: 'Close', key: Clutter.KEY_Escape, default: true, action: close}]);
            }
        };

        dialog.setButtons([
            {label: 'Skip this version', action: () => {
                this._settings.set_string('update-skip-version', release.version);
                close();
            }},
            {label: 'Later', key: Clutter.KEY_Escape, action: close},
            canInstallFusion(release)
                ? {label: 'Update', default: true, action: install}
                : {label: 'Open download page', default: true, action: openPage},
        ]);
        dialog.open();
    }

    destroy() {
        if (this._checkId)
            GLib.source_remove(this._checkId);
        if (this._openId)
            GLib.source_remove(this._openId);
        this._checkId = this._openId = 0;
        this._cancellable.cancel();
        this._installCancellable?.cancel();
        this._session.abort();
        // No fade: the extension's code is gone once this returns.
        this._dialog?.popModal();
        this._dialog?.destroy();
        this._dialog = null;
        this._settings = null;
    }
}
