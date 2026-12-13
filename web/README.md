# Vinyl Deck — Web Edition (`web/`)

Tactile browser-based vinyl turntable audio player built for VS Code & modern browsers.

## Features

- **Open Any PC Music Folder**: Click **Open Music Folder** (or drag & drop a folder/audio files onto the window). Supports MP3, FLAC, M4A, WAV, OGG, OPUS, AAC, and WebM with embedded cover art extracted locally onto each vinyl's center label.
- **3-in-a-Row Vinyl Crate**: Click any vinyl disc to play immediately, or drag it onto the turntable platter (with automatic upward page scroll when dragging from lower rows).
- **Moveable Tonearm**: Drag onto the vinyl grooves to **Play**, drag back to **REST / PAUSE** to **Pause**, or sweep sideways across the vinyl to quickly seek ahead or back.
- **Rotating Vinyl Disc (20 RPM Default) & Momentum**:
  - Default playback rotation is **20 RPM**, adjustable from **0.50x to 2.00x** via the speed control (updates both audio speed and platter RPM).
  - Spin forward or **counter-clockwise (reverse/rewinding)** to hear speed-matched scratching and reverse audio playback.
  - Swift jerks coast with platter inertia before regaining target speed.
- **Loop, Shift Turntable & 10-Band EQ**: Toggle track looping, shift the turntable to **Top / Left / Right**, scrub via the YouTube-style timeline bar, and customize the 10-band audio equaliser with presets.

## Running in VS Code

1. Open the `web/` folder in **VS Code**.
2. Press **`F5`** (starts `node server.js` at `http://127.0.0.1:3000` and launches Edge/Chrome), or run:
   ```bash
   node server.js
   ```
   and visit `http://127.0.0.1:3000`.
3. Run tests:
   ```bash
   npm test
   ```
