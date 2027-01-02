package io.github.sphyserx.ecampus

import android.content.ContentValues
import android.database.Cursor
import androidx.core.text.HtmlCompat
import net.zetetic.database.sqlcipher.SQLiteDatabase
import org.json.JSONObject
import java.util.concurrent.TimeUnit

/**
 * Noté sans dépôt : le retour gardé porte une note (« null » : lu, sans retour), et aucune tentative plus récente
 * n'est ouverte (gradedOnly, core/assignments.mjs).
 */
private fun gradedWithout(status: String?, feedback: String?): Boolean {
    val f = feedback?.takeIf { it != "null" }?.let(::JSONObject)
    val over = f != null && !f.isNull("grade") && !f.optBoolean("retry")
    return over && status != "submitted" && status != "reopened"
}

/**
 * Devoirs, tests et tâches personnelles tels que la base les connaît, lus et écrits appli fermée avec les règles
 * de core/assignments.mjs, core/quizzes.mjs, core/personal.mjs et core/sync.mjs. Utilisé par la synchro en
 * arrière-plan (SyncWorker) et par chaque rappel au moment de sonner (Reminders).
 */
object Deadlines {
    private const val KEEP_DAYS = 30L

    /** Paramètres de CLAIM_SQL. */
    private const val ARG_DUE = 1
    private const val ARG_ID = 2
    private const val ARG_KNOWN = 3

    private const val TASKS_SQL = """
        SELECT a.id, a.name, CASE WHEN a.extension > a.duedate THEN a.extension ELSE a.duedate END AS due,
            a.extension IS NOT NULL AS was_read, a.due_known, a.gone_at IS NOT NULL AS gone, c.enddate, c.fullname,
            al.alias, s.status, m.done_at IS NOT NULL AS done,
            p.assign_id IS NOT NULL AS pending, s.feedback_json
        FROM assignments a LEFT JOIN courses c ON c.id = a.course_id
            LEFT JOIN course_alias al ON al.course_id = a.course_id LEFT JOIN submissions s ON s.assign_id = a.id
            LEFT JOIN pending_deposits p ON p.assign_id = a.id
                AND (p.keep_json <> '[]' OR EXISTS (SELECT 1 FROM pending_files f WHERE f.assign_id = a.id))
            LEFT JOIN done_marks m ON m.kind = 'assign' AND m.ref = a.id
        WHERE a.mine = 1"""

    private const val QUIZZES_SQL = """
        SELECT q.cmid, q.name, q.closes, c.fullname, al.alias
        FROM quizzes q LEFT JOIN courses c ON c.id = q.course_id
            LEFT JOIN course_alias al ON al.course_id = q.course_id
        WHERE q.todo = 1 AND NOT EXISTS (SELECT 1 FROM done_marks m WHERE m.kind = 'quiz' AND m.ref = q.cmid)"""

    private const val PERSO_SQL = """
        SELECT p.id, p.title, p.due, c.fullname, al.alias, m.done_at IS NOT NULL AS done
        FROM personal_tasks p LEFT JOIN courses c ON c.id = p.course_id
            LEFT JOIN course_alias al ON al.course_id = p.course_id
            LEFT JOIN done_marks m ON m.kind = 'perso' AND m.ref = p.id
        ORDER BY p.due, p.id"""

    private const val CLAIM_SQL = "UPDATE assignments SET due_known = ? WHERE id = ? AND due_known IS ?"

    private const val DROP_QUIZZES_SQL = """
        DELETE FROM quizzes WHERE todo = 0
            AND (closes < ? OR cmid NOT IN (SELECT ref FROM done_marks WHERE kind = 'quiz'))"""

    /** Faux juste après une mise à jour de l'APK, tant que l'appli n'a pas été ouverte : le JS migre la base. */
    fun ready(db: SQLiteDatabase): Boolean =
        db.columns("assignments").contains("due_known") && db.columns("submissions").contains("feedback_json")


    fun tasks(db: SQLiteDatabase): List<Task> = db.rows(TASKS_SQL) { c ->
        fun flag(name: String) = c.getInt(c.getColumnIndexOrThrow(name)) == 1
        fun long(name: String) = c.getColumnIndexOrThrow(name).let { if (c.isNull(it)) null else c.getLong(it) }
        val status = c.getString(c.getColumnIndexOrThrow("status"))
        val feedback = c.getString(c.getColumnIndexOrThrow("feedback_json"))
        Task(
            id = c.getLong(0), name = c.getString(1), course = course(c), due = long("due") ?: 0,
            known = long("due_known"), read = flag("was_read"), gone = flag("gone"), courseEnd = long("enddate") ?: 0,
            submitted = status == "submitted", done = flag("done"), pending = flag("pending"),
            gradedOnly = gradedWithout(status, feedback),
        )
    }

    /** Tests à faire ; `isMine` écarte ceux des autres groupes. */
    fun quizzes(db: SQLiteDatabase, isMine: (String) -> Boolean = { true }): List<Quiz> =
        db.rows(QUIZZES_SQL) { Quiz(it.getLong(0), it.getString(1), course(it), it.getLong(2)) }
            .filter { isMine(it.name) }

    /** Tâches personnelles, faites comprises. Table absente tant que l'appli mise à jour n'a pas été ouverte. */
    fun persos(db: SQLiteDatabase): List<Perso> {
        if (db.columns("personal_tasks").isEmpty()) return emptyList()
        return db.rows(PERSO_SQL) { c ->
            val due = if (c.isNull(2)) 0 else c.getLong(2)
            Perso(c.getLong(0), c.getString(1), course(c), due, c.getInt(c.getColumnIndexOrThrow("done")) == 1)
        }
    }

    /** Nom choisi par l'utilisateur, sinon « 2026_Réseaux_(RT1R03) » devient « Réseaux » (core/names.mjs). */
    private fun course(c: Cursor): String {
        val full = c.getString(c.getColumnIndexOrThrow("fullname")) ?: ""
        return c.getString(c.getColumnIndexOrThrow("alias"))
            ?: full.replace(Regex("^\\d{4}_"), "").replace(Regex("_\\(.*\\)$"), "").trim()
    }

    /** Le rappel `item` ne vaut plus rien : élément qui n'est plus à faire, ou échéance déplacée depuis. */
    fun isStale(db: SQLiteDatabase, item: JSONObject, now: Long): Boolean {
        val assign = item.optLong("assignId")
        val quiz = item.optLong("quizId")
        val perso = item.optLong("persoId")
        val due = item.optLong("due")
        val pending = item.optBoolean("pending")
        return when {
            assign > 0 -> ReminderPlan.isStale(tasks(db).firstOrNull { it.id == assign }, due, pending, now)
            quiz > 0 -> quizzes(db).none { it.cmid == quiz && it.closes == due }
            perso > 0 -> persos(db).firstOrNull { it.id == perso }?.isStale(due) != false
            else -> false
        }
    }

    /** Échéances déplacées, réservées avant d'être rendues : même journal (due_known) que le JS. */
    fun moved(db: SQLiteDatabase, now: Long, alert: Boolean): List<Notice> =
        tasks(db).filter { it.read && !it.gone && it.known != it.due && reserveDue(db, it) }
            .filter { alert && it.open && it.listed(now) }
            .mapNotNull { t -> t.known?.let { ReminderPlan.moved(t, it) } }

    private fun reserveDue(db: SQLiteDatabase, t: Task): Boolean = db.compileStatement(CLAIM_SQL).use {
        it.bindLong(ARG_DUE, t.due)
        it.bindLong(ARG_ID, t.id)
        if (t.known == null) it.bindNull(ARG_KNOWN) else it.bindLong(ARG_KNOWN, t.known)
        it.executeUpdateDelete() > 0
    }

    /**
     * Devoirs d'un cours, lu sans avertissement, qu'eCampus ne donne plus (`present`) : masqués, jamais effacés. Un
     * devoir refusé (`refused` : cmid) est caché ou d'accès restreint : seul le JS, qui lit la page du cours, le sait.
     */
    fun hideMissing(db: SQLiteDatabase, courseId: Long, present: Set<Long>, refused: Set<Long>, now: Long) {
        db.rows("SELECT id, cmid FROM assignments WHERE course_id = $courseId AND gone_at IS NULL") {
            it.getLong(0) to it.getLong(1)
        }.filter { (id, cmid) -> id !in present && cmid !in refused }.forEach { (id, _) ->
            db.execSQL("UPDATE assignments SET gone_at = ? WHERE id = ?", arrayOf(now, id))
        }
    }

    /** Tests à faire d'après eCampus. `complete` : tout a été lu, un test absent est terminé ou retiré. */
    fun saveQuizzes(db: SQLiteDatabase, events: List<JSONObject>, complete: Boolean, now: Long) {
        db.transaction {
            if (complete) db.execSQL("UPDATE quizzes SET todo = 0")
            for (e in events) {
                if (e.optString("modulename") != "quiz" || e.optString("eventtype") != "close") continue
                val inUrl = Regex("[?&]id=(\\d+)").find(e.optString("url"))
                val name = e.optString("activityname").ifEmpty { e.optString("name") }
                val row = ContentValues().apply {
                    put("cmid", inUrl?.groupValues?.last()?.toLong() ?: e.getLong("instance"))
                    put("course_id", e.optJSONObject("course")?.optLong("id"))
                    put("name", HtmlCompat.fromHtml(name, HtmlCompat.FROM_HTML_MODE_COMPACT).toString().trim())
                    put("closes", e.getLong("timestart"))
                    put("url", e.optString("url"))
                    put("todo", 1)
                    put("synced_at", now)
                }
                Db.upsert(db, "quizzes", "cmid", row)
            }
            db.execSQL(DROP_QUIZZES_SQL, arrayOf(now - TimeUnit.DAYS.toSeconds(KEEP_DAYS)))
        }
    }
}
