package com.habitmonster.photosok

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.MediaStore
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.Calendar
import java.util.concurrent.TimeUnit

/**
 * 주간 정리 알림(1.35). 사용자가 '오늘의 정리' 화면에서 켰을 때만 보낸다(처음엔 꺼짐).
 * 일요일 저녁 7시 무렵 한 번, 이번 주(7일) 갤러리에 새로 늘어난 스크린샷·사진 수를 세어 알려 준다.
 * 세는 것은 이 휴대폰 안에서만 하고, 사진 권한이 없으면 숫자 없이 알린다. 인터넷은 쓰지 않는다.
 */
object Weekly {
    const val ACTION_OPEN_DAILY = "com.habitmonster.photosok.OPEN_DAILY"
    private const val CHANNEL = "weekly"
    private const val WORK = "weekly-cleanup"
    private const val NOTE_ID = 3501

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("photosok", Context.MODE_PRIVATE)
    fun enabled(ctx: Context) = prefs(ctx).getBoolean("weeklyOn", false)
    fun setEnabled(ctx: Context, on: Boolean) { prefs(ctx).edit().putBoolean("weeklyOn", on).apply() }

    fun canPost(ctx: Context): Boolean {
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return false
        return NotificationManagerCompat.from(ctx).areNotificationsEnabled()
    }

    fun status(ctx: Context): String = when {
        !enabled(ctx) -> "off"
        canPost(ctx) -> "on"
        else -> "blocked"
    }

    /** 다음 일요일 저녁 7시까지 기다렸다가 7일마다. 이미 예약돼 있으면 그대로 둔다. */
    fun schedule(ctx: Context) {
        val now = Calendar.getInstance()
        val next = (now.clone() as Calendar).apply {
            set(Calendar.DAY_OF_WEEK, Calendar.SUNDAY)
            set(Calendar.HOUR_OF_DAY, 19); set(Calendar.MINUTE, 0); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
            while (!after(now)) add(Calendar.DAY_OF_MONTH, 7)
        }
        val req = PeriodicWorkRequestBuilder<WeeklyWorker>(7, TimeUnit.DAYS)
            .setInitialDelay(next.timeInMillis - now.timeInMillis, TimeUnit.MILLISECONDS)
            .build()
        runCatching { WorkManager.getInstance(ctx).enqueueUniquePeriodicWork(WORK, ExistingPeriodicWorkPolicy.KEEP, req) }
    }

    fun cancel(ctx: Context) { runCatching { WorkManager.getInstance(ctx).cancelUniqueWork(WORK) } }

    private fun mediaAllowed(ctx: Context): Boolean {
        val perms = when {
            Build.VERSION.SDK_INT >= 34 -> listOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
            Build.VERSION.SDK_INT >= 33 -> listOf(Manifest.permission.READ_MEDIA_IMAGES)
            else -> listOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        return perms.any { ctx.checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED }
    }

    /** 지난 7일 동안 갤러리에 늘어난 (사진 수, 스크린샷 수). 권한이 없으면 (0, 0). */
    fun countWeek(ctx: Context): Pair<Int, Int> {
        if (!mediaAllowed(ctx)) return 0 to 0
        val since = (System.currentTimeMillis() / 1000L - 7L * 86400L).toString()
        val uri = MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
        val own = ctx.packageName
        fun count(extra: String?, args: Array<String>): Int = runCatching {
            val sel = "${MediaStore.Images.Media.DATE_ADDED} >= ? AND (${MediaStore.Images.Media.OWNER_PACKAGE_NAME} IS NULL OR ${MediaStore.Images.Media.OWNER_PACKAGE_NAME} != ?)" + (extra?.let { " AND $it" } ?: "")
            ctx.contentResolver.query(uri, arrayOf(MediaStore.Images.Media._ID), sel, arrayOf(since, own) + args, null)?.use { it.count } ?: 0
        }.getOrDefault(0)
        val photos = count(null, emptyArray())
        val shots = count(
            "(${MediaStore.Images.Media.RELATIVE_PATH} LIKE ? OR ${MediaStore.Images.Media.BUCKET_DISPLAY_NAME} LIKE ? OR ${MediaStore.Images.Media.DISPLAY_NAME} LIKE ?)",
            arrayOf("%Screenshot%", "Screenshot%", "Screenshot%"))
        return photos to shots
    }

    fun notifyNow(ctx: Context) {
        if (!enabled(ctx) || !canPost(ctx)) return
        val (photos, shots) = countWeek(ctx)
        val title = when {
            shots >= 5 -> ctx.getString(R.string.weekly_shots_title, shots)
            photos >= 10 -> ctx.getString(R.string.weekly_photos_title, photos)
            else -> ctx.getString(R.string.weekly_generic_title)
        }
        val body = if (shots >= 5 || photos >= 10) ctx.getString(R.string.weekly_body) else ctx.getString(R.string.weekly_generic_body)
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, ctx.getString(R.string.weekly_channel), NotificationManager.IMPORTANCE_DEFAULT))
        val open = Intent(ctx, MainActivity::class.java).setAction(ACTION_OPEN_DAILY)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pi = PendingIntent.getActivity(ctx, 9, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val note = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_flame)
            .setColor(0xFFFF9D4D.toInt())
            .setContentTitle(title)
            .setContentText(body)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        runCatching { nm.notify(NOTE_ID, note) }
    }
}

class WeeklyWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        Weekly.notifyNow(applicationContext)
        return Result.success()
    }
}
