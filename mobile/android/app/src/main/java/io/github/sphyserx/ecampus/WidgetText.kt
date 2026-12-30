package io.github.sphyserx.ecampus

import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale

/** Dates et phrases du widget, à l'heure de Paris. */
object WidgetText {
    private val PARIS = ZoneId.of("Europe/Paris")
    private val DAY = DateTimeFormatter.ofPattern("EEE d MMM", Locale.FRANCE)
    private val SHORT_DAY = DateTimeFormatter.ofPattern("d MMM", Locale.FRANCE)
    private val TIME = DateTimeFormatter.ofPattern("H'h'mm", Locale.FRANCE)

    private fun paris(ts: Long): ZonedDateTime = Instant.ofEpochSecond(ts).atZone(PARIS)

    /** Jours de calendrier entre maintenant et `ts`. */
    fun days(ts: Long, now: Long): Long = ChronoUnit.DAYS.between(paris(now).toLocalDate(), paris(ts).toLocalDate())

    fun nextMidnight(now: Long): Long = paris(now).toLocalDate().plusDays(1).atStartOfDay(PARIS).toEpochSecond()

    /** « 20270104 », pour la route de l'agenda. */
    fun routeDay(ts: Long): String = DateTimeFormatter.BASIC_ISO_DATE.format(paris(ts).toLocalDate())

    /** « aujourd'hui », « demain », « hier » ou « lun. 4 janv. ». */
    fun dayText(ts: Long, now: Long): String = when (days(ts, now)) {
        0L -> "aujourd'hui"
        1L -> "demain"
        -1L -> "hier"
        else -> DAY.format(paris(ts))
    }

    fun timeText(ts: Long): String = TIME.format(paris(ts))

    /** « Demain, 23h59 ». */
    fun dateText(ts: Long, now: Long): String {
        val day = dayText(ts, now).replaceFirstChar { it.titlecase(Locale.FRANCE) }
        return "$day, ${timeText(ts)}"
    }

    /** La ligne en une phrase, pour le lecteur d'écran. */
    fun spoken(item: WidgetItem, now: Long): String {
        val date = "${dayText(item.due, now)} à ${timeText(item.due)}"
        val state = if (item.due < now) "en retard depuis $date" else "à rendre $date, dans ${delay(item.due, now)}"
        return listOf(item.title, item.course, state).filter { it.isNotEmpty() }.joinToString(", ")
    }

    private fun delay(due: Long, now: Long): String {
        val (number, unit) = WidgetModel.countdown(due, now)
        val word = when (unit) {
            "min" -> "minute"
            "h" -> "heure"
            else -> "jour"
        }
        return if (number == "1") "$number $word" else "$number ${word}s"
    }

    /** « à jour à 14h05 » ; vide si jamais synchronisé. */
    fun freshness(synced: Long, now: Long): String = when {
        synced <= 0 -> ""
        days(synced, now) == 0L -> "à jour à ${timeText(synced)}"
        days(synced, now) == -1L -> "à jour hier à ${timeText(synced)}"
        else -> "à jour le ${SHORT_DAY.format(paris(synced))}"
    }
}
