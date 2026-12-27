// Preferences: "Updates" on the About page. The daily check itself runs in
// the shell (lib/updater.js); "Check now" looks and offers right here.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {group, switchRow} from './prefsRows.js';
import {isNewer} from './updateCore.js';
import {canInstallFusion, installFusion, installedVersion, isCancelled, latestFusion, newSession,
    nowSeconds} from './updateNet.js';

/** Ask what to do with `release`; resolves to 'skip', 'later' or 'update'. */
function ask(window, release, current, installable) {
    const dialog = new Adw.AlertDialog({
        heading: `Fusion Desk ${release.version} is available`,
        body: `You have ${current}.`,
    });
    if (release.notes.length) {
        const notes = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6});
        for (const note of release.notes)
            notes.append(new Gtk.Label({label: `•  ${note}`, wrap: true, xalign: 0}));
        dialog.extra_child = new Gtk.ScrolledWindow({child: notes, hscrollbar_policy: Gtk.PolicyType.NEVER,
            propagate_natural_height: true, max_content_height: 320});
    }
    dialog.add_response('skip', 'Skip this version');
    dialog.add_response('later', 'Later');
    dialog.add_response('update', installable ? 'Update' : 'Open download page');
    dialog.set_response_appearance('update', Adw.ResponseAppearance.SUGGESTED);
    dialog.default_response = 'update';
    dialog.close_response = 'later';
    return new Promise(resolve => {
        dialog.connect('response', (_d, id) => resolve(id));
        dialog.present(window);
    });
}

/** "Updates" group for the extension in folder `dir`. */
export function updatesGroup(window, s, dir) {
    const row = new Adw.ActionRow({title: 'Look for a new version', use_markup: false,
        subtitle: `You have ${installedVersion(dir)}`});
    const button = new Gtk.Button({label: 'Check now', valign: Gtk.Align.CENTER});
    row.add_suffix(button);
    row.activatable_widget = button;

    const session = newSession();
    const cancellable = new Gio.Cancellable();
    window.connect('close-request', () => {
        cancellable.cancel();
        return false;
    });

    const check = async () => {
        row.subtitle = 'Checking…';
        let release;
        try {
            release = await latestFusion(session, cancellable);
        } catch (e) {
            if (!isCancelled(e))
                row.subtitle = `The check failed: ${e.message}`;
            return;
        }
        // Read again: the files may have been updated since this window opened.
        const current = installedVersion(dir);
        if (!isNewer(release.version, current)) {
            s.set_int64('update-last-check', nowSeconds());
            row.subtitle = `Fusion Desk ${current} is up to date`;
            return;
        }
        row.subtitle = `Fusion Desk ${release.version} is available`;
        const installable = canInstallFusion(release);
        const answer = await ask(window, release, current, installable);
        s.set_int64('update-last-check', nowSeconds());
        if (answer === 'skip') {
            s.set_string('update-skip-version', release.version);
        } else if (answer === 'update' && !installable) {
            new Gtk.UriLauncher({uri: release.page}).launch(window, null, null);
        } else if (answer === 'update') {
            row.subtitle = 'Downloading and installing…';
            try {
                await installFusion(session, release, cancellable);
                row.subtitle = `Fusion Desk ${release.version} is installed. It is active after you log out and back in`;
            } catch (e) {
                if (!isCancelled(e))
                    row.subtitle = `Not installed: ${e.message}`;
            }
        }
    };
    button.connect('clicked', async () => {
        button.sensitive = false;
        try {
            await check();
        } catch (e) {
            row.subtitle = `The check failed: ${e.message}`;
        }
        button.sensitive = true;
    });

    return group('Updates', [
        switchRow(s, 'update-check', 'Check for new versions', 'Once a day; a new version installs only when you press Update'),
        row,
    ]);
}
