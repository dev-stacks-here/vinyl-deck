# Vinyl Deck — Android Studio Project (`android/`)

Complete Android Studio Gradle project (`com.vinyldeck.mp3player`) tailored for Android phones and tablets.

## Importing in Android Studio

1. Open **Android Studio** -> **Open**.
2. Select the `android/` directory.
3. Wait for Gradle Sync, then click **Build -> Build Bundle(s) / APK(s) -> Build APK(s)** (or **Run** on your device/emulator).

## Android-Specific Capabilities

- **Open Music Folder**: Uses Android Storage Access Framework (`OpenDocumentTree`) with persisted permission so the app remembers your selected folder across launches.
- **Scan Device MP3s**: Optional `MediaStore` scan (`READ_MEDIA_AUDIO` on Android 13+ / `READ_EXTERNAL_STORAGE` on older versions) to load all MP3s on your phone.
- **Native Cover Art & Range Seeking**: `MainActivity.kt` extracts embedded MP3 cover art via `MediaMetadataRetriever` and streams local audio with `206 Partial Content` byte-range support so tonearm seeking, vinyl disc scrubbing, and YouTube-style timeline scrubbing work smoothly.
- **Touch Controls**: Vertical crate scrolling works normally; tap any vinyl to play, or **press & hold (~190ms)** to drag a vinyl disc onto the turntable platter.
