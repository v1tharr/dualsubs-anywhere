<p align="center">
  <img src="assets/logo.svg" width="88" height="88" alt="Dual Subs Anywhere logo">
</p>

<h1 align="center">Dual Subs Anywhere</h1>

<p align="center">
  <a href="README.md">Русский</a> · <strong>English</strong>
</p>

<p align="center">Two subtitle tracks over HTML5 video.</p>

<p align="center">
  <a href="https://github.com/v1tharr/dualsubs-anywhere/actions/workflows/ci.yml"><img src="https://github.com/v1tharr/dualsubs-anywhere/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
</p>

Load English and Russian subtitles, adjust their timing, and drag each track into place. Works with HTML5 players across different sites, including embedded iframe players and fullscreen playback. Video downloads are unnecessary.

Current version — **1.3.0**. Install as a userscript through Tampermonkey or Violentmonkey.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Open **[Install Dual Subs Anywhere](https://raw.githubusercontent.com/v1tharr/dualsubs-anywhere/main/dist/dualsubs-anywhere.user.js)** and confirm installation in your userscript manager.
3. Reload the page with your movie and move the cursor over the player. Click **CC** on the left side of the video.
4. In the **Sources** tab, click **SRT / VTT / ZIP** for either track and select a file, or choose **Auto-find**.

Updates are automatic — the script checks the same link for a newer `@version` and Tampermonkey prompts to update.

## Features

- **Compact glassmorphism HUD** with three tabs (**Sources**, **Sync**, **Style**) and an instant **RU / EN** UI language toggle right in the header
- **Two independent subtitle tracks (`TOP` / `BOTTOM`)**: each has its own `.srt`, `.vtt`, or `.zip` loader, OpenSubtitles auto-search, and loaded file indicator
- **Basic WebVTT support**: `.vtt` text and timing work with DualSubs font size, positioning, and synchronization. Metadata blocks and embedded VTT styles are skipped, and cue markup is converted to plain text.
- **UTF-8 and Windows-1251 decoding** for local `.srt` files, archived files, and downloaded subtitles
- **Free Drag-and-Drop positioning**: drag each track anywhere inside the player using the hover drag-handle or **`Alt` + click** on the subtitle text. Coordinates are saved in percentages so they scale cleanly on resize/fullscreen, with one-click reset in the **Style** tab
- **Fine-grained timing sync**: compact numeric steppers with `±0.1s` and `±0.5s` steps, direct numeric input, `↑`/`↓` arrow adjustments, and reset to `0.0s`
- **Appearance controls**: font size slider (`10–48px`) and independent visibility toggles for `TOP`, `BOTTOM`, and all subtitles (`Alt+S`)
- **Auto-fade controls**: the `CC` button and HUD smoothly fade out after ~2.8s of mouse inactivity over the player and reappear on activity (kept visible while the menu, a modal, or dragging is active)
- **Full fullscreen support**: subtitles, HUD, auto-search, and the styled OpenSubtitles API key modal all work inside fullscreen mode
- **Auto-find subtitles via OpenSubtitles**: requires your own free API key (`opensubtitles.com → Consumers → API`), with a language picker and an option to change the key in the search window.
- **Player selection**: combines background-animation signals and prioritizes fullscreen video. To restore a skipped player, choose **Show skipped videos** in the Tampermonkey/Violentmonkey menu or the **Style** tab.
- **Hide a video or disable a site**: the **Style** tab can hide the current video until its source changes or the page reloads, or disable the entire site. **Excluded sites** is available in the panel and the Tampermonkey/Violentmonkey menu. Enable sites there, then reload their open pages. The manager menu also retains `Disable on …` / `Enable on …`.
- **Per-page persistence**: loaded tracks, timing, font size, and positions are saved for the address where the script started (`hostname + pathname + query`). When switching episodes without a full page load, reload the page to switch saved data.

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Alt+S` | Hide or restore the selected tracks |
| `Alt+[` / `Alt+]` | Adjust TOP offset by −0.1 / +0.1 seconds |
| `Alt+;` / `Alt+'` | Adjust BOTTOM offset by −0.1 / +0.1 seconds |

A positive offset shows cues earlier, and a negative offset shows them later. Changes apply immediately and are saved for the page. Shortcut hints appear in the **Sync** tab, and a brief notification shows the track and its updated offset.

Shortcuts use the physical positions of keys on an English layout and also work with a Russian layout. On macOS, use `Option` instead of `Alt`. For an embedded player, focus it first. Subtitle shortcuts pause while typing and while a modal is open.

## If CC gets in the way or is missing

In the **Style** tab:

- **Hide for this video** removes the interface from the current clip. Hiding resets when its source changes or the page reloads.
- **Disable on this site** saves an exception for the current hostname and reloads the page.
- **Excluded sites** lists saved exceptions. Click **Enable** next to a site, then reload its tab.

If `CC` is missing, open the Tampermonkey/Violentmonkey menu → **Dual Subs Anywhere → Show skipped videos**. This command also works for embedded players. The same menu contains **Excluded sites** and `Enable on …` to re-enable the current site. Command labels follow the selected interface language.

## Using subtitles from a .zip

Subtitle sites often bundle many release variants (DVDRip/BluRay/HDTV/...) with different timing in one archive. In the **Sources** tab, click **SRT / VTT / ZIP** for the target track and pick the `.zip` directly — a modal lists `.srt` and `.vtt` files inside so you can choose without unzipping by hand.

If the exact release isn't obvious (no labels visible in the player), pick any candidate and use the **Sync** tab (`±0.1s` / `±0.5s`) to nudge it into sync while watching.

## Dev

Source files in `src/` are concatenated into a single `dist/dualsubs-anywhere.user.js`. The script runs without third-party dependencies. ZIP files are decompressed by a small built-in reader using the browser's `DecompressionStream`.

```sh
npm install
npm test      # SRT/VTT, encodings, loading, video selection, API errors, and shortcuts
npm run build # produces dist/dualsubs-anywhere.user.js
```

After editing `src/` or `build.js`, rebuild the script and include the updated file from `dist/` in your commit. CI runs the tests and checks that the build matches the source.
