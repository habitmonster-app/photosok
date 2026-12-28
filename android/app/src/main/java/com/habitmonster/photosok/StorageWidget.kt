package com.habitmonster.photosok

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Environment
import android.os.StatFs
import android.widget.RemoteViews

/**
 * 홈 화면 위젯: 휴대폰에 남은 저장공간과 사진집사로 지금까지 비운 용량을 보여 준다.
 * 누르면 사진집사의 공간 확보 화면이 열린다. 아래 주황 단추(1.35)는 오늘의 정리와 연속 기록. 권한이 필요 없고, 인터넷도 쓰지 않는다.
 * 숫자는 30분마다(안드로이드가 정한 가장 짧은 간격) 그리고 앱을 나갈 때마다 새로 맞춘다.
 */
class StorageWidget : AppWidgetProvider() {

    companion object {
        const val ACTION_OPEN_CLEAN = "com.habitmonster.photosok.OPEN_CLEAN"

        /** 1.5GB, 820MB처럼 짧게 (안드로이드 설정 앱처럼 1000 단위). */
        fun size(bytes: Long): String = when {
            bytes >= 1_000_000_000L -> {
                val gb = bytes / 1e9
                if (gb >= 100) "%.0fGB".format(gb) else "%.1fGB".format(gb).replace(".0GB", "GB")
            }
            bytes >= 1_000_000L -> "%.0fMB".format(bytes / 1e6)
            else -> "%.0fKB".format(maxOf(1.0, bytes / 1e3))
        }

        fun refresh(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = runCatching { mgr.getAppWidgetIds(ComponentName(context, StorageWidget::class.java)) }.getOrNull() ?: return
            if (ids.isNotEmpty()) update(context, mgr, ids)
        }

        fun update(context: Context, mgr: AppWidgetManager, ids: IntArray) {
            val stat = runCatching { StatFs(Environment.getDataDirectory().path) }.getOrNull()
            val total = stat?.totalBytes ?: 0L
            val free = stat?.availableBytes ?: 0L
            val usedPct = if (total > 0) (((total - free) * 100) / total).toInt().coerceIn(0, 100) else 0
            val freed = context.getSharedPreferences("photosok", Context.MODE_PRIVATE).getLong("freedTotal", 0L)
            val open = Intent(context, MainActivity::class.java).setAction(ACTION_OPEN_CLEAN)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val pi = PendingIntent.getActivity(context, 7, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            // 오늘의 정리 단추: 연속 기록은 마지막으로 정리한 날이 오늘이나 어제일 때만 이어진 것으로 본다.
            val p = context.getSharedPreferences("photosok", Context.MODE_PRIVATE)
            val fmt = java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US)
            val today = fmt.format(java.util.Date())
            val yesterday = fmt.format(java.util.Date(System.currentTimeMillis() - 86_400_000L))
            val last = p.getString("dailyLast", "") ?: ""
            val streak = if (last == today || last == yesterday) p.getInt("dailyStreak", 0) else 0
            val dailyDone = p.getString("dailyDone", "") == today
            val dailyText = when {
                dailyDone -> context.resources.getQuantityString(R.plurals.widget_daily_done, streak, streak)
                streak > 0 -> context.resources.getQuantityString(R.plurals.widget_daily_streak, streak, streak)
                else -> context.getString(R.string.widget_daily)
            }
            val openDaily = Intent(context, MainActivity::class.java).setAction(Weekly.ACTION_OPEN_DAILY)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            val piDaily = PendingIntent.getActivity(context, 8, openDaily, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            for (id in ids) {
                val v = RemoteViews(context.packageName, R.layout.widget_storage)
                v.setTextViewText(R.id.wFree, size(free))
                v.setTextViewText(R.id.wTotal, context.getString(R.string.widget_of_total, size(total)))
                v.setProgressBar(R.id.wBar, 100, usedPct, false)
                v.setTextViewText(R.id.wFreed,
                    if (freed >= 1_000_000L) context.getString(R.string.widget_freed, size(freed)) else context.getString(R.string.widget_tap))
                v.setOnClickPendingIntent(R.id.wRoot, pi)
                // 갤러리 정리는 안드로이드 11 이상에서만 된다. 2×2 칸에 다 들어가도록 이때는 '비운 용량' 줄 대신 단추를 보여 준다.
                if (android.os.Build.VERSION.SDK_INT >= 30) {
                    v.setViewVisibility(R.id.wFreed, android.view.View.GONE)
                    v.setViewVisibility(R.id.wDaily, android.view.View.VISIBLE)
                    v.setTextViewText(R.id.wDaily, dailyText)
                    v.setOnClickPendingIntent(R.id.wDaily, piDaily)
                }
                mgr.updateAppWidget(id, v)
            }
        }
    }

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        update(context, appWidgetManager, appWidgetIds)
    }
}
