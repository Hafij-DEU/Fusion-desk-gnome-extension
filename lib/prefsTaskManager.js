// Preferences: Reefora Tasks (System page). Open it when installed; otherwise
// Install downloads its newest .deb, compares the checksum and installs it
// with apt-get as root through pkexec, which asks for the password.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {installPackages} from './aptInstall.js';
import {TASKS_REPO} from './updateCore.js';
import {downloadPackage, isCancelled, latestTasks, newSession} from './updateNet.js';

const APP_ID = 'io.github.hafij_deu.Harbor.TaskManager.desktop';
const RELEASES = `https://github.com/${TASKS_REPO}/releases`;

const appInfo = () => Gio.DesktopAppInfo.new(APP_ID);

/** "Task Manager" group: Open when installed, else Install. */
export function taskManagerGroup(window) {
    const g = new Adw.PreferencesGroup({title: 'Task Manager'});
    const toast = text => window.add_toast(new Adw.Toast({title: text, timeout: 5}));
    const row = new Adw.ActionRow({
        title: 'Reefora Tasks',
        subtitle: 'Apps, processes, performance, Memory Sweep, and swap, zram and zswap settings',
    });
    const button = new Gtk.Button({valign: Gtk.Align.CENTER});
    row.add_suffix(button);
    g.add(row);
    const session = newSession();
    const cancellable = new Gio.Cancellable();
    window.connect('close-request', () => {
        cancellable.cancel();
        return false;
    });

    const sync = () => {
        const installed = appInfo() !== null;
        button.label = installed ? 'Open' : 'Install';
        button.css_classes = installed ? [] : ['suggested-action'];
        button.sensitive = true;
    };
    const finish = text => {
        sync();
        toast(text);
    };

    const install = async () => {
        button.sensitive = false;
        button.label = 'Downloading…';
        let release = null;
        try {
            release = await latestTasks(session, cancellable);
        } catch (e) {
            if (isCancelled(e))
                return;
        }
        // Only a package with a checksum is installed; otherwise show its page.
        if (!release?.package) {
            finish('No Reefora Tasks package found; opening the releases page');
            new Gtk.UriLauncher({uri: release?.page ?? RELEASES}).launch(window, null, null);
            return;
        }
        let file;
        try {
            file = await downloadPackage(session, release.package, cancellable);
        } catch (e) {
            if (!isCancelled(e))
                finish(`Download failed: ${e.message}`);
            return;
        }
        button.label = 'Installing…';
        installPackages([file.path], (state, error) => {
            file.remove();
            if (state === 'installed')
                finish('Reefora Tasks is installed');
            else
                finish(state === 'cancelled' ? 'Cancelled' : error);
        });
    };

    button.connect('clicked', () => {
        const info = appInfo();
        if (!info) {
            install();
            return;
        }
        try {
            info.launch([], null);
        } catch (e) {
            toast(e.message);
        }
    });
    sync();
    return g;
}
