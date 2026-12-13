# Changelog

Every change to Vela-App is recorded in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
See [AGENTS.md](AGENTS.md) for Vela's versioning rules.

## [Unreleased]

## [1.2.2] - 2026-12-13

### Fixed
- Vault shows the server's error text when a request fails with a status the app does not already explain.

## [1.2.1] - 2026-12-13

### Fixed
- Chart Code remembers and reuses each chart’s public PNG link on this device. Creating a new snapshot link is a separate action.

## [1.2.0] - 2026-12-13

### Added
- Copy a public link to the current Chart Code Generator preview as a PNG.

### Fixed
- The Chart Code Generator preview keeps the active Vela theme in fullscreen.

## [1.1.1] - 2026-12-10

### Fixed
- Vela ships with its read-only GitHub App registration. Opening GitHub starts browser sign-in and shows the device code with a Copy code button. Custom-build registration settings are under Maintainer setup.

### Changed
- Moved GitHub setup and verification notes into the README.

## [1.1.0] - 2026-12-10

### Added
- Repository guidance for version bumps, changelog entries, and the next action when resuming work.
- GitHub in the launcher and sidebar. Sign in once per installation, find authorized personal and shared repositories, copy links, preview files by branch, and save individual files or a branch ZIP. GitHub sessions are encrypted on Windows.

## [1.0.0] - 2026-11-30

### Added
- Whiteboard full screen. F11, or the toolbar button, hides the page list, header, and footer so only the page and drawing toolbar remain. F11 again, or leaving Whiteboard, restores the rest of the window.
- Whiteboard erasers. The standard eraser rubs out only the ink it touches, cutting a stroke or shape into pieces. The stroke eraser removes any whole stroke or shape it touches. Pasted pictures are left in place.
- Whiteboard lasso. Draw a freehand or rectangular loop to select handwriting, pictures, shapes, and arrows, then drag the selection to move them together.

### Changed
- Whiteboard drawing controls are an Emerald Slate icon toolbar. Ink color, thickness, and pressure sensitivity stay on the bar.

## [0.9.0] - 2026-11-26

### Added
- Whiteboard in Home and the sidebar. Write and annotate on a multipage A4 notebook with pressure-sensitive ink, shapes, blank/ruled/dotted paper, and undo/redo. Paste screenshots, move and resize them, then copy a region as a transparent PNG or save it as a white-background JPG. Notebooks save locally and restore after restart.
- Palm rejection for pen input: touches near pen use are ignored, so resting a palm no longer scrolls the page.

### Fixed
- Vault clears copied secrets from the clipboard again, on request and when it locks. A failed copy now reports an error instead of "Copied".
- Copying images from Picture Connector, Chart Code export, and Whiteboard works again with the current Electron clipboard.

## [0.8.2] - 2026-11-24

### Added
- Sign PDF in the sidebar and Home’s built-in tools. Draw or import a signature, place it on a PDF, and save a signed copy offline.

## [0.8.0] - 2026-11-21

### Added
- Macro Recorder in Home and the sidebar. Record and replay Windows mouse and keyboard actions, use global stop shortcuts, and open existing VelaClicker recordings.

## [0.6.0] - 2026-11-19

### Changed
- Vela now uses a persistent sidebar and shared Settings across its built-in tools.
- Media Converter opens directly to image conversion and keeps files, settings, and running jobs available when switching workspaces.
- File exports use Windows save dialogs and offer to show the result in File Explorer.
- Picture Connector, Photo to PDF, Chart Code, and Taiwan Year Calculator open directly to their workspaces.

## [0.5.0] - 2026-11-18

### Added
- VelaIsland settings (widgets, hotkey, opacity, position) passed to the app as launch arguments
- One-click download and install for Windows companion apps, with progress and cancel
- Chart thumbnails in the Chart Code library

### Changed
- Whole app aligned to the Vela Design Guide 3.0 (Emerald Slate): shared colour roles for light and dark themes, DM Sans and Outfit type scale, card recipes, status badge colours, 2px focus ring, and reduced-motion support
- Media Converter redesigned from its orange theme to Emerald Slate, with Lucide icons, Vela buttons, fields and alerts, and an icon-only tool menu on narrow windows
- VelaPT restyled from its indigo theme to Emerald Slate
- Small labels raised to a 12px minimum across all screens

### Removed
- Unused Instrument, JetBrains Mono, Inter, Space Grotesk and IBM Plex font files

## [0.4.0] - 2026-11-09

First tracked release — the complete desktop version of Vela.

### Added
- Launcher home screen with service cards for the Vela family (Vela, VelaPTP, VelaIsland, VelaZoom) and one-click service launch
- Vela account sign-in directly on the launcher home page
- Web services open in-app via embedded web views
- **Chart Code Generator** — native visual tool for generating chart code (requires Vela connection)
- **Picture Connector** — native, fully local picture-combining tool (no account required)
- **Media Converter** — six-tool local media suite powered by native ffmpeg; all processing happens on the local PC and files are never uploaded; AI background-removal models are downloaded on demand and kept local
- **Taiwan Year Calculator** — offline ROC/Gregorian year converter
- Windows NSIS installer with desktop and Start menu shortcuts and selectable install directory
