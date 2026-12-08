# Dual Subs Anywhere

[RUS](README.md) | **ENG**

[![CI](https://github.com/v1tharr/dualsubs-anywhere/actions/workflows/ci.yml/badge.svg)](https://github.com/v1tharr/dualsubs-anywhere/actions/workflows/ci.yml)

Overlay two subtitle tracks (e.g. English + Russian) on top of any HTML5 video, on any site — no downloading the video, no re-uploading subtitles every time.

Status: **v1.1.0** — overlay HUD with player selection, excluded-site management, and RU/EN UI localization.

Ships as a single Tampermonkey/Violentmonkey userscript, built from a small set of source files (`src/`) so the logic stays testable and organized rather than living in one giant file. No third-party runtime dependencies — zip files are parsed and decompressed with a small built-in reader on top of the browser's native `DecompressionStream`.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) (or Violentmonkey/Greasemonkey — works in any browser with a userscript manager: Chrome, Firefox, Edge)
2. Open **[this link](https://raw.githubusercontent.com/v1tharr/dualsubs-anywhere/main/dist/dualsubs-anywhere.user.js)** — Tampermonkey will offer to install it
3. Reload the page you want to watch, open any `<video>`, click the **CC** button (left side of the player, mid-height) to load subtitles

Updates are automatic — the script checks the same link for a newer `@version` and Tampermonkey prompts to update.

## Features

- **Compact glassmorphism HUD** with three tabs (**Sources**, **Sync**, **Style**) and an instant **RU / EN** UI language toggle right in the header
- **Two independent subtitle tracks (`TOP` / `BOTTOM`)**: each has its own `.srt`/`.zip` loader, OpenSubtitles auto-search, and loaded file indicator
- **Free Drag-and-Drop positioning**: drag each track anywhere inside the player using the hover drag-handle or **`Alt` + click** on the subtitle text. Coordinates are saved in percentages so they scale cleanly on resize/fullscreen, with one-click reset in the **Style** tab
- **Fine-grained timing sync**: compact numeric steppers with `±0.1s` and `±0.5s` steps, direct numeric input, `↑`/`↓` arrow adjustments, and reset to `0.0s`
- **Appearance controls**: font size slider (`10–48px`) and independent visibility toggles for `TOP`, `BOTTOM`, and all subtitles (`Alt+S`)
- **Auto-fade controls**: the `CC` button and HUD smoothly fade out after ~2.8s of mouse inactivity over the player and reappear on activity (kept visible while the menu, a modal, or dragging is active)
- **Full fullscreen support**: subtitles, HUD, auto-search, and the styled OpenSubtitles API key modal all work inside fullscreen mode
- **Auto-find subtitles via OpenSubtitles**: requires your own free API key (`opensubtitles.com → Consumers → API`), with a language picker and an option to change the key in the search window.
- **Player selection**: combines background-animation signals and prioritizes fullscreen video. To restore a skipped player, choose **Show skipped videos** in the Tampermonkey/Violentmonkey menu or the **Style** tab.
- **Hide a video or disable a site**: the **Style** tab can hide the current video until its source changes or the page reloads, or disable the entire site. **Excluded sites** is available in the panel and the Tampermonkey/Violentmonkey menu. Enable sites there, then reload their open pages. The manager menu also retains `Disable on …` / `Enable on …`.
- **Per-page persistence**: subtitles, offsets, font size, and positions persist per page (`URL + query`), so switching episodes won't carry over the wrong tracks

## Using subtitles from a .zip

Subtitle sites often bundle many release variants (DVDRip/BluRay/HDTV/...) with different timing in one archive. In the **Sources** tab, click **`.srt / .zip`** for the target track and pick the `.zip` directly — a modal lists every `.srt` inside so you can choose without unzipping by hand.

If the exact release isn't obvious (no labels visible in the player), pick any candidate and use the **Sync** tab (`±0.1s` / `±0.5s`) to nudge it into sync while watching.

## Dev

```
npm install
npm test      # unit tests for the SRT parser
npm run build # produces dist/dualsubs-anywhere.user.js
```
