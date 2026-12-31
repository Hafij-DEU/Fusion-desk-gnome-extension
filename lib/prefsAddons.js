// Preferences: "Companion Add-ons" group for one-click install & settings.
import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import {group} from './prefsRows.js';
import {COMPANION_ADDONS, installAddon, isAddonEnabled, isAddonInstalled, openAddonPrefs, setAddonEnabled} from './addons.js';

export function addonsGroup(window) {
    const cancellable = new Gio.Cancellable();
    window.connect('close-request', () => {
        cancellable.cancel();
        return false;
    });

    const rows = COMPANION_ADDONS.map(addon => {
        const row = new Adw.ActionRow({
            title: addon.name,
            subtitle: addon.description,
        });
        row.add_prefix(new Gtk.Image({icon_name: addon.icon}));

        const box = new Gtk.Box({spacing: 6, valign: Gtk.Align.CENTER});
        const installBtn = new Gtk.Button({label: 'Install', css_classes: ['suggested-action']});
        const prefsBtn = new Gtk.Button({icon_name: 'emblem-system-symbolic', tooltip_text: 'Preferences'});
        const toggle = new Gtk.Switch({valign: Gtk.Align.CENTER});

        let syncing = false;
        const sync = () => {
            syncing = true;
            const installed = isAddonInstalled(addon.uuid);
            installBtn.visible = !installed;
            prefsBtn.visible = installed;
            toggle.visible = installed;
            if (installed)
                toggle.active = isAddonEnabled(addon.uuid);
            syncing = false;
        };

        installBtn.connect('clicked', async () => {
            installBtn.sensitive = false;
            installBtn.label = 'Installing…';
            row.subtitle = `Downloading ${addon.name} from GitHub…`;
            try {
                await installAddon(addon, cancellable);
                row.subtitle = 'Installed. Log out and back in on Wayland if it is not active yet.';
            } catch (e) {
                row.subtitle = `Install failed: ${e.message}`;
                installBtn.label = 'Retry';
            }
            installBtn.sensitive = true;
            sync();
        });

        toggle.connect('notify::active', async () => {
            if (syncing)
                return;
            try {
                await setAddonEnabled(addon.uuid, toggle.active);
            } catch (e) {
                row.subtitle = `Could not toggle: ${e.message}`;
                sync();
            }
        });

        prefsBtn.connect('clicked', () => openAddonPrefs(addon.uuid));

        box.append(installBtn);
        box.append(prefsBtn);
        box.append(toggle);
        row.add_suffix(box);
        sync();
        return row;
    });

    return group('Companion Add-ons', rows, 'Install and manage optional window-management extensions directly from GitHub.');
}
