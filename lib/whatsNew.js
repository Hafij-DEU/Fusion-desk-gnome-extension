// "What's new": once per version, open the settings on the What's new page.
// The page itself (lib/prefsWhatsNew.js) reads the release notes that ship in
// lib/changelog.js; nothing is fetched.
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

/**
 * On the first run of a new version, store the version and the time, then open
 * "What's new" once the session has settled. Fusion Desk has no onboarding, so
 * a fresh install sees it too. Returns a cleanup function.
 */
export function showWhatsNewOnUpdate(extension, settings) {
    const version = String(extension.metadata['version-name'] ?? extension.metadata.version ?? '');
    if (!version || settings.get_string('whats-new-seen-version') === version)
        return () => {};
    settings.set_string('whats-new-seen-version', version);
    settings.set_int64('whats-new-since', Math.floor(GLib.get_real_time() / 1000000));

    let id = 0;
    const open = () => {
        id = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 8, () => {
            id = 0;
            settings.set_string('prefs-open-page', 'whats-new');
            try {
                extension.openPreferences();
            } catch (e) {
                console.warn(`Fusion Desk: cannot open What's new: ${e.message}`);
            }
            return GLib.SOURCE_REMOVE;
        });
    };
    const lm = Main.layoutManager;
    let startId = 0;
    if (lm._startingUp)
        startId = lm.connect('startup-complete', () => {
            lm.disconnect(startId);
            startId = 0;
            open();
        });
    else
        open();
    return () => {
        if (startId)
            lm.disconnect(startId);
        if (id)
            GLib.source_remove(id);
    };
}
