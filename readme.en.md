# Bilibili & YouTube Frame-by-Frame Player, AI Subtitle Downloader & Long-Image Stitcher

[简体中文](./readme.md) | **English**

> **v1.7.0** · Tampermonkey Userscript · Works on **Bilibili** & **YouTube** · MIT License

A lightweight, dependency-free Tampermonkey userscript for **Bilibili** and **YouTube**, combining multi-step frame-by-frame playback, ordered screenshot stitching, dual-handle subtitle folding, AI/CC subtitle batch capture (720p), and multi-format subtitle export inside one floating panel.

Zero external libraries or runtime CDNs — the CRC-32 / STORE ZIP packer and Canvas image stitcher are written from scratch.

---

## Changelog

### v1.7.0 (2026-12-14)

- **Aggressive Memory Management & Lazy-Load State Machine**:
  - Starts in a **dormant state** on page load (gray floating button, no badge, zero subtitle pre-fetching, no heavy panel DOM or `<canvas>` created until first activation).
  - Closing the panel starts a configurable **dormancy wait period** (default `5 min`), followed by a **10-second cleanup countdown** (`9` → `0`). At `0`, all subtitle arrays, screenshot blobs, `ObjectURL`s, `<canvas>` buffers, and panel DOM are completely released, returning the button to gray dormant state.
  - Re-opening the panel or taking a screenshot immediately cancels any pending timers and restores the active blue state.
- **Header Settings Popover (`⚙️`) & Dual-Mode Customization** (saved in `localStorage`):
  - **Floating Button Dock Mode**: `Half-Hidden` (default, tucked 50% into the screen edge) or `Full Icon` (complete circle).
  - **10s Countdown Style**: `Ring + Number` (default: 360° clockwise ring from 9 o'clock in Full mode; 180° counter-clockwise left semicircle from 12 to 6 o'clock in Half-Hidden mode) or `Number Only`.
  - **Dormancy Wait Period**: `1min`, `3min`, `5min` (default), or `10min`.
- **Golden-Ratio Unified Panel Height & Horizontal Tab Sliding**:
  - Panel dimensions locked to a `1 : 1.618` golden ratio (`380px × 615px`, clamped to `calc(100vh - 90px)` on short viewports) with independent vertical scrolling per tab.
  - Smooth `250ms cubic-bezier(0.25, 1, 0.5, 1)` `translateX` animation for both the active tab indicator and the 3-tab horizontal track.
- **Material-Style Micro-Animations**: `200ms` scale + opacity panel transitions, Material scale-down badge vanish on GC, and a subtle `150ms` jelly bounce when new screenshots are added.

### v1.6.0 – v1.6.2

- Edge-docked half-hidden floating ball with left/right drag-snap and persisted position; bottom-anchored preview zoom (`50% – 300%`, `25%` step) with reset; zero-dependency ZIP export for both raw screenshots and subtitle batch captures; debounced subtitle search, event delegation, and incremental rendering; Greasy Fork metadata and script icon.

### v1.5.0

- Split panel into 3 dedicated tabs (`Screenshots` / `Subtitle Capture` / `Subtitle Download`), dual-handle subtitle folding slider, 720p batch capture, and `SRT / ASS / MD / TXT` export.

---

## Core Features

### 1. Multi-Step Frame-by-Frame Playback

- `Shift + ← / →`: Step backward / forward by **1 frame**
- `Ctrl + ← / →` (`Cmd` on macOS): Step by **5 frames**
- `Shift + Ctrl + ← / →`: Jump by **1 full second**
- Player control bar includes a reference FPS popover (`24 / 25 / 30 / 60 fps`) and an auto-pause-on-seek toggle. Shortcuts are automatically ignored when typing in inputs, textareas, or comment boxes.

### 2. Long-Image Stitching & Dual-Handle Subtitle Folding

- Press `Shift + S` or click the player control bar button to capture the current frame.
- **Chronological Order**: Oldest captures stay at the top and newest append to the bottom.
- **Subtitle Folding Mode**: Dual-handle range slider with live preview:
  - **Left handle**: Controls the top crop percentage for all images *except the first image*.
  - **Right handle**: Controls the bottom crop percentage across all images (the first image keeps its full top and only crops the bottom).
- **Preview Zoom**: `50% – 300%` in `25%` steps, anchored at bottom-center with one-click reset.
- Export as a stitched PNG, copy to clipboard, or download all full-resolution frames as a ZIP archive.

### 3. AI / CC Subtitle Batch Capture (720p)

- Fetches Bilibili (login required for AI subtitles) and YouTube (`json3`) caption tracks with track switching, keyword search, and clickable timestamps.
- Select individual lines or hold `Shift + Click` for range selection, then automatically seek to each line's midpoint and capture `720p` frames into the queue.
- Optional toggle to burn subtitle text onto the bottom of captured frames when the video has no hardcoded subtitles.

### 4. Standalone Subtitle Downloader (`SRT` / `ASS` / `MD` / `TXT`)

- `TXT`: Plain text lines for LLM summarization or text analysis.
- `MD`: Markdown notes with video title, URL, track info, and timestamps.
- `SRT` / `ASS`: Standard timed subtitle files for offline players and encoding tools.

---

## Installation

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension (or Violentmonkey).
2. [Click here to install the userscript](https://raw.githubusercontent.com/xuiux/Bilibili-YouTube-FrameSub/main/bilibili_frame_and_screenshot_user.js) and confirm installation.
3. Open any Bilibili or YouTube video page. A gray dormant floating button appears on the edge — click it anytime to wake and open the panel.
4. On Bilibili, allow the cross-origin request to `aisubtitle.hdslb.com` when prompted on first subtitle fetch.

---

## Configuration

### GM Storage

| Key | Default | Description |
| --- | --- | --- |
| `bili_ext_fps` | `30` | Reference FPS for frame stepping (`24 / 25 / 30 / 60`) |
| `bili_ext_autopause` | `true` | Auto-pause video when stepping frames |
| `bili_ext_top_crop` | `78` | Top crop percentage for non-first images in fold mode |
| `bili_ext_bottom_crop` | `96` | Bottom crop percentage for all images in fold mode |
| `bili_ext_burn_sub` | `false` | Burn AI/CC subtitle text onto captured frames |
| `bili_ext_sub_fmt` | `srt` | Default subtitle export format |
| `bili_ext_fab_side` | `right` | Docked edge (`left` / `right`) |
| `bili_ext_fab_bottom` | `120` | Vertical offset from bottom in pixels |

### localStorage (UI Preferences)

| Key | Default | Description |
| --- | --- | --- |
| `bili_ext_fab_dock_mode` | `half` | Floating button mode (`half` or `full`) |
| `bili_ext_countdown_style` | `ring` | 10s countdown style (`ring` or `text`) |
| `bili_ext_dormancy_mins` | `5` | Dormancy wait period after closing (`1` / `3` / `5` / `10` min) |

---

## Acknowledgements

- [the1812/Bilibili-Evolved](https://github.com/the1812/Bilibili-Evolved)
- [DFameMaster/bilibili-transcript](https://github.com/DFameMaster/bilibili-transcript)

---

## License

Licensed under the [MIT License](https://opensource.org/licenses/MIT).
