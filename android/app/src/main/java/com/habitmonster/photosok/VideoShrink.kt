package com.habitmonster.photosok

import android.app.Activity
import android.content.ClipData
import android.content.ContentValues
import android.content.Intent
import android.graphics.Bitmap
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.view.WindowManager
import androidx.core.content.FileProvider
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.AudioEncoderSettings
import androidx.media3.transformer.Composition
import androidx.media3.transformer.DefaultEncoderFactory
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.EditedMediaItemSequence
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.ProgressHolder
import androidx.media3.transformer.Transformer
import androidx.media3.transformer.VideoEncoderSettings
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileInputStream
import java.util.concurrent.Executors

/**
 * 동영상 용량 줄이기(안드로이드). 휴대폰 안에서 Media3 Transformer로 MP4(H.264 + AAC)를 새로 만든다.
 * 몇 픽셀·몇 비트로 만들지는 웹 화면(video.js)이 정해서 보내고, 결과 용량을 보고 다시 만들지도 웹이 정한다.
 * 결과는 window.PhotoSokVideo.onPicked / onProgress / onDone / onError 로 알린다.
 */
@androidx.annotation.OptIn(markerClass = [UnstableApi::class])
class VideoShrink(private val activity: Activity, private val js: (String) -> Unit) {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val dir by lazy { File(activity.cacheDir, "video").apply { mkdirs() } }
    private var source: Uri? = null
    private var output: File? = null
    private var transformer: Transformer? = null
    private val holder = ProgressHolder()
    private var pendingShared: String? = null
    private var lastSpec: JSONObject? = null
    private var plainRetry = false

    private fun emit(call: String) = main.post { js("window.PhotoSokVideo && PhotoSokVideo.$call") }

    // ---- 고르기 ----
    fun pickIntent(photoPicker: Boolean): Intent =
        if (photoPicker) Intent(MediaStore.ACTION_PICK_IMAGES).apply { type = "video/*" }
        else Intent(Intent.ACTION_OPEN_DOCUMENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = "video/*" }

    fun onPicked(uri: Uri?) {
        if (uri == null) { emit("onPicked(null)"); return }
        emit("onLoading()")
        io.execute {
            val meta = probe(uri)
            if (meta == null) { emit("onError('read')"); return@execute }
            main.post { cancel(); source = uri; emit("onPicked($meta)") }
        }
    }

    /** 다른 앱에서 "공유 → 사진집사"로 받은 동영상. 웹 화면이 videoTakeShared()로 가져간다. */
    fun receiveShared(uri: Uri) {
        io.execute {
            val meta = probe(uri) ?: return@execute
            main.post { cancel(); source = uri; pendingShared = meta.toString(); emit("openShared()") }
        }
    }

    fun takeShared(): String { val s = pendingShared ?: ""; pendingShared = null; return s }

    private fun probe(uri: Uri): JSONObject? = try {
        var name = "video.mp4"; var size = 0L
        activity.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { c ->
            if (c.moveToFirst()) { c.getString(0)?.let { name = it }; if (!c.isNull(1)) size = c.getLong(1) }
        }
        val r = MediaMetadataRetriever()
        try {
            r.setDataSource(activity, uri)
            if (r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) != "yes") throw IllegalStateException("no video")
            val duration = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull() ?: 0L
            var w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)?.toIntOrNull() ?: 0
            var h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)?.toIntOrNull() ?: 0
            val rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)?.toIntOrNull() ?: 0
            if (rot == 90 || rot == 270) { val t = w; w = h; h = t }
            val bitrate = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)?.toLongOrNull()
                ?: if (duration > 0 && size > 0) size * 8000 / duration else 0L
            val hasAudio = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO) == "yes"
            if (size <= 0L && duration > 0) size = bitrate * duration / 8000
            val thumb = runCatching { r.getScaledFrameAtTime(minOf(1_000_000L, duration * 500L), MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 360, 360) }.getOrNull()
            JSONObject().put("name", name).put("size", size).put("durationMs", duration).put("width", w).put("height", h)
                .put("bitrate", bitrate).put("hasAudio", hasAudio).put("fps", frameRate(uri)).put("thumb", thumb?.let { dataUrl(it) } ?: "")
        } finally { r.release() }
    } catch (e: Exception) { null }

    private fun frameRate(uri: Uri): Int = runCatching {
        val ex = MediaExtractor()
        try {
            ex.setDataSource(activity, uri, null)
            (0 until ex.trackCount).map { ex.getTrackFormat(it) }
                .firstOrNull { it.getString(MediaFormat.KEY_MIME)?.startsWith("video/") == true && it.containsKey(MediaFormat.KEY_FRAME_RATE) }
                ?.let { runCatching { it.getInteger(MediaFormat.KEY_FRAME_RATE) }.getOrElse { _ -> it.getFloat(MediaFormat.KEY_FRAME_RATE).toInt() } } ?: 30
        } finally { ex.release() }
    }.getOrDefault(30)

    private fun dataUrl(bmp: Bitmap): String {
        val out = ByteArrayOutputStream(); bmp.compress(Bitmap.CompressFormat.JPEG, 80, out); bmp.recycle()
        return "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    // ---- 만들기 ----
    fun encode(specJson: String): String = try {
        val spec = JSONObject(specJson)
        if (source == null) throw IllegalStateException("no source")
        main.post { plainRetry = false; start(spec) }
        "started"
    } catch (e: Exception) { "failed" }

    private fun start(spec: JSONObject, plain: Boolean = false) {
        val src = source ?: run { emit("onError('read')"); return }
        transformer?.cancel(); transformer = null
        lastSpec = spec
        dir.listFiles()?.forEach { if (it != output?.parentFile) it.deleteRecursively() }
        val job = File(dir, "job_${System.currentTimeMillis()}").apply { mkdirs() }
        val name = safeName(spec.optString("name", "video.mp4")).let { if (it.endsWith(".mp4", true)) it else "$it.mp4" }
        val out = File(job, name)
        val videoSettings = VideoEncoderSettings.Builder().setBitrate(spec.getInt("videoBitrate")).build()
        val audioSettings = AudioEncoderSettings.Builder().setBitrate(spec.optInt("audioBitrate", 96_000)).build()
        val encoders = DefaultEncoderFactory.Builder(activity)
            .setRequestedVideoEncoderSettings(videoSettings)
            .setRequestedAudioEncoderSettings(audioSettings)
            .setEnableFallback(true)
            .build()
        val item = EditedMediaItem.Builder(MediaItem.fromUri(src))
            .setRemoveAudio(!spec.optBoolean("keepAudio", true))
            .setEffects(Effects(listOf(), listOf(Presentation.createForWidthAndHeight(spec.getInt("width"), spec.getInt("height"), Presentation.LAYOUT_SCALE_TO_FIT))))
            .build()
        val composition = Composition.Builder(listOf(EditedMediaItemSequence(listOf(item))))
            // HDR(밝기 정보가 많은 최신 폰 영상)은 어디서나 보이는 보통 영상으로 바꾼다.
            .apply { if (!plain) setHdrMode(Composition.HDR_MODE_TONE_MAP_HDR_TO_SDR_USING_OPEN_GL) }
            .build()
        val t = Transformer.Builder(activity)
            .setVideoMimeType(MimeTypes.VIDEO_H264)
            .setAudioMimeType(MimeTypes.AUDIO_AAC)
            .setEncoderFactory(encoders)
            .addListener(object : Transformer.Listener {
                override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                    if (transformer == null) return
                    transformer = null; keepScreenOn(false)
                    output?.takeIf { it != out }?.parentFile?.deleteRecursively()
                    output = out
                    io.execute {
                        val thumb = runCatching {
                            val r = MediaMetadataRetriever()
                            try { r.setDataSource(out.absolutePath); r.getScaledFrameAtTime(500_000L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC, 360, 360)?.let { dataUrl(it) } } finally { r.release() }
                        }.getOrNull() ?: ""
                        emit("onDone(" + JSONObject().put("size", out.length()).put("thumb", thumb) + ")")
                    }
                }
                override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
                    if (transformer == null) return
                    transformer = null
                    job.deleteRecursively()
                    // 일부 폰은 HDR 바꾸기를 못 한다. 그때는 한 번만 그대로 다시 해 본다.
                    if (!plain && !plainRetry) { plainRetry = true; start(spec, plain = true); return }
                    keepScreenOn(false)
                    emit("onError('encode')")
                }
            })
            .build()
        transformer = t
        keepScreenOn(true)
        t.start(composition, out.absolutePath)
        main.postDelayed(tick, 300)
    }

    private val tick = object : Runnable {
        override fun run() {
            val t = transformer ?: return
            if (t.getProgress(holder) == Transformer.PROGRESS_STATE_AVAILABLE) emit("onProgress(${holder.progress / 100.0})")
            main.postDelayed(this, 400)
        }
    }

    private fun keepScreenOn(on: Boolean) {
        if (on) activity.window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        else activity.window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    }

    fun cancel() {
        val t = transformer ?: return
        transformer = null
        runCatching { t.cancel() }
        keepScreenOn(false)
    }

    fun clear() { cancel(); source = null; output = null; dir.listFiles()?.forEach { it.deleteRecursively() } }

    // ---- 저장 / 보내기 ----
    /** 갤러리 '사진집사' 앨범(동영상/Movies/사진집사)에 저장한다. 권한 필요 없음(안드로이드 10 이상). */
    fun save(album: String, where: String, failMessage: String): String = try {
        val file = output ?: throw IllegalStateException("missing")
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, file.name)
            put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
            put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_MOVIES + "/" + album)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val resolver = activity.contentResolver
        val uri = resolver.insert(MediaStore.Video.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), values) ?: throw IllegalStateException("insert")
        try {
            resolver.openOutputStream(uri)!!.use { o -> FileInputStream(file).use { it.copyTo(o) } }
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (e: Exception) { resolver.delete(uri, null, null); throw e }
        JSONObject().put("status", "saved").put("where", where).toString()
    } catch (e: Exception) {
        JSONObject().put("status", "failed").put("message", failMessage).toString()
    }

    fun share(title: String, failMessage: String): String = try {
        val file = output ?: throw IllegalStateException("missing")
        val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", file)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "video/mp4"
            putExtra(Intent.EXTRA_STREAM, uri)
            clipData = ClipData.newRawUri("video", uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        main.post { activity.startActivity(Intent.createChooser(send, title)) }
        JSONObject().put("status", "shared").toString()
    } catch (e: Exception) {
        JSONObject().put("status", "failed").put("message", failMessage).toString()
    }

    private fun safeName(name: String): String =
        name.replace(Regex("[\\\\/:*?\"<>|\\u0000-\\u001f]"), "_").trim().ifEmpty { "video.mp4" }.take(120)
}
