# Vinyl Deck

Tactile Vinyl Turntable Audio Player with versions for **Web**, **Windows Desktop (`.exe`)**, and **Android (`.apk`)**.

## Repository Structure

Each folder is completely self-contained and runnable on its own:

- [`web/`](web/) — Browser & VS Code web application (`node server.js`, tests via `npm test`)
- [`windows/`](windows/) — Standalone Electron desktop app for Windows (`npm start`, build `.exe` via `npm run build`)
- [`android/`](android/) — Android Studio Gradle project (`com.vinyldeck.mp3player`)

## Core Features

- **Tactile Vinyl Turntable**: Moveable tonearm to play/pause and fast-seek sideways across the record, plus click or drag-to-platter from the 3-in-a-row vinyl crate (with embedded cover art on every center label).
- **20 RPM Default + Physics & Scratching**: 20 RPM baseline platter speed, swift-jerk momentum coasting, speed-matched scratching, and counter-clockwise **rewinding** audio playback.
- **Speed Control & Vinyl Pitch Toggle**: Adjust playback speed & RPM (`0.50x`–`2.00x`). Toggle **Vinyl Pitch** OFF (constant pitch) or ON (analog pitch shift with speed).
- **10-Band Audio Equaliser & Deck Layout**: Built-in Web Audio 10-band EQ with presets, Loop toggle, Shift Turntable layout (**Top / Left / Right**), and a YouTube-style timeline scrub bar.
- **Multi-Format Audio**: Supports `.mp3`, `.wav`, `.flac`, `.m4a`, `.aac`, `.ogg`, `.oga`, `.opus`, `.webm`, `.mp4`, and `.wma`.

## Prebuilt Downloads

Compiled binaries (`Vinyl Deck 1.0.0.exe` for Windows and `app-debug.apk` for Android) are attached to the GitHub **Releases** page.
