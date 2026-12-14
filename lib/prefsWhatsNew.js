// Settings page "What's new": one card per release (the installed one and the
// three before it), newest first and expanded. The data ships in
// lib/changelog.js, generated from CHANGELOG.md by tools/gen-changelog.py.
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {RELEASES} from './changelog.js';

// The latest release's changes carry a red NEW tag this long after its first run.
const NEW_TAG_SECONDS = 3 * 24 * 3600;

// Follows the system style: libadwaita's accent and colours, light or dark.
const CSS = `
.fd-kind { border-radius: 99px; padding: 2px 8px; font-size: smaller; font-weight: bold; }
.fd-kind-new { background-color: alpha(@accent_bg_color, 0.18); color: @accent_color; }
.fd-kind-improved { background-color: alpha(@success_color, 0.16); color: @success_color; }
.fd-kind-fixed { background-color: alpha(@warning_color, 0.18); color: @warning_color; }
.fd-kind-removed { background-color: alpha(@window_fg_color, 0.10); color: alpha(@window_fg_color, 0.7); }
.fd-new-tag { border-radius: 99px; padding: 2px 8px; font-size: smaller; font-weight: bold;
    background-color: #e01b24; color: #ffffff; }
`;

let cssLoaded = false;
function loadCss() {
    if (cssLoaded)
        return;
    const provider = new Gtk.CssProvider();
    provider.load_from_string(CSS);
    Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), provider,
        Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
    cssLoaded = true;
}

/** "14 December 2026" from "2026-12-14" (the raw text if it does not parse). */
function niceDate(iso) {
    const d = GLib.DateTime.new_from_iso8601(`${iso}T12:00:00Z`, null);
    return d ? d.format('%e %B %Y').trim() : iso;
}

/** True while the installed version's changes still carry the NEW tag. */
function showNewTags(settings, version) {
    if (settings.get_string('whats-new-seen-version') !== version)
        return true; // Settings opened before the shell ran this version: it is brand new.
    const since = settings.get_int64('whats-new-since');
    const now = Math.floor(GLib.get_real_time() / 1000000);
    return since === 0 || now - since < NEW_TAG_SECONDS;
}

function changeRow(change, tagged) {
    const row = new Adw.ActionRow({title: change.text, title_lines: 0, use_markup: false});
    row.add_prefix(new Gtk.Label({
        label: change.kind,
        width_chars: 8,
        valign: Gtk.Align.CENTER,
        css_classes: ['fd-kind', `fd-kind-${change.kind.toLowerCase()}`],
    }));
    if (tagged)
        row.add_suffix(new Gtk.Label({label: 'NEW', valign: Gtk.Align.CENTER, css_classes: ['fd-new-tag']}));
    return row;
}

/** The "What's new" settings page for installed version `version`. */
export function whatsNewPage(settings, version) {
    loadCss();
    const page = new Adw.PreferencesPage({title: "What's new", icon_name: 'starred-symbolic', name: 'whats-new'});
    // The installed release first; notes for newer, not yet installed, ones are skipped.
    let start = RELEASES.findIndex(r => r.version === version);
    if (start < 0)
        start = 0;
    const shown = RELEASES.slice(start, start + 4);
    const tags = showNewTags(settings, version);
    shown.forEach((release, i) => {
        const latest = i === 0;
        const group = new Adw.PreferencesGroup();
        const card = new Adw.ExpanderRow({
            title: `Version ${release.version}${latest ? ' · installed' : ''}`,
            subtitle: niceDate(release.date),
            expanded: latest,
            use_markup: false,
        });
        for (const change of release.changes)
            card.add_row(changeRow(change, latest && tags));
        group.add(card);
        page.add(group);
    });
    return page;
}
