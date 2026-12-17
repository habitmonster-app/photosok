package com.habitmonster.photosok

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import org.json.JSONArray
import java.util.Calendar
import java.util.concurrent.TimeUnit

/**
 * 다시 오기 알림(1.39). 사용자가 '내일 오면 이걸 받아요' 카드에서 켰을 때만 보낸다(처음엔 꺼짐).
 * 언제·무슨 글을 보낼지는 웹 화면(comeback.js)이 정해서 넘긴다: 다음 날·3일째·7일째 저녁 7시, 광고 없는 시간이 가득 찬 때.
 * 앱을 나갈 때마다 새 계획으로 바꾸므로, 그날 이미 앱을 연 날의 알림은 계획에 들어 있지 않다.
 * 밤(오후 9시 ~ 오전 9시)에는 절대 보내지 않는다: 늦게 깨어난 작업은 그냥 버린다. 인터넷은 쓰지 않는다.
 */
object Comeback {
    private const val CHANNEL = "comeback"
    private const val TAG = "comeback"
    private const val NOTE_BASE = 3900
    private const val NIGHT_START = 21
    private const val NIGHT_END = 9

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("photosok", Context.MODE_PRIVATE)
    fun enabled(ctx: Context) = prefs(ctx).getBoolean("comebackOn", false)
    fun setEnabled(ctx: Context, on: Boolean) { prefs(ctx).edit().putBoolean("comebackOn", on).apply() }
    fun savePlan(ctx: Context, json: String) { prefs(ctx).edit().putString("comebackPlan", json).apply() }

    fun status(ctx: Context): String = when {
        !enabled(ctx) -> "off"
        Weekly.canPost(ctx) -> "on"
        else -> "blocked"
    }

    fun cancel(ctx: Context) { runCatching { WorkManager.getInstance(ctx).cancelAllWorkByTag(TAG) } }

    /** 저장된 계획대로 예약한다(이전 예약은 모두 지운다). 꺼져 있거나 알림이 막혀 있으면 예약하지 않는다. */
    fun scheduleSaved(ctx: Context) {
        cancel(ctx)
        if (!enabled(ctx) || !Weekly.canPost(ctx)) return
        val arr = runCatching { JSONArray(prefs(ctx).getString("comebackPlan", "[]")) }.getOrNull() ?: return
        val now = System.currentTimeMillis()
        val wm = runCatching { WorkManager.getInstance(ctx) }.getOrNull() ?: return
        for (i in 0 until minOf(arr.length(), 8)) {
            val o = arr.optJSONObject(i) ?: continue
            val at = o.optLong("at", 0L)
            if (at <= now) continue
            val req = OneTimeWorkRequestBuilder<ComebackWorker>()
                .setInitialDelay(at - now, TimeUnit.MILLISECONDS)
                .setInputData(workDataOf(
                    "id" to NOTE_BASE + i, "at" to at,
                    "title" to o.optString("title").take(120), "body" to o.optString("body").take(240),
                    "launch" to o.optString("launch")))
                .addTag(TAG)
                .build()
            runCatching { wm.enqueue(req) }
        }
    }

    fun notifyNow(ctx: Context, id: Int, at: Long, title: String, body: String, launch: String) {
        if (!enabled(ctx) || !Weekly.canPost(ctx) || title.isBlank()) return
        val now = System.currentTimeMillis()
        val hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY)
        if (hour >= NIGHT_START || hour < NIGHT_END) return
        // 폰이 잠들어 있다가 한참 늦게 깨어났으면(3시간 넘게) 보내지 않는다.
        if (now - at > 3L * 3600_000L) return
        val nm = ctx.getSystemService(NotificationManager::class.java)
        nm.createNotificationChannel(NotificationChannel(CHANNEL, ctx.getString(R.string.comeback_channel), NotificationManager.IMPORTANCE_DEFAULT))
        val action = when (launch) {
            "daily" -> Weekly.ACTION_OPEN_DAILY
            "clean" -> StorageWidget.ACTION_OPEN_CLEAN
            else -> Intent.ACTION_MAIN
        }
        val open = Intent(ctx, MainActivity::class.java).setAction(action)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val pi = PendingIntent.getActivity(ctx, id, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val note = NotificationCompat.Builder(ctx, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_flame)
            .setColor(0xFFFF9D4D.toInt())
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        runCatching { nm.notify(id, note) }
    }
}

class ComebackWorker(ctx: Context, params: WorkerParameters) : Worker(ctx, params) {
    override fun doWork(): Result {
        val d = inputData
        Comeback.notifyNow(applicationContext, d.getInt("id", 3900), d.getLong("at", 0L),
            d.getString("title") ?: "", d.getString("body") ?: "", d.getString("launch") ?: "")
        return Result.success()
    }
}
