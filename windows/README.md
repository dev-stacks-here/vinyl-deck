# Vinyl Deck — Windows Desktop Edition (`windows/`)

Standalone Electron Windows desktop application for Vinyl Deck.

## Ready-to-Run Executables

- Portable single-file `.exe`: `dist/Vinyl Deck 1.0.0.exe`
- Unpacked desktop build: `dist/win-unpacked/Vinyl Deck.exe`

*(Note: `node_modules/` and `dist/` are listed in `.gitignore` so you can push cleanly to GitHub without exceeding GitHub's 100 MB file limit. You can attach `dist/Vinyl Deck 1.0.0.exe` to a GitHub Release!)*

## Features

- Native Windows **Open Music Folder** dialog (remembers your last opened folder across launches).
- Drag & drop folders or audio files directly from Windows Explorer.
- Supports MP3, FLAC, M4A, WAV, OGG, OPUS, AAC, and WebM with embedded cover art in each vinyl's center label.
- Moveable tonearm (Play / Pause / fast sideways seek), 20 RPM default rotation with `0.50x–2.00x` speed & RPM control, reverse/rewinding playback, speed-matched scratching with platter momentum, Loop toggle, Shift Turntable (`Top / Left / Right`), auto-scroll when dragging a vinyl up, YouTube-style timeline bar, and 10-band audio equaliser.

## Development & Building `.exe`

```bash
npm install
npm start       # Run Electron app directly
npm run build   # Rebuild dist/Vinyl Deck 1.0.0.exe
```
