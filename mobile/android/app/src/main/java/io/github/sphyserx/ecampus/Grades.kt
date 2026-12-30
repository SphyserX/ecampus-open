package io.github.sphyserx.ecampus

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import androidx.core.database.sqlite.transaction
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Bulletin ScoDoc relu appli fermée (SyncWorker) : même table `scodoc` et mêmes clés meta que le JS (core/scodoc.mjs).
 * Signale chaque note apparue depuis la lecture précédente et chaque nouvelle absence à justifier, sauf réglage coupé ;
 * la toute première lecture ne signale rien.
 */
object Grades {
    /** Codes d'échec gardés dans meta scodoc_error (le JS les traduit). Réseau et délai : retentés plus tard. */
    fun sync(c: Context) {
        if (!Credentials.stored(c)) return
        val now = TimeUnit.MILLISECONDS.toSeconds(System.currentTimeMillis())
        val list = try {
            Scodoc.fetch(c)
        } catch (f: Scodoc.Failure) {
            if (f.code != "network" && f.code != "timeout") Db.use(c) { db -> Db.setMeta(db, "scodoc_error", f.code) }
            return
        }
        val fresh = mutableListOf<String>()
        val missed = mutableListOf<JSONObject>()
        Db.use(c) { db ->
            val before = graded(db)
            db.transaction {
                for (s in list.objects()) store(db, s, now)
                Db.setMeta(db, "scodoc_synced", now.toString())
                Db.setMeta(db, "scodoc_error", "")
                missed.addAll(newAbsences(db, list, now))
            }
            if (before.isNotEmpty() && Db.wanted(db, "grades")) {
                val after = gradedWithLabels(db)
                for ((key, label) in after) if (key !in before) fresh.add(label)
            }
        }
        notify(c, fresh)
        notifyAbsences(c, missed)
    }

    private fun store(db: SQLiteDatabase, s: JSONObject, now: Long) {
        val json = JSONObject().put("semestre", s.getJSONObject("semestre")).put("releve", s.getJSONObject("releve"))
            .put("absences", s.opt("absences") ?: JSONObject.NULL)
        val row = ContentValues().apply {
            put("semestre", s.getString("id"))
            put("json", json.toString())
            put("synced_at", now)
        }
        Db.upsert(db, "scodoc", "semestre", row)
    }

    /**
     * Absences à signaler, même règle que core/scodoc.mjs : à la première lecture publiée, celles déjà là sont notées
     * comme connues ; ensuite, une alerte par absence non justifiée, réservée dans le journal partagé avec le JS.
     */
    private fun newAbsences(db: SQLiteDatabase, list: JSONArray, now: Long): List<JSONObject> {
        val published = list.objects().mapNotNull { it.optJSONObject("absences") }
        val all = published.flatMap { it.getJSONArray("list").objects() }
        if (published.isNotEmpty() && Db.meta(db, "absences_read").isNullOrEmpty()) {
            for (a in all) Db.claim(db, AbsenceText.key(a), now)
            Db.setMeta(db, "absences_read", "1")
        }
        val fresh = all.filter { Absences.toJustify(it) && Db.claim(db, AbsenceText.key(it), now) }
        // Rien avant la première synchro complète de l'appli, ni réglage coupé ; la réservation reste, sans rattrapage.
        val wanted = Db.meta(db, "notif_baseline") != null && Db.wanted(db, "absences")
        return if (wanted) fresh.reversed() else emptyList()
    }

    private fun notifyAbsences(c: Context, fresh: List<JSONObject>) {
        if (fresh.size <= MAX_SINGLE) {
            for (a in fresh) {
                val text = AbsenceText.whenText(a)
                val id = ReminderPlan.notifId(AbsenceText.key(a))
                Reminders.show(c, id, "Nouvelle absence à justifier", text, "#/grades")
            }
        } else {
            val body = fresh.take(MAX_SINGLE).joinToString(" · ", transform = AbsenceText::whenText)
            val id = ReminderPlan.notifId("abs:lot")
            Reminders.show(c, id, "${fresh.size} absences à justifier", body, "#/grades")
        }
    }

    /** Le texte ne donne pas la note : il se lirait sur l'écran verrouillé. */
    private fun notify(c: Context, fresh: List<String>) {
        if (fresh.isEmpty()) return
        if (fresh.size <= MAX_SINGLE) {
            for ((k, label) in fresh.withIndex()) Reminders.show(c, NOTIF_BASE + k, "Nouvelle note", label, "#/grades")
        } else {
            val body = fresh.take(MAX_SINGLE).joinToString(" · ")
            Reminders.show(c, NOTIF_BASE, "${fresh.size} nouvelles notes", body, "#/grades")
        }
    }

    private const val NOTIF_BASE = 0x5C0D0

    /** Au-delà, une seule alerte pour toutes. */
    private const val MAX_SINGLE = 3

    private fun graded(db: SQLiteDatabase): Set<String> = gradedWithLabels(db).keys

    /** Évaluations notées : clé « semestre/module/id » -> « R1.01 · Contrôle » (sans la note : écran verrouillé). */
    private fun gradedWithLabels(db: SQLiteDatabase): Map<String, String> =
        db.rows("SELECT semestre, json FROM scodoc") { it.getString(0) to it.getString(1) }
            .flatMap { (semester, json) -> gradedIn(semester, json) }.toMap()

    private fun gradedIn(semester: String, json: String): List<Pair<String, String>> {
        val releve = runCatching { JSONObject(json).optJSONObject("releve") }.getOrNull()
        return listOf("ressources", "saes").flatMap { group ->
            val modules = releve?.optJSONObject(group) ?: JSONObject()
            modules.keys().asSequence().toList().flatMap { code ->
                evaluations(modules.optJSONObject(code)).map { e ->
                    val name = e.optString("description").ifBlank { "Évaluation" }
                    "$semester/$code/${e.opt("id")}" to "${displayCode(code)} · $name"
                }
            }
        }
    }

    /** Évaluations d'un module qui ont une note chiffrée. */
    private fun evaluations(module: JSONObject?): List<JSONObject> {
        val list = module?.optJSONArray("evaluations") ?: JSONArray()
        return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.filter { e ->
            val note = e.opt("note").let { if (it is JSONObject) it.opt("value") else it }
            note?.toString()?.replace(',', '.')?.toDoubleOrNull() != null
        }
    }

    /** « RT1R04 » devient « R1.04 » et « RT1SA01 » « SAÉ 1.01 », comme dans l'appli. */
    private fun displayCode(c: String): String =
        Regex("^RT(\\d)R(\\d+)$").matchEntire(c)?.let { "R${it.groupValues[1]}.${it.groupValues[2]}" }
            ?: Regex("^RT(\\d)SA(\\d+)$").matchEntire(c)?.let { "SAÉ ${it.groupValues[1]}.${it.groupValues[2]}" }
            ?: c
}
