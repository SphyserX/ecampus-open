package io.github.sphyserx.ecampus

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.text.SpannableString
import android.text.Spanned
import android.text.style.RelativeSizeSpan
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews

/** Dessin d'un état à une taille donnée. */
class WidgetViews(private val c: Context, private val state: WidgetState, private val now: Long) {
    private val painter = WidgetPainter(c, state)

    fun at(width: Int, height: Int): RemoteViews {
        val shape = WidgetModel.shape(width, height, c.resources.configuration.fontScale)
        val message = state.message
        return when {
            // Sans échéance, le grand widget garde le prochain cours.
            message != null && !(shape == WidgetShape.TALL && state.lesson != null) -> message(message)
            shape == WidgetShape.SMALL -> small(height)
            else -> list(shape)
        }
    }

    private fun frame(layout: Int) = RemoteViews(c.packageName, layout).apply {
        painter.paint(this, R.id.widget_bg, "setColorFilter") { it.surface }
        painter.paint(this, R.id.widget_edge, "setColorFilter") { it.edge }
        setOnClickPendingIntent(R.id.widget_root, open("#/"))
    }

    private fun message(message: Pair<String, String>) = frame(R.layout.widget_state).apply {
        painter.text(this, R.id.widget_label, c.getString(R.string.widget_label)) { it.accent }
        painter.text(this, R.id.widget_title, message.first) { it.text }
        painter.text(this, R.id.widget_sub, message.second) { it.muted }
        setContentDescription(R.id.widget_root, "${message.first}. ${message.second}")
    }

    /** Délai en gros, unité plus petite. */
    private fun delay(due: Long): CharSequence {
        val (number, unit) = WidgetModel.countdown(due, now)
        if (unit.isEmpty()) return number
        val out = SpannableString("$number $unit")
        out.setSpan(RelativeSizeSpan(UNIT_SIZE), number.length, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
        return out
    }

    private fun urgency(due: Long): (WidgetColors) -> String = {
        when {
            due < now -> it.late
            due - now < SOON_S -> it.soon
            else -> it.text
        }
    }

    private fun small(height: Int) = frame(R.layout.widget_small).apply {
        val item = state.items.first()
        val roomy = height / c.resources.configuration.fontScale >= ROOMY_DP
        painter.text(this, R.id.widget_label, c.getString(R.string.widget_label)) { it.accent }
        painter.text(this, R.id.widget_count, delay(item.due), urgency(item.due))
        // « En retard » est un mot, pas un nombre : écrit plus petit pour tenir sur la largeur.
        val big = if (roomy && item.due >= now) BIG_SP else LATE_SP
        setTextViewTextSize(R.id.widget_count, TypedValue.COMPLEX_UNIT_SP, big)
        painter.text(this, R.id.widget_title, item.title) { it.text }
        setInt(R.id.widget_title, "setMaxLines", if (roomy) 2 else 1)
        painter.text(this, R.id.widget_sub, WidgetText.dateText(item.due, now)) { it.muted }
        setOnClickPendingIntent(R.id.widget_root, open(item.route))
        setContentDescription(R.id.widget_root, WidgetText.spoken(item, now))
    }

    private fun list(shape: WidgetShape) = frame(R.layout.widget_list).apply {
        painter.text(this, R.id.widget_label, c.getString(R.string.widget_label)) { it.accent }
        val fresh = WidgetText.freshness(state.synced, now)
        painter.text(this, R.id.widget_fresh, fresh) { it.muted }
        removeAllViews(R.id.widget_rows)
        val rows = state.items.take(shape.rows)
        rows.forEachIndexed { k, item -> addView(R.id.widget_rows, row(item, k == 0)) }
        // Moins de lignes que de place : les lignes gardent leur hauteur.
        for (k in rows.size until shape.rows) {
            addView(R.id.widget_rows, RemoteViews(c.packageName, R.layout.widget_gap))
        }
        val none = state.message
        setViewVisibility(R.id.widget_none, if (none == null) View.GONE else View.VISIBLE)
        setViewVisibility(R.id.widget_rows, if (none == null) View.VISIBLE else View.GONE)
        if (none != null) painter.text(this, R.id.widget_none, none.first) { it.text }
        lesson(this, state.lesson.takeIf { shape == WidgetShape.TALL })
    }

    private fun row(item: WidgetItem, first: Boolean) = RemoteViews(c.packageName, R.layout.widget_row).apply {
        setViewVisibility(R.id.widget_line, if (first) View.INVISIBLE else View.VISIBLE)
        painter.paint(this, R.id.widget_line, "setBackgroundColor") { it.line }
        painter.text(this, R.id.widget_title, item.title) { it.text }
        val date = if (item.course.isEmpty()) {
            WidgetText.dateText(item.due, now)
        } else {
            "${item.course} · ${WidgetText.dayText(item.due, now)}, ${WidgetText.timeText(item.due)}"
        }
        painter.text(this, R.id.widget_sub, date) { it.muted }
        painter.text(this, R.id.widget_count, delay(item.due), urgency(item.due))
        setOnClickPendingIntent(R.id.widget_row, open(item.route))
        setContentDescription(R.id.widget_row, WidgetText.spoken(item, now))
    }

    private fun lesson(views: RemoteViews, lesson: Lesson?) {
        views.setViewVisibility(R.id.widget_class, if (lesson == null) View.GONE else View.VISIBLE)
        if (lesson == null) return
        val day = if (lesson.start <= now) "en cours" else WidgetText.dayText(lesson.start, now)
        val time = WidgetText.timeText(lesson.start)
        painter.paint(views, R.id.widget_class_line, "setBackgroundColor") { it.line }
        painter.text(views, R.id.widget_class_label, c.getString(R.string.widget_class)) { it.accent }
        painter.text(views, R.id.widget_class_day, day) { it.muted }
        painter.text(views, R.id.widget_class_time, time) { it.text }
        painter.text(views, R.id.widget_class_what, lesson.label) { it.muted }
        views.setOnClickPendingIntent(R.id.widget_class, open("#/calendar/${WidgetText.routeDay(lesson.start)}"))
        val spoken = "Prochain cours, $day à $time, ${lesson.label}"
        views.setContentDescription(R.id.widget_class, spoken)
    }

    /** Ouvre l'appli sur `route` ; l'adresse rend chaque intention distincte des autres. */
    private fun open(route: String): PendingIntent {
        val intent = Reminders.openIntent(c, route).setData(Uri.parse("ecampus-widget:$route"))
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getActivity(c, 0, intent, flags)
    }

    private companion object {
        const val SOON_S = 48 * 3600L
        const val UNIT_SIZE = 0.45f
        const val BIG_SP = 40f
        const val LATE_SP = 26f
        const val ROOMY_DP = 150
    }
}

/** Couleurs du thème choisi ; en mode « auto », le téléphone passe seul du clair au sombre (Android 12 et plus). */
private class WidgetPainter(c: Context, private val state: WidgetState) {
    private val systemDark =
        c.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    fun paint(views: RemoteViews, id: Int, method: String, pick: (WidgetColors) -> String) {
        fun color(dark: Boolean) = Color.parseColor(pick(WidgetColors.of(state.palette, dark)))
        if (state.mode == null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            views.setColorInt(id, method, color(false), color(true))
        } else {
            views.setInt(id, method, color(state.mode?.let { it == "dark" } ?: systemDark))
        }
    }

    fun text(views: RemoteViews, id: Int, value: CharSequence, pick: (WidgetColors) -> String) {
        views.setTextViewText(id, value)
        paint(views, id, "setTextColor", pick)
    }
}
