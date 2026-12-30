package io.github.sphyserx.ecampus

import android.app.AlarmManager
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.util.SizeF
import android.widget.RemoteViews
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

/**
 * Widget « À rendre ». Redessiné quand ce qu'il montre change : après une synchro (appli ouverte ou fermée), après un
 * geste dans l'appli, et par une alarme à minuit ou quand une échéance passe. L'alarme ne réveille pas le téléphone :
 * elle attend qu'il le soit. Aucun rafraîchissement périodique.
 */
class TodoWidget : AppWidgetProvider() {
    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) = later(context)

    override fun onAppWidgetOptionsChanged(c: Context, m: AppWidgetManager, id: Int, options: Bundle) = later(c)

    override fun onDisabled(context: Context) = Widgets.stop(context)

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action in CLOCK) later(context) else super.onReceive(context, intent)
    }

    /** La base se lit hors du fil principal. */
    private fun later(context: Context) {
        val pending = goAsync()
        val app = context.applicationContext
        Widgets.pool.execute {
            try {
                Widgets.refresh(app)
            } finally {
                pending?.finish()
            }
        }
    }

    companion object {
        const val REFRESH = "io.github.sphyserx.ecampus.WIDGET"
        private val CLOCK = setOf(REFRESH, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED)
    }
}

object Widgets {
    val pool = Executors.newSingleThreadExecutor()

    private const val DEFAULT_WIDTH = 250
    private const val DEFAULT_HEIGHT = 120
    private const val RETRY_S = 300L

    /** Tailles différentes qu'un RemoteViews accepte. */
    private const val MAX_SIZES = 16

    /** Marge laissée à Android sans alarme exacte : sa fenêtre la plus courte. */
    private const val WINDOW_MS = 600_000L

    private fun ids(c: Context): IntArray =
        AppWidgetManager.getInstance(c).getAppWidgetIds(ComponentName(c, TodoWidget::class.java))

    fun refresh(c: Context) {
        val ids = ids(c)
        if (ids.isEmpty()) return stop(c)
        val now = WidgetState.nowSeconds()
        val state = WidgetState.read(c, now) ?: return schedule(c, now + RETRY_S)
        val manager = AppWidgetManager.getInstance(c)
        val views = WidgetViews(c, state, now)
        for (id in ids) manager.updateAppWidget(id, sized(views, manager.getAppWidgetOptions(id)))
        val shown = state.items.take(WidgetShape.TALL.rows).map { it.due }
        val lesson = listOfNotNull(state.lesson?.start, state.lesson?.end)
        schedule(c, WidgetModel.nextRefresh(shown, lesson, now))
    }

    /** Une vue par taille que le lanceur annonce (Android 12), sinon la paysage et la portrait. */
    private fun sized(views: WidgetViews, options: Bundle): RemoteViews {
        fun dp(key: String, fallback: Int) = options.getInt(key).takeIf { it > 0 } ?: fallback
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            @Suppress("DEPRECATION")
            val sizes = options.getParcelableArrayList<SizeF>(AppWidgetManager.OPTION_APPWIDGET_SIZES)
            if (!sizes.isNullOrEmpty()) {
                val kept = sizes.distinct().take(MAX_SIZES)
                return RemoteViews(kept.associateWith { views.at(it.width.roundToInt(), it.height.roundToInt()) })
            }
        }
        val minWidth = dp(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, DEFAULT_WIDTH)
        val minHeight = dp(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, DEFAULT_HEIGHT)
        val landscape = views.at(dp(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, minWidth), minHeight)
        val portrait = views.at(minWidth, dp(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, minHeight))
        return RemoteViews(landscape, portrait)
    }

    private fun alarm(c: Context): PendingIntent {
        val intent = Intent(c, TodoWidget::class.java).setAction(TodoWidget.REFRESH)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(c, 0, intent, flags)
    }

    private fun schedule(c: Context, at: Long) {
        val am = c.getSystemService(AlarmManager::class.java)
        val ms = TimeUnit.SECONDS.toMillis(at)
        // RTC et non RTC_WAKEUP : un téléphone en veille n'est pas réveillé pour redessiner un écran éteint.
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || am.canScheduleExactAlarms()) {
            am.setExact(AlarmManager.RTC, ms, alarm(c))
        } else {
            am.setWindow(AlarmManager.RTC, ms, WINDOW_MS, alarm(c))
        }
    }

    fun stop(c: Context) = c.getSystemService(AlarmManager::class.java).cancel(alarm(c))
}
