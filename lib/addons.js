// Companion GNOME Shell add-on extensions published under github.com/Hafij-DEU.
// Shared between the shell (toolsMenu.js) and the preferences window (prefsAddons.js).
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

export const COMPANION_ADDONS = [
    {
        uuid: 'snap-layouts@hafij-deu.github.io',
        name: 'Win11 Snap Layouts',
        description: 'Hover the maximize/restore button (or press Super+Z) for Windows 11-style split layouts & Snap Assist',
        icon: 'view-grid-symbolic',
        repo: 'https://github.com/Hafij-DEU/win11-snap-layouts',
        zipUrl: 'https://github.com/Hafij-DEU/win11-snap-layouts/releases/latest/download/snap-layouts@hafij-deu.github.io.shell-extension.zip',
    },
    {
        uuid: 'taskbar-drag-drop@hafij-deu.github.io',
        name: 'Taskbar Drag & Drop',
        description: 'Drag files, text, images, or links over any taskbar icon to automatically raise and focus the target window',
        icon: 'insert-object-symbolic',
        repo: 'https://github.com/Hafij-DEU/taskbar-drag-drop',
        zipUrl: 'https://github.com/Hafij-DEU/taskbar-drag-drop/releases/latest/download/taskbar-drag-drop@hafij-deu.github.io.shell-extension.zip',
    },
    {
        uuid: 'always-focus-windows@hafij-deu.github.io',
        name: 'Always Focus Windows',
        description: 'Disables GNOME focus-stealing prevention and "App is ready" notifications so windows open in front',
        icon: 'focus-windows-symbolic',
        repo: 'https://github.com/Hafij-DEU/always-focus-windows',
        zipUrl: 'https://github.com/Hafij-DEU/always-focus-windows/releases/latest/download/always-focus-windows@hafij-deu.github.io.shell-extension.zip',
    },
];

export function isAddonInstalled(uuid) {
    const paths = [
        GLib.build_filenamev([GLib.get_user_data_dir(), 'gnome-shell', 'extensions', uuid, 'metadata.json']),
        GLib.build_filenamev(['/usr/share/gnome-shell/extensions', uuid, 'metadata.json']),
    ];
    return paths.some(p => GLib.file_test(p, GLib.FileTest.EXISTS));
}

export function isAddonEnabled(uuid) {
    try {
        const s = new Gio.Settings({schema_id: 'org.gnome.shell'});
        const enabled = s.get_strv('enabled-extensions');
        const disabled = s.get_strv('disabled-extensions');
        return enabled.includes(uuid) && !disabled.includes(uuid);
    } catch {
        return false;
    }
}

function runCommand(argv) {
    return new Promise((resolve, reject) => {
        const proc = Gio.Subprocess.new(
            argv,
            Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE
        );
        proc.communicate_utf8_async(null, null, (_p, res) => {
            try {
                const [, , err] = proc.communicate_utf8_finish(res);
                if (!proc.get_successful())
                    throw new Error((err ?? '').trim().split('\n').pop() || `${argv[0]} failed`);
                resolve();
            } catch (e) {
                reject(e);
            }
        });
    });
}

export function setAddonEnabled(uuid, enabled) {
    return runCommand(['gnome-extensions', enabled ? 'enable' : 'disable', uuid]);
}

export function openAddonPrefs(uuid) {
    try {
        Gio.Subprocess.new(['gnome-extensions', 'prefs', uuid], Gio.SubprocessFlags.NONE);
    } catch {
        // Ignore if gnome-extensions prefs is unavailable
    }
}

/**
 * Download the latest release zip from GitHub and install + enable it via `gnome-extensions`.
 */
export async function installAddon(addon, cancellable = null) {
    if (!GLib.find_program_in_path('gnome-extensions'))
        throw new Error('gnome-extensions CLI not found');

    const session = new Soup.Session({timeout: 30, user_agent: 'fusion-desk-addons'});
    const msg = Soup.Message.new('GET', addon.zipUrl);
    const bytes = await new Promise((resolve, reject) => {
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            try {
                const b = s.send_and_read_finish(res);
                if (msg.status_code !== 200)
                    throw new Error(`HTTP ${msg.status_code}`);
                resolve(b);
            } catch (e) {
                reject(e);
            }
        });
    });

    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'fusion-desk', `addon-${GLib.uuid_string_random()}`]);
    if (GLib.mkdir_with_parents(dir, 0o700) !== 0)
        throw new Error(`Cannot write to ${dir}`);
    const zipPath = GLib.build_filenamev([dir, `${addon.uuid}.shell-extension.zip`]);

    try {
        GLib.file_set_contents(zipPath, bytes.toArray());
        await runCommand(['gnome-extensions', 'install', '--force', zipPath]);
        try {
            await setAddonEnabled(addon.uuid, true);
        } catch {
            // On Wayland, newly installed extensions become enableable after next login
        }
    } finally {
        GLib.unlink(zipPath);
        GLib.rmdir(dir);
    }
}
