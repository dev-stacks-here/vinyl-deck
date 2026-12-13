package com.vinyldeck.mp3player

import android.Manifest
import android.annotation.SuppressLint
import android.content.ContentUris
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.documentfile.provider.DocumentFile
import androidx.webkit.WebViewAssetLoader
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.FilterInputStream
import java.io.InputStream
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private data class TrackRecord(
        val id: String,
        val uri: Uri,
        val fileName: String,
        val size: Long,
        val title: String,
        val artist: String,
        val album: String,
        val durationSec: Double,
        val hasCover: Boolean
    )

    private lateinit var webView: WebView
    private lateinit var assetLoader: WebViewAssetLoader
    private val ioExecutor = Executors.newSingleThreadExecutor()
    private val trackMap = ConcurrentHashMap<String, TrackRecord>()
    private val coverCache = ConcurrentHashMap<String, ByteArray>()

    private val prefs by lazy { getSharedPreferences("vinyl_deck_prefs", MODE_PRIVATE) }

    private val folderPickerLauncher =
        registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { uri ->
            if (uri != null) {
                try {
                    contentResolver.takePersistableUriPermission(
                        uri,
                        Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                } catch (_: SecurityException) {
                }
                prefs.edit().putString(KEY_SAVED_TREE_URI, uri.toString()).apply()
                scanTreeUriAsync(uri)
            } else {
                dispatchToJs("window.onAndroidFolderCanceled && window.onAndroidFolderCanceled();")
            }
        }

    private val audioPermissionLauncher =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
            if (granted) {
                scanMediaStoreAsync()
            } else {
                dispatchToJs("window.onAndroidFolderCanceled && window.onAndroidFolderCanceled();")
            }
        }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        webView = WebView(this)
        setContentView(webView)

        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.mediaPlaybackRequiresUserGesture = false
        settings.allowFileAccess = false
        settings.cacheMode = WebSettings.LOAD_DEFAULT

        webView.webChromeClient = WebChromeClient()
        webView.addJavascriptInterface(AndroidBridge(), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                val url = request.url
                if (url.host == "appassets.androidplatform.net") {
                    val path = url.path ?: ""
                    if (path.startsWith("/local-audio/")) {
                        val id = path.removePrefix("/local-audio/")
                        return serveAudioTrack(id, request.requestHeaders)
                    }
                    if (path.startsWith("/local-cover/")) {
                        val id = path.removePrefix("/local-cover/")
                        return serveTrackCover(id)
                    }
                }
                return assetLoader.shouldInterceptRequest(url)
            }
        }

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    override fun onDestroy() {
        ioExecutor.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }

    private fun dispatchToJs(script: String) {
        runOnUiThread {
            webView.evaluateJavascript(script, null)
        }
    }

    private fun serveAudioTrack(
        id: String,
        headers: Map<String, String>
    ): WebResourceResponse {
        val track = trackMap[id] ?: return WebResourceResponse(
            "text/plain",
            "UTF-8",
            404,
            "Not Found",
            emptyMap(),
            ByteArrayInputStream(ByteArray(0))
        )

        val mime = guessAudioMime(track.fileName)

        return try {
            val afd = contentResolver.openAssetFileDescriptor(track.uri, "r")
            val totalSize = afd?.length?.takeIf { it > 0 } ?: track.size
            afd?.close()

            val rangeHeader = headers.entries.firstOrNull {
                it.key.equals("Range", ignoreCase = true)
            }?.value

            val baseHeaders = mutableMapOf(
                "Accept-Ranges" to "bytes",
                "Access-Control-Allow-Origin" to "*"
            )

            if (rangeHeader != null && rangeHeader.startsWith("bytes=") && totalSize > 0) {
                val rangeSpec = rangeHeader.removePrefix("bytes=").split("-")
                val start = rangeSpec.getOrNull(0)?.toLongOrNull() ?: 0L
                val endRaw = rangeSpec.getOrNull(1)?.toLongOrNull()
                val end = (endRaw ?: (totalSize - 1)).coerceAtMost(totalSize - 1)
                val length = (end - start + 1).coerceAtLeast(0L)

                val rawStream = contentResolver.openInputStream(track.uri)
                    ?: throw IllegalStateException("Cannot open URI stream")
                skipFully(rawStream, start)
                val boundedStream = BoundedInputStream(rawStream, length)

                baseHeaders["Content-Range"] = "bytes $start-$end/$totalSize"
                baseHeaders["Content-Length"] = length.toString()

                WebResourceResponse(
                    mime,
                    null,
                    206,
                    "Partial Content",
                    baseHeaders,
                    boundedStream
                )
            } else {
                val stream = contentResolver.openInputStream(track.uri)
                    ?: throw IllegalStateException("Cannot open URI stream")
                if (totalSize > 0) {
                    baseHeaders["Content-Length"] = totalSize.toString()
                }
                WebResourceResponse(
                    mime,
                    null,
                    200,
                    "OK",
                    baseHeaders,
                    stream
                )
            }
        } catch (_: Exception) {
            WebResourceResponse(
                "text/plain",
                "UTF-8",
                500,
                "Error",
                emptyMap(),
                ByteArrayInputStream(ByteArray(0))
            )
        }
    }

    private fun serveTrackCover(id: String): WebResourceResponse {
        val bytes = coverCache[id] ?: run {
            val track = trackMap[id] ?: return empty404()
            val extracted = extractEmbeddedPicture(track.uri) ?: return empty404()
            coverCache[id] = extracted
            extracted
        }

        val mime = if (
            bytes.size >= 4 &&
            bytes[0] == 0x89.toByte() &&
            bytes[1] == 0x50.toByte() &&
            bytes[2] == 0x4E.toByte() &&
            bytes[3] == 0x47.toByte()
        ) {
            "image/png"
        } else {
            "image/jpeg"
        }

        return WebResourceResponse(
            mime,
            null,
            200,
            "OK",
            mapOf("Cache-Control" to "max-age=3600"),
            ByteArrayInputStream(bytes)
        )
    }

    private fun empty404(): WebResourceResponse = WebResourceResponse(
        "text/plain",
        "UTF-8",
        404,
        "Not Found",
        emptyMap(),
        ByteArrayInputStream(ByteArray(0))
    )

    private fun extractEmbeddedPicture(uri: Uri): ByteArray? {
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(this, uri)
            retriever.embeddedPicture
        } catch (_: Exception) {
            null
        } finally {
            try {
                retriever.release()
            } catch (_: Exception) {
            }
        }
    }

    private fun skipFully(stream: InputStream, bytesToSkip: Long) {
        var remaining = bytesToSkip
        val skipBuf = ByteArray(8192)
        while (remaining > 0) {
            val skipped = stream.skip(remaining)
            if (skipped > 0) {
                remaining -= skipped
            } else {
                val read = stream.read(skipBuf, 0, minOf(skipBuf.size.toLong(), remaining).toInt())
                if (read < 0) break
                remaining -= read
            }
        }
    }

    private fun parseFilenameMeta(filename: String): Pair<String, String> {
        val base = filename.substringBeforeLast('.').trim()
        val cleaned = base.replace(Regex("^\\d{1,3}[\\s._-]+"), "")
        val parts = cleaned.split(Regex("\\s+-\\s+"), limit = 2)
        return if (parts.size == 2) {
            parts[0].trim() to parts[1].trim()
        } else {
            "Unknown Artist" to (cleaned.ifEmpty { base })
        }
    }

    private fun scanTreeUriAsync(treeUri: Uri) {
        ioExecutor.execute {
            val rootDoc = DocumentFile.fromTreeUri(this, treeUri)
            if (rootDoc == null || !rootDoc.exists()) {
                dispatchToJs("window.onAndroidFolderCanceled && window.onAndroidFolderCanceled();")
                return@execute
            }

            val folderName = rootDoc.name ?: "Music Folder"
            val foundDocs = mutableListOf<DocumentFile>()
            collectMp3Docs(rootDoc, foundDocs)
            foundDocs.sortWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.name ?: "" })

            trackMap.clear()
            coverCache.clear()

            val records = mutableListOf<TrackRecord>()
            val retriever = MediaMetadataRetriever()
            for ((index, doc) in foundDocs.withIndex()) {
                val uri = doc.uri
                val fileName = doc.name ?: "track_$index.mp3"
                val (fallbackArtist, fallbackTitle) = parseFilenameMeta(fileName)
                var title = fallbackTitle
                var artist = fallbackArtist
                var album = ""
                var durationSec = 0.0
                var hasCover = false

                try {
                    retriever.setDataSource(this, uri)
                    val metaTitle = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)
                    val metaArtist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)
                    val metaAlbum = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)
                    val metaDur = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                    val pic = retriever.embeddedPicture

                    if (!metaTitle.isNullOrBlank()) title = metaTitle.trim()
                    if (!metaArtist.isNullOrBlank()) artist = metaArtist.trim()
                    if (!metaAlbum.isNullOrBlank()) album = metaAlbum.trim()
                    if (!metaDur.isNullOrBlank()) {
                        durationSec = (metaDur.toLongOrNull() ?: 0L) / 1000.0
                    }
                    if (pic != null && pic.isNotEmpty()) {
                        hasCover = true
                        coverCache[index.toString()] = pic
                    }
                } catch (_: Exception) {
                }

                val record = TrackRecord(
                    id = index.toString(),
                    uri = uri,
                    fileName = fileName,
                    size = doc.length(),
                    title = title,
                    artist = artist,
                    album = album,
                    durationSec = durationSec,
                    hasCover = hasCover
                )
                trackMap[record.id] = record
                records.add(record)
            }
            try {
                retriever.release()
            } catch (_: Exception) {
            }

            sendRecordsToJs(folderName, records)
        }
    }

    private fun isSupportedAudioFile(name: String, mime: String): Boolean {
        val lowerName = name.lowercase()
        val lowerMime = mime.lowercase()
        if (SUPPORTED_EXTENSIONS.any { lowerName.endsWith(it) }) return true
        return lowerMime.startsWith("audio/")
    }

    private fun guessAudioMime(fileName: String): String {
        val lower = fileName.lowercase()
        return when {
            lower.endsWith(".mp3") -> "audio/mpeg"
            lower.endsWith(".wav") -> "audio/wav"
            lower.endsWith(".flac") -> "audio/flac"
            lower.endsWith(".m4a") || lower.endsWith(".mp4") -> "audio/mp4"
            lower.endsWith(".aac") -> "audio/aac"
            lower.endsWith(".ogg") || lower.endsWith(".oga") -> "audio/ogg"
            lower.endsWith(".opus") -> "audio/opus"
            lower.endsWith(".webm") -> "audio/webm"
            else -> "audio/mpeg"
        }
    }

    private fun collectMp3Docs(dir: DocumentFile, out: MutableList<DocumentFile>) {
        val children = dir.listFiles()
        for (child in children) {
            if (child.isDirectory) {
                collectMp3Docs(child, out)
            } else if (child.isFile) {
                val name = child.name ?: ""
                val mime = child.type ?: ""
                if (isSupportedAudioFile(name, mime)) {
                    out.add(child)
                }
            }
        }
    }

    private fun scanMediaStoreAsync() {
        ioExecutor.execute {
            val records = mutableListOf<TrackRecord>()
            trackMap.clear()
            coverCache.clear()

            val projection = arrayOf(
                MediaStore.Audio.Media._ID,
                MediaStore.Audio.Media.DISPLAY_NAME,
                MediaStore.Audio.Media.TITLE,
                MediaStore.Audio.Media.ARTIST,
                MediaStore.Audio.Media.ALBUM,
                MediaStore.Audio.Media.DURATION,
                MediaStore.Audio.Media.SIZE,
                MediaStore.Audio.Media.MIME_TYPE
            )

            val selection = "${MediaStore.Audio.Media.IS_MUSIC} != 0"
            val sortOrder = "${MediaStore.Audio.Media.TITLE} ASC"

            contentResolver.query(
                MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                projection,
                selection,
                null,
                sortOrder
            )?.use { cursor ->
                val idCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
                val nameCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DISPLAY_NAME)
                val titleCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
                val artistCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
                val albumCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
                val durCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
                val sizeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.SIZE)
                val mimeCol = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.MIME_TYPE)

                var idx = 0
                val retriever = MediaMetadataRetriever()
                while (cursor.moveToNext()) {
                    val fileName = cursor.getString(nameCol) ?: ""
                    val mime = cursor.getString(mimeCol) ?: ""
                    if (!isSupportedAudioFile(fileName, mime)) continue

                    val mediaId = cursor.getLong(idCol)
                    val contentUri = ContentUris.withAppendedId(
                        MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                        mediaId
                    )
                    val (fbArtist, fbTitle) = parseFilenameMeta(fileName)
                    val title = cursor.getString(titleCol)?.takeIf { it.isNotBlank() } ?: fbTitle
                    val rawArtist = cursor.getString(artistCol)
                    val artist = if (rawArtist.isNullOrBlank() || rawArtist == "<unknown>") fbArtist else rawArtist
                    val album = cursor.getString(albumCol) ?: ""
                    val durSec = cursor.getLong(durCol) / 1000.0
                    val size = cursor.getLong(sizeCol)

                    var hasCover = false
                    try {
                        retriever.setDataSource(this, contentUri)
                        val pic = retriever.embeddedPicture
                        if (pic != null && pic.isNotEmpty()) {
                            hasCover = true
                            coverCache[idx.toString()] = pic
                        }
                    } catch (_: Exception) {
                    }

                    val record = TrackRecord(
                        id = idx.toString(),
                        uri = contentUri,
                        fileName = fileName,
                        size = size,
                        title = title,
                        artist = artist,
                        album = album,
                        durationSec = durSec,
                        hasCover = hasCover
                    )
                    trackMap[record.id] = record
                    records.add(record)
                    idx++
                }
                try {
                    retriever.release()
                } catch (_: Exception) {
                }
            }

            sendRecordsToJs("Device Audio", records)
        }
    }

    private fun sendRecordsToJs(folderName: String, records: List<TrackRecord>) {
        val arr = JSONArray()
        for (r in records) {
            val obj = JSONObject()
            obj.put("id", r.id)
            obj.put("title", r.title)
            obj.put("artist", r.artist)
            obj.put("album", r.album)
            obj.put("duration", r.durationSec)
            obj.put("audioUrl", "https://appassets.androidplatform.net/local-audio/${r.id}")
            obj.put(
                "coverUrl",
                if (r.hasCover) "https://appassets.androidplatform.net/local-cover/${r.id}" else JSONObject.NULL
            )
            arr.put(obj)
        }
        val payload = JSONObject()
        payload.put("folderName", folderName)
        payload.put("tracks", arr)
        val jsonLiteral = JSONObject.quote(payload.toString())
        dispatchToJs("window.onAndroidLibraryLoaded && window.onAndroidLibraryLoaded(JSON.parse($jsonLiteral));")
    }

    inner class AndroidBridge {
        @JavascriptInterface
        fun pickMusicFolder() {
            runOnUiThread {
                folderPickerLauncher.launch(null)
            }
        }

        @JavascriptInterface
        fun loadSavedFolder() {
            val saved = prefs.getString(KEY_SAVED_TREE_URI, null) ?: return
            val uri = Uri.parse(saved)
            scanTreeUriAsync(uri)
        }

        @JavascriptInterface
        fun scanDeviceMusic() {
            val perm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                Manifest.permission.READ_MEDIA_AUDIO
            } else {
                Manifest.permission.READ_EXTERNAL_STORAGE
            }
            runOnUiThread {
                if (ContextCompat.checkSelfPermission(this@MainActivity, perm) == PackageManager.PERMISSION_GRANTED) {
                    scanMediaStoreAsync()
                } else {
                    audioPermissionLauncher.launch(perm)
                }
            }
        }
    }

    private class BoundedInputStream(
        private val inner: InputStream,
        private var remaining: Long
    ) : FilterInputStream(inner) {
        override fun read(): Int {
            if (remaining <= 0) return -1
            val b = inner.read()
            if (b != -1) remaining--
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (remaining <= 0) return -1
            val toRead = minOf(len.toLong(), remaining).toInt()
            val n = inner.read(b, off, toRead)
            if (n > 0) remaining -= n
            return n
        }
    }

    companion object {
        private const val KEY_SAVED_TREE_URI = "saved_tree_uri"
        private val SUPPORTED_EXTENSIONS = listOf(
            ".mp3", ".wav", ".flac", ".m4a", ".aac",
            ".ogg", ".oga", ".opus", ".webm", ".mp4", ".wma"
        )
    }
}
