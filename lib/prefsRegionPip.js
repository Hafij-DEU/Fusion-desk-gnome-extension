// Preferences: the packages lib/linux-pip needs (System page, region PiP
// group), and the same install rows for other features (aptInstallRow).
// Install runs lib/aptInstall.js, which asks for the password; the same
// commands are shown to copy into a terminal.
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import {canInstall, installPackages, missingPackages, pipPackages} from './aptInstall.js';

// Only these are removed: the rest are shared parts of the desktop.
const OWN_PKGS = ['slop', 'mpv'];

/** Row showing a terminal command, with a button that copies it. */
export function commandRow(title, command, window) {
    const row = new Adw.ActionRow({title, use_markup: false, subtitle_selectable: true, css_classes: ['property']});
    // Set after use_markup, or the "&&" is read as markup.
    row.subtitle = command;
    const copy = new Gtk.Button({icon_name: 'edit-copy-symbolic', tooltip_text: 'Copy', valign: Gtk.Align.CENTER,
        css_classes: ['flat']});
    copy.connect('clicked', () => {
        const bytes = new GLib.Bytes(new TextEncoder().encode(command));
        row.get_clipboard().set_content(Gdk.ContentProvider.new_for_bytes('text/plain;charset=utf-8', bytes));
        window.add_toast(new Adw.Toast({title: 'Copied; paste it in a terminal', timeout: 2}));
    });
    row.add_suffix(copy);
    return row;
}

/** "Install and remove" for the region PiP packages, with an Install button. */
export function regionPipInstallRow(window) {
    return aptInstallRow(window, pipPackages(), OWN_PKGS,
        'Remove (the other packages are shared parts of the desktop, so they stay)');
}

/**
 * "Install and remove" for the apt packages `pkgs`, with an Install button
 * while some are missing; the remove command lists only `own`.
 */
export function aptInstallRow(window, pkgs, own, removeTitle) {
    const toast = text => window.add_toast(new Adw.Toast({title: text, timeout: 4}));
    const expander = new Adw.ExpanderRow({title: 'Install and remove'});
    const install = new Gtk.Button({label: 'Install', valign: Gtk.Align.CENTER, css_classes: ['suggested-action']});
    expander.add_suffix(install);
    let missing = [];
    const sync = () => missingPackages(pkgs, list => {
        missing = list;
        expander.subtitle = missing.length
            ? `Missing: ${missing.join(', ')}`
            : 'Everything it needs is installed';
        install.visible = missing.length > 0 && canInstall();
    });
    install.visible = false;
    install.connect('clicked', () => {
        install.sensitive = false;
        expander.subtitle = `Installing ${missing.join(', ')}…`;
        installPackages(missing, (state, error) => {
            install.sensitive = true;
            sync();
            toast({installed: 'Installed', cancelled: 'Cancelled'}[state] ?? error);
        });
    });
    sync();
    expander.add_row(commandRow('Install in a terminal',
        `sudo apt-get update && sudo apt-get install -y ${pkgs.join(' ')}`, window));
    expander.add_row(commandRow(removeTitle, `sudo apt-get remove ${own.join(' ')}`, window));
    return expander;
}
