// Reefora Settings, the Settings app. It was called win11-settings (Harbor
// Settings) up to 0.5.72, so both names are looked for, the new one first.
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

const NAMES = ['reefora-settings', 'win11-settings'];

/** Launcher ids of the app. */
export const SETTINGS_APP_IDS = NAMES.map(name => `${name}.desktop`);

/** The installed app (Shell.App), or null. */
export function settingsApp() {
    const system = Shell.AppSystem.get_default();
    for (const id of SETTINGS_APP_IDS) {
        const app = system.lookup_app(id);
        if (app)
            return app;
    }
    return null;
}

/** The app's command. */
export function settingsCommand() {
    return NAMES.find(name => GLib.find_program_in_path(name)) ?? NAMES[0];
}
