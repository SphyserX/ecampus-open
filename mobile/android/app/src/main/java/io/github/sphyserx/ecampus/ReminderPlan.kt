package io.github.sphyserx.ecampus

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit
import java.util.Locale
import java.util.concurrent.TimeUnit
import kotlin.math.abs

/** Un de mes devoirs, tel que la base le connaît. Instants en secondes ; 0 : pas de date. */
data class Task(
    val id: Long,
    val name: String,
    val course: String,
    /** Échéance effective : la plus tardive entre celle du devoir et la prolongation accordée à l'étudiant. */
    val due: Long,
    /** Dernière échéance connue des alertes ; null : jamais notée. */
    val known: Long?,
    /** La prolongation a déjà été lue sur eCampus. */
    val read: Boolean,
    val gone: Boolean,
    val courseEnd: Long,
    val submitted: Boolean,
    val done: Boolean,
    val pending: Boolean,
    /** Noté par le prof sans dépôt (oral, papier) : plus rien à rendre. */
    val gradedOnly: Boolean,
) {
    val open get() = !submitted && !gradedOnly && !done

    /** Marqué « fait » ; « rendu » passe avant (stateOf, core/assignments.mjs). */
    val markedDone get() = done && !submitted

    /** À montrer dans « À rendre » : même règle que isListed (core/assignments.mjs). */
    fun listed(now: Long): Boolean {
        val over = courseEnd in 1..now && due in 1 until now && open
        return pending || !gone && !over
    }

    /** État à relire : sans échéance, à venir ou d'hier ; pas rendu, jusqu'à 30 jours de retard (prolongation). */
    fun toRead(now: Long): Boolean =
        due == 0L || due > now - TimeUnit.DAYS.toSeconds(if (submitted) 1 else LATE_DAYS)

    private companion object {
        const val LATE_DAYS = 30L
    }
}

/** Un test pas encore terminé qui ferme bientôt. */
data class Quiz(val cmid: Long, val name: String, val course: String, val closes: Long)

/** Une tâche personnelle (core/personal.mjs). `due` : 0 sans date. */
data class Perso(val id: Long, val name: String, val course: String, val due: Long, val done: Boolean) {
    /** Faite ou déplacée depuis que son rappel, pour l'échéance `at`, a été programmé. */
    fun isStale(at: Long): Boolean = done || due != at
}

/** Notification à montrer tout de suite. */
data class Notice(val id: Int, val title: String, val body: String, val route: String)

/** Rappel à programmer. `ref` : « assignId », « quizId » ou « persoId », relu au moment de sonner avec `due`. */
data class Alarm(
    val key: String,
    val at: Long,
    val title: String,
    val body: String,
    val route: String,
    val ref: String,
    val id: Long,
    val due: Long,
    val pending: Boolean,
) {
    fun json(): JSONObject = JSONObject().put("id", ReminderPlan.notifId(key)).put("at", at).put("title", title)
        .put("body", body).put("route", route).put(ref, id).put("due", due).put("pending", pending)
}

/**
 * Rappels et alertes d'échéance calculés appli fermée : mêmes règles, mêmes textes et mêmes identifiants que
 * core/reminders.mjs et mobile/local/reminders.mjs. Une règle changée d'un côté l'est de l'autre. Sans la base.
 */
object ReminderPlan {
    private val PARIS = ZoneId.of("Europe/Paris")
    private val WHEN = DateTimeFormatter.ofPattern("EEE d MMM, HH'h'mm", Locale.FRANCE)
    private const val DEFAULT_REMINDERS = "3d,1d,3h"
    private const val PENDING_REMINDERS = "1d,3h,1h"
    private const val SIXTY = 60L
    private const val HALF = 30L

    /** Délais écrits en minutes en dessous, en heures rondes au-dessus ou à 10 minutes près (lead). */
    private const val MINUTES_BELOW = 55
    private const val ROUND_FROM = 180
    private const val NEAR_HOUR = 10

    /** Condensé FNV-1a sur 32 bits (notifId). */
    private const val FNV_START = 0x811C9DC5
    private const val FNV_PRIME = 0x01000193

    /** Rappels des devoirs, des tests et des tâches encore à venir, un par seuil, comme planReminders. */
    fun alarms(
        tasks: List<Task>,
        quizzes: List<Quiz>,
        persos: List<Perso>,
        reminders: String,
        now: Long,
    ): List<Alarm> {
        val chosen = thresholds(reminders)
        val out = mutableListOf<Alarm>()
        for (t in tasks.filter { it.due > now && !it.markedDone }) {
            fun alarm(key: String, at: Long, title: String, body: String, pending: Boolean) =
                Alarm(key, at, "$title : ${t.name}", body, "#/a/${t.id}", "assignId", t.id, t.due, pending)
            if (t.open && t.listed(now)) {
                chosen.mapTo(out) { (tag, before) ->
                    val at = t.due - before
                    val title = "À rendre ${lead(tag, t.due, at)}"
                    alarm("due:${t.id}:${t.due}:$tag", at, title, "${t.course} · ${fmt(t.due)}", false)
                }
            }
            if (t.pending && !t.gradedOnly) {
                val prepared = "Ton dépôt est préparé sur le téléphone mais n'est pas envoyé."
                thresholds(PENDING_REMINDERS).mapTo(out) { (tag, before) ->
                    val key = "pending:${t.id}:${t.due}:$tag"
                    alarm(key, t.due - before, "PAS ENCORE RENDU", "$prepared Échéance ${fmt(t.due)}.", true)
                }
            }
        }
        for (q in quizzes.filter { it.closes > now }) {
            val body = listOf(q.course, fmt(q.closes)).filter { it.isNotEmpty() }.joinToString(" · ")
            chosen.mapTo(out) { (tag, before) ->
                val at = q.closes - before
                val title = "Test qui ferme ${lead(tag, q.closes, at)} : ${q.name}"
                Alarm("quiz:${q.cmid}:${q.closes}:$tag", at, title, body, "#/", "quizId", q.cmid, q.closes, false)
            }
        }
        persos.filter { !it.done && it.due > now }.forEach { out += persoAlarms(it, chosen) }
        return out.filter { it.at > now }
    }

    private fun persoAlarms(p: Perso, chosen: List<Pair<String, Long>>): List<Alarm> {
        val body = listOf(p.course, fmt(p.due)).filter { it.isNotEmpty() }.joinToString(" · ")
        return chosen.map { (tag, before) ->
            val at = p.due - before
            val title = "À faire ${lead(tag, p.due, at)} : ${p.name}"
            Alarm("perso:${p.id}:${p.due}:$tag", at, title, body, "#/p/${p.id}", "persoId", p.id, p.due, false)
        }
    }

    /** Seuils choisis dans l'appli (meta notif_prefs), sous la forme « 3d,1d,3h ». */
    fun reminders(prefs: JSONObject): String =
        prefs.optJSONArray("assign")?.let { l: JSONArray ->
            (0 until l.length()).joinToString(",") { l.optString(it) }
        } ?: DEFAULT_REMINDERS

    /** « 3d,1d,3h » : repère (j3, j1, h3) et durée en secondes, comme parseReminders. */
    fun thresholds(spec: String): List<Pair<String, Long>> = spec.split(",").mapNotNull { part ->
        val m = Regex("(\\d+)([dhm])", RegexOption.IGNORE_CASE).matchEntire(part.trim())
        val n = m?.groupValues?.get(1)?.toLong() ?: 0
        when (m?.groupValues?.last()?.lowercase()) {
            "d" -> "j$n" to TimeUnit.DAYS.toSeconds(n)
            "h" -> "h$n" to TimeUnit.HOURS.toSeconds(n)
            else -> "m$n" to TimeUnit.MINUTES.toSeconds(n)
        }.takeIf { n > 0 }
    }

    /** Délai qui reste au moment `from` : « demain », « dans 3 heures » (lead, core/reminders.mjs). */
    fun lead(tag: String, at: Long, from: Long): String {
        val days = ChronoUnit.DAYS.between(day(from), day(at))
        val m = maxOf(1, (at - from + HALF) / SIXTY)
        val h = (m + HALF) / SIXTY
        return when {
            tag.startsWith("j") -> if (days <= 0) "aujourd'hui" else if (days == 1L) "demain" else "dans $days jours"
            m < MINUTES_BELOW -> "dans $m minute${if (m > 1) "s" else ""}"
            m >= ROUND_FROM || abs(m - h * SIXTY) <= NEAR_HOUR -> "dans $h heure${if (h > 1) "s" else ""}"
            else -> "dans ${m / SIXTY} h ${(m % SIXTY).toString().padStart(2, '0')}"
        }
    }

    /**
     * Un rappel programmé pour l'échéance `due` (0 : version qui ne la disait pas) ne vaut plus rien : devoir inconnu,
     * fait, déplacé, rendu ou plus à montrer ; pour un dépôt préparé (`pending`), dépôt envoyé ou abandonné.
     */
    fun isStale(task: Task?, due: Long, pending: Boolean, now: Long): Boolean = when {
        task == null || task.markedDone || task.gradedOnly -> true
        due > 0 && task.due != due -> true
        pending -> !task.pending
        else -> task.submitted || !task.listed(now)
    }

    /** Échéance passée de `old` à `t.due`. null : les deux dates se lisent pareil. */
    fun moved(t: Task, old: Long): Notice? {
        val (title, what) = when {
            t.due == 0L -> "Échéance retirée" to "plus d'échéance, au lieu du ${fmt(old)}"
            old == 0L -> "Échéance fixée" to fmt(t.due)
            t.due > old -> "Échéance repoussée" to "${fmt(t.due)} au lieu de ${fmt(old)}"
            else -> "Échéance avancée" to "${fmt(t.due)} au lieu de ${fmt(old)}"
        }
        val same = t.due > 0 && old > 0 && fmt(t.due) == fmt(old)
        val body = "${t.name} : $what · ${t.course}"
        return if (same) null else Notice(notifId("date:${t.id}"), title, body, "#/a/${t.id}")
    }

    private fun day(ts: Long): LocalDate = Instant.ofEpochSecond(ts).atZone(PARIS).toLocalDate()

    private fun fmt(ts: Long): String = WHEN.format(Instant.ofEpochSecond(ts).atZone(PARIS))

    /** Identifiant stable d'une notification, le même que notifId côté JS (31 bits). */
    fun notifId(key: String): Int {
        var h = FNV_START.toInt()
        for (ch in key) h = (h xor ch.code) * FNV_PRIME
        return (h ushr 1).coerceAtLeast(1)
    }
}
