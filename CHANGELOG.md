# Changelog

Newest first. Each release's notes on GitHub show its entry and the two before it.

## v73 — 2026-12-27
- New: a pop-up tells you when a new version is out, with what changed. Press Update to install it; it is active after you log out and back in. Later asks again the next day, and Skip this version stays quiet until the one after it.
- New: Settings › About has a "Check for new versions" switch and a "Check now" button.
- Fixed: the Install button for Reefora Tasks finds its newest version again, and checks the download before installing it.
- Improved: Harbor Settings is called Reefora Settings everywhere. The taskbar button, the Control Center, the hotspot menu and the blur work with its new package name, and still with the old one.

## v72 — 2026-12-26
- New: when picture-in-picture of a screen area or text from a screen area needs packages that are missing (such as mpv), the notification has an Install button. It asks for your password, installs them and starts the feature.
- Improved: installing from the notification or from Settings also works on a new system whose package lists were never downloaded.

## v71 — 2026-12-24
- Fixed: text in see-through (Blush) menus vanished over a dark window. Menus now check what is behind them as they open: white text over dark, dark text over light, and slightly firmer glass where both are behind. This covers the start menu, calendar and notifications, quick settings, battery, system monitor, control centre and launcher.
- Improved: the date above the calendar is easier to read.

## v70 — 2026-12-23
- New: Blush is its own switch, in Fusion Desk Companion (Glass page) and Reefora Settings (Glass effects). It gives any glass style and any colours, such as Lumina with System accent, the see-through frosted look.
- Removed: the Blush Glass preset. The Blush switch replaces it and keeps your style and colours.

## v69 — 2026-12-22
- Fixed: status icons you switched off (Bluetooth, brightness, microphone and others) came back in the panel after a restart or login. They now stay hidden.

## v68 — 2026-12-15
- New: Fusion Desk Companion 68 adds a one-time 'Unlock keyring with Face Unlock' setup on the Face Unlock page to stop the login keyring prompt after biometric unlock.

## v67 — 2026-12-15
- New: Fusion Desk Companion 67 adds a live mirrored 320×240 webcam preview with face-detection box and progress bar during Face Unlock enrollment and testing, using self-hosted ONNX models from Hafij-DEU/harbor.

## v66 — 2026-12-15
- New: Fusion Desk Companion 66 opens What's new once by itself after an update.
- New: Fusion Desk Companion 66 adds the panel colours, Task View button, start menu and custom Lumina colour settings.

## v65 — 2026-12-15
- New: Fusion Desk Companion 65 adds a dedicated Face Unlock (PAM) page synced with Reefora Settings: enroll your face via webcam, live test recognition, and toggle Face Unlock for login/lock screen and sudo with password fallback.
- Improved: The Quick Settings Hotspot toggle now sits immediately after Wi-Fi on the top row.

## v64 — 2026-12-15
- New: Mobile Hotspot toggle in Quick Settings (right next to Wi-Fi, Bluetooth, and Caffeine) shares internet over a concurrent virtual AP without dropping your router Wi-Fi.
- New: Fusion Desk Companion 64 adds a dedicated Hotspot page with On/Off, Quick Settings visibility toggle, editable network name and password, and a scannable Wi-Fi QR code.

## v63 — 2026-12-14
- Improved: The battery menu has a new look: an icon, the charge level with a bar and a health pill, and power and charging modes as rows with an icon and a short hint. The chosen mode is filled with your accent colour.
- Improved: With Lumina Blush, quick settings tiles that are on are filled with your accent colour, tiles that are off are softly tinted, the top buttons are outlined and the battery shows as a pill.

## v62 — 2026-12-14
- Fixed: the start menu, Control Center and other see-through glass showed a second edge at the round corners and a thin grey step along the top. The blur behind the glass now stays inside its edge.

## v61 — 2026-12-14
- New: "What's new" in Fusion Desk settings shows the last four releases. It opens once by itself after an update, and the latest changes carry a red NEW tag for three days.
- Improved: the system monitor menu matches the Fusion Desk look. It uses the Control Center's soft cards, your accent colour for bars, graphs and icons, and the glass of your theme, including Lumina Blush.
- Improved: the Settings button at the top of the Control Center opens Reefora Settings when it is installed, and GNOME Settings otherwise.

## v60 — 2026-12-14
- Fixed: start menu, Control Center, quick settings and other Lumina Blush glass had a grey tint. The drop shadow under the card showed through the see-through glass; it is gone, so the glass now shows the wallpaper's true colours.

## v59 — 2026-12-13
- Improved: in light mode, the notifications and calendar menu use the Control Center's soft see-through cards instead of solid white boxes and white day circles.

## v58 — 2026-12-13
- Fixed: the start menu turned solid white a few seconds after login or while you worked, whenever another extension (GSConnect) loaded its stylesheet. It now stays see-through.

## v57 — 2026-12-13
- Fixed: first attempt at the white start menu after login (superseded by v58).

## v56 — 2026-12-13
- Improved: desktop icon labels under Lumina Blush look like Windows: white text with a dark shadow, readable on any wallpaper.

## v55 — 2026-12-13
- New: See-through setting for Lumina Blush glass (0–100, default 70).
- Improved: menus, start menu, control centre and panels are much more see-through.
- Fixed: control centre, launcher and desktop collections blur only inside their round corners.
