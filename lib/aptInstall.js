// Installing the Ubuntu packages a feature needs: shared by the settings
// window and the shell (no GTK or shell imports here). apt-get runs as root
// through pkexec, which asks for the password, and only when the user
// pressed an Install button.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

// Same lists as X11_PKGS and WL_PKGS in lib/linux-pip.
const X11_PKGS = ['slop', 'ffmpeg', 'mpv'];
const WL_PKGS = ['slop', 'mpv', 'python3-gi', 'gir1.2-gstreamer-1.0', 'gstreamer1.0-pipewire',
    'gstreamer1.0-plugins-base', 'gstreamer1.0-plugins-good', 'x11-xserver-utils'];
const APT_GET = '/usr/bin/apt-get';
// A new system has no package lists yet, or old ones: refresh them and try
// once more, all under one password.
const SCRIPT = 'export DEBIAN_FRONTEND=noninteractive; ' +
    '/usr/bin/apt-get install -y "$@" || { /usr/bin/apt-get update && /usr/bin/apt-get install -y "$@"; }';

/** Packages the picture-in-picture of a screen area needs. */
export const pipPackages = () => (GLib.getenv('XDG_SESSION_TYPE') === 'x11' ? X11_PKGS : WL_PKGS);

/** Package with the reading data of tesseract language `code`. */
export const ocrPackage = code => `tesseract-ocr-${code.replace(/_/g, '-')}`;

/** Whether packages can be installed from here (Debian and Ubuntu). */
export const canInstall = () => GLib.file_test(APT_GET, GLib.FileTest.IS_EXECUTABLE) &&
    GLib.find_program_in_path('pkexec') !== null;

/** Calls `done(missing)` with the packages of `list` that are not installed. */
export function missingPackages(list, done) {
    let proc;
    try {
        proc = Gio.Subprocess.new(['dpkg-query', '-W', '-f=${Package} ${db:Status-Status}\n', ...list],
            Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    } catch {
        done(list);
        return;
    }
    proc.communicate_utf8_async(null, null, (_p, res) => {
        let out = '';
        try {
            [, out] = proc.communicate_utf8_finish(res);
        } catch {
            // Treated as nothing installed: apt-get skips what is there.
        }
        const installed = new Set((out ?? '').split('\n')
            .filter(l => l.endsWith(' installed')).map(l => l.split(' ')[0]));
        done(list.filter(p => !installed.has(p)));
    });
}

/** Install `pkgs`, then call `done(state, error)`: 'installed', 'cancelled' or 'failed'. */
export function installPackages(pkgs, done) {
    let proc;
    try {
        proc = Gio.Subprocess.new(['pkexec', '/bin/sh', '-c', SCRIPT, 'fusion-desk-install', ...pkgs],
            Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE);
    } catch (e) {
        done('failed', e.message);
        return;
    }
    proc.communicate_utf8_async(null, null, (_p, res) => {
        let err = '';
        try {
            [, , err] = proc.communicate_utf8_finish(res);
        } catch (e) {
            err = e.message;
        }
        const code = proc.get_if_exited() ? proc.get_exit_status() : -1;
        // pkexec uses 126 / 127 when the password is not given.
        if (code === 126 || code === 127)
            done('cancelled', '');
        else if (code !== 0)
            done('failed', (err ?? '').trim().split('\n').filter(l => l.startsWith('E:')).pop() ?? `Failed (code ${code})`);
        else
            done('installed', '');
    });
}
