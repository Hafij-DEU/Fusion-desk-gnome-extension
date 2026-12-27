// Updates, the downloads: shared by the settings window and the shell (no GTK
// or shell imports here). Nothing is sent but a plain User-Agent, and a
// package is only handed out when its SHA-256 matches the release list.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';
import {FUSION_REPO, TASKS_REPO, latestFrom, pickFusion, pickTasks} from './updateCore.js';

export const newSession = () => new Soup.Session({timeout: 30, user_agent: 'reefora-update'});

export const isCancelled = e => e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);

export const nowSeconds = () => Math.floor(GLib.get_real_time() / 1000000);

/** GET `url`; resolves to its GLib.Bytes. */
function fetch(session, url, cancellable) {
    return new Promise((resolve, reject) => {
        const msg = Soup.Message.new('GET', url);
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, cancellable, (s, res) => {
            try {
                const bytes = s.send_and_read_finish(res);
                if (msg.status_code !== 200)
                    throw new Error(`HTTP ${msg.status_code}`);
                resolve(bytes);
            } catch (e) {
                reject(e);
            }
        });
    });
}

async function latest(session, cancellable, path, pick) {
    const get = async url => {
        // Stopped: do not go on to the next source.
        cancellable.set_error_if_cancelled();
        return JSON.parse(new TextDecoder().decode((await fetch(session, url, cancellable)).toArray()));
    };
    const found = await latestFrom(get, path, pick);
    cancellable.set_error_if_cancelled();
    return found;
}

export const latestFusion = (session, cancellable) =>
    latest(session, cancellable, `${FUSION_REPO}/releases/latest`, pickFusion);

export const latestTasks = (session, cancellable) =>
    latest(session, cancellable, `${TASKS_REPO}/releases?per_page=100`, pickTasks);

/**
 * Download `pkg` (from updateCore's packageOf) into a new private folder in
 * ~/.cache/fusion-desk and compare its SHA-256. Resolves to {path, remove}.
 */
export async function downloadPackage(session, pkg, cancellable) {
    const bytes = await fetch(session, pkg.url, cancellable);
    if (GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes) !== pkg.sha256)
        throw new Error('The download does not match its checksum, so it was not installed');
    const dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'fusion-desk', `update-${GLib.uuid_string_random()}`]);
    if (GLib.mkdir_with_parents(dir, 0o700) !== 0)
        throw new Error(`Cannot write to ${dir}`);
    const path = GLib.build_filenamev([dir, pkg.name]);
    const remove = () => {
        GLib.unlink(path);
        GLib.rmdir(dir);
    };
    try {
        GLib.file_set_contents(path, bytes.toArray());
        cancellable.set_error_if_cancelled();
    } catch (e) {
        remove();
        throw e;
    }
    return {path, remove};
}

/** Version of the extension files in `dir`: after an update, newer than the one running. */
export function installedVersion(dir) {
    const [, data] = GLib.file_get_contents(GLib.build_filenamev([dir, 'metadata.json']));
    const metadata = JSON.parse(new TextDecoder().decode(data));
    return String(metadata['version-name'] ?? metadata.version ?? '');
}

/** Whether the Update button can install `release`; otherwise only its page is offered. */
export const canInstallFusion = release =>
    release.package !== null && GLib.find_program_in_path('gnome-extensions') !== null;

/** Download, compare and install `release` for this user. It runs after the next login. */
export async function installFusion(session, release, cancellable) {
    const file = await downloadPackage(session, release.package, cancellable);
    try {
        await new Promise((resolve, reject) => {
            const proc = Gio.Subprocess.new(['gnome-extensions', 'install', '--force', file.path],
                Gio.SubprocessFlags.STDOUT_SILENCE | Gio.SubprocessFlags.STDERR_PIPE);
            // Not cancellable: stopping halfway would leave a broken extension.
            proc.communicate_utf8_async(null, null, (_p, res) => {
                try {
                    const [, , err] = proc.communicate_utf8_finish(res);
                    if (!proc.get_successful())
                        throw new Error((err ?? '').trim().split('\n').pop() || 'gnome-extensions could not install it');
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });
    } finally {
        file.remove();
    }
}
