package io.github.sphyserx.ecampus

import kotlin.math.max
import kotlin.math.roundToLong

enum class WidgetKind { ASSIGN, QUIZ, PERSO }

/** Une ligne du widget : un devoir, un test ou une tâche personnelle à faire. */
data class WidgetItem(val kind: WidgetKind, val id: Long, val title: String, val course: String, val due: Long) {
    /** Écran ouvert en touchant la ligne ; un test ouvre « À rendre ». */
    val route get() = when (kind) {
        WidgetKind.ASSIGN -> "#/a/$id"
        WidgetKind.PERSO -> "#/p/$id"
        WidgetKind.QUIZ -> "#/"
    }
}

/** Prochain cours de l'emploi du temps : jamais celui qui a déjà commencé, comme sur l'accueil. */
data class Lesson(
    val start: Long,
    val code: String?,
    val title: String,
    val type: String?,
    val location: String?,
) {
    val label get() = listOf(code ?: title, type, location).filterNot { it.isNullOrBlank() }.joinToString(" · ")
}

/** Délai en gros chiffres ; `unit` vide pour un retard. */
data class Countdown(val number: String, val unit: String) {
    override fun toString() = if (unit.isEmpty()) number else "$number $unit"
}

/** Ce que la place permet : une échéance, une ligne, deux lignes, ou trois et le prochain cours. */
enum class WidgetShape(val rows: Int) {
    SMALL(ONE_ROW),
    STRIP(ONE_ROW),
    WIDE(TWO_ROWS),
    TALL(THREE_ROWS),
}

private const val ONE_ROW = 1
private const val TWO_ROWS = 2
private const val THREE_ROWS = 3

/** Contenu du widget, sans Android : mêmes règles que « À rendre » (ui/format.js, core/assignments.mjs). */
object WidgetModel {
    private const val OLD_DAYS = 30L
    private const val MINUTE = 60L
    private const val HOUR = 3600L
    private const val DAY_S = 86_400L

    /** Entre deux rafraîchissements d'un délai qui change, au moins. */
    private const val MIN_STEP = 5 * MINUTE

    private const val LIST_WIDTH_DP = 220
    private const val TALL_HEIGHT_DP = 200
    private const val WIDE_HEIGHT_DP = 110

    /**
     * Les prochaines échéances, la plus proche d'abord. Un retard n'apparaît que s'il n'y a rien à venir
     * (le plus récent d'abord). Ni rendus, ni faits, ni « Anciens », ni sans date.
     */
    fun pick(tasks: List<Task>, quizzes: List<Quiz>, persos: List<Perso>, now: Long): List<WidgetItem> {
        val old = now - OLD_DAYS * DAY_S
        val assigns = tasks.filter { it.open && it.listed(now) && it.due > 0 && (it.pending || it.due >= old) }
            .map { WidgetItem(WidgetKind.ASSIGN, it.id, it.name, it.course, it.due) }
        val tests = quizzes.filter { it.closes > now }
            .map { WidgetItem(WidgetKind.QUIZ, it.cmid, it.name, it.course, it.closes) }
        val own = persos.filter { !it.done && it.due > 0 && it.due >= old }
            .map { WidgetItem(WidgetKind.PERSO, it.id, it.name, it.course, it.due) }
        val all = (assigns + tests + own).sortedBy { it.due }
        return all.filter { it.due >= now }.ifEmpty { all.asReversed() }
    }

    fun countdown(due: Long, now: Long): Countdown {
        val s = due - now
        return when {
            s < 0 -> Countdown("En retard", "")
            s < HOUR -> Countdown("${max(1, rounded(s, MINUTE))}", "min")
            s < DAY_S -> Countdown("${rounded(s, HOUR)}", "h")
            else -> Countdown("${max(1, WidgetText.days(due, now))}", "j")
        }
    }

    private fun rounded(seconds: Long, unit: Long) = (seconds.toDouble() / unit).roundToLong()

    /**
     * Prochain instant où l'affichage change : minuit (les « demain » deviennent « aujourd'hui »),
     * une échéance affichée qui passe (une seconde après : elle est alors en retard), son délai qui change, le début
     * du cours affiché (le suivant prend sa place).
     */
    fun nextRefresh(dues: List<Long>, lessonStart: Long?, now: Long): Long {
        val midnight = WidgetText.nextMidnight(now)
        val steps = dues.filter { it >= now }.map { max(nextStep(it, now), now + MIN_STEP).coerceAtMost(it + 1) }
        return (steps + listOfNotNull(lessonStart?.takeIf { it > now }) + midnight).min()
    }

    private fun nextStep(due: Long, now: Long): Long {
        val s = due - now
        // Au-delà d'un jour, les jours changent à minuit ; puis vient le passage aux heures.
        if (s >= DAY_S) return due - DAY_S + 1
        val unit = if (s < HOUR) MINUTE else HOUR
        return due - (rounded(s, unit) * unit - unit / 2) + 1
    }

    /** Forme d'après la taille en dp ; un texte agrandi demande plus de hauteur. */
    fun shape(width: Int, height: Int, fontScale: Float): WidgetShape {
        val room = height / fontScale
        return when {
            width < LIST_WIDTH_DP -> WidgetShape.SMALL
            room >= TALL_HEIGHT_DP -> WidgetShape.TALL
            room >= WIDE_HEIGHT_DP -> WidgetShape.WIDE
            else -> WidgetShape.STRIP
        }
    }
}
