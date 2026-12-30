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
 * Signale chaque note apparue depuis la lecture précédente, sauf réglage coupé ; la toute première ne signale rien.
 */
object Grades {
    /** Codes d'échec gardés dans meta scodoc_error (le JS les traduit). Réseau et délai : simplement retentés plus tard. */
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
        var alerts = true
        Db.use(c) { db ->
            alerts = Db.gradeAlerts(db)
            val before = graded(db)
            db.transaction {
                for (i in 0 until list.length()) {
                    val s = list.getJSONObject(i)
                    val row = ContentValues().apply {
                        put("semestre", s.getString("id"))
                        put("json", JSONObject().put("semestre", s.getJSONObject("semestre")).put("releve", s.getJSONObject("releve")).toString())
                        put("synced_at", now)
                    }
                    Db.upsert(db, "scodoc", "semestre", row)
                }
                Db.setMeta(db, "scodoc_synced", now.toString())
                Db.setMeta(db, "scodoc_error", "")
            }
            if (before.isNotEmpty()) {
                val after = gradedWithLabels(db)
                for ((key, label) in after) if (key !in before) fresh.add(label)
            }
        }
        if (alerts) notify(c, fresh)
    }

    private fun notify(c: Context, fresh: List<String>) {
        if (fresh.isEmpty()) return
        if (fresh.size <= 3) {
            for ((k, label) in fresh.withIndex()) Reminders.show(c, NOTIF_BASE + k, "Nouvelle note", label, "#/grades")
        } else {
            Reminders.show(c, NOTIF_BASE, "${fresh.size} nouvelles notes", fresh.take(3).joinToString(" · "), "#/grades")
        }
    }

    private const val NOTIF_BASE = 0x5C0D0

    private fun graded(db: SQLiteDatabase): Set<String> = gradedWithLabels(db).keys

    /** Évaluations notées : clé « semestre/module/id » -> « R1.01 · Contrôle : 14,00 ». */
    private fun gradedWithLabels(db: SQLiteDatabase): Map<String, String> {
        val out = LinkedHashMap<String, String>()
        db.rawQuery("SELECT semestre, json FROM scodoc", null).use { cur ->
            while (cur.moveToNext()) {
                val sem = cur.getString(0)
                val releve = runCatching { JSONObject(cur.getString(1)).optJSONObject("releve") }.getOrNull() ?: continue
                for (group in arrayOf("ressources", "saes")) {
                    val mods = releve.optJSONObject(group) ?: continue
                    for (code in mods.keys()) {
                        val evals = mods.optJSONObject(code)?.optJSONArray("evaluations") ?: JSONArray()
                        for (i in 0 until evals.length()) {
                            val e = evals.optJSONObject(i) ?: continue
                            val note = e.opt("note").let { if (it is JSONObject) it.opt("value") else it }
                            val n = note?.toString()?.replace(',', '.')?.toDoubleOrNull() ?: continue
                            val desc = e.optString("description").ifBlank { "Évaluation" }
                            val shown = String.format(java.util.Locale.FRANCE, "%.2f", n)
                            out["$sem/$code/${e.opt("id")}"] = "${displayCode(code)} · $desc : $shown"
                        }
                    }
                }
            }
        }
        return out
    }

    /** « RT1R04 » devient « R1.04 » et « RT1SA01 » « SAÉ 1.01 », comme dans l'appli. */
    private fun displayCode(c: String): String =
        Regex("^RT(\\d)R(\\d+)$").matchEntire(c)?.let { "R${it.groupValues[1]}.${it.groupValues[2]}" }
            ?: Regex("^RT(\\d)SA(\\d+)$").matchEntire(c)?.let { "SAÉ ${it.groupValues[1]}.${it.groupValues[2]}" }
            ?: c
}
