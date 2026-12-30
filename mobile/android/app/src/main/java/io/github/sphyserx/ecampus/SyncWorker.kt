package io.github.sphyserx.ecampus

import android.content.ContentValues
import android.content.Context
import android.util.Log
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import androidx.core.content.edit
import androidx.core.database.sqlite.transaction
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

/**
 * Synchro en arrière-plan, appli fermée (le JS ne tourne pas) : devoirs de mes cours, état de mes dépôts et tests à
 * faire, écrits dans la même base que l'appli, et bulletin ScoDoc si les identifiants sont gardés (Grades). Signale les
 * nouveaux devoirs, les échéances déplacées, les nouvelles notes et l'expiration de la session, et refait les rappels
 * des devoirs et des tests (Deadlines, ReminderPlan). Le reste (contenus des cours, agenda, annonces) est relu à la
 * prochaine ouverture de l'appli.
 * Ne tourne pas pendant que l'appli est ouverte : c'est alors le JS qui synchronise.
 */
class SyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {

    override suspend fun doWork(): Result {
        val c = applicationContext
        if (MainActivity.visible) return Result.success()
        // Messages de l'auteur : sans compte, ses pannes ne gênent rien d'autre.
        try { Broadcast.sync(c) } catch (expected: SQLiteException) { Log.w("SyncWorker", "messages reportés : base occupée") }
        // Bulletin ScoDoc : indépendant du jeton eCampus, ses pannes ne retardent pas la synchro des devoirs.
        try { Grades.sync(c) } catch (expected: SQLiteException) { Log.w("SyncWorker", "bulletin reporté : base occupée") }
            catch (expected: JSONException) { Log.w("SyncWorker", "bulletin reporté : réponse inattendue") }
        val token = TokenStore.token(c)
        val site = TokenStore.site(c)
        if (token == null || site == null) return Result.success()
        // Réseau, eCampus en panne ou réponse inattendue, base occupée : WorkManager réessaiera au prochain passage.
        // Toute autre exception est un défaut du code : elle remonte à WorkManager, qui la journalise.
        return try {
            run(c, MoodleWs(site, token))
            Result.success()
        } catch (expected: TokenRefused) {
            sessionExpired(c)
            Result.success()
        } catch (expected: IOException) {
            later(expected)
        } catch (expected: SyncFailed) {
            later(expected)
        } catch (expected: JSONException) {
            later(expected)
        } catch (expected: SQLiteException) {
            later(expected)
        }
    }

    /** Synchro reportée : seule la classe de l'erreur est journalisée (un message peut citer une adresse). */
    private fun later(e: Exception): Result {
        Log.w("SyncWorker", "synchro reportée : ${e.javaClass.simpleName}")
        return Result.retry()
    }

    private fun run(c: Context, ws: MoodleWs) {
        val now = TimeUnit.MILLISECONDS.toSeconds(System.currentTimeMillis())
        // APK mis à jour, appli pas encore ouverte : la base attend sa mise à jour, faite par le JS.
        if (Db.use(c) { Deadlines.ready(it) } != true) return
        val courses = SyncStore.readCourses(c)
        if (courses.isEmpty()) return
        val ids = courses.mapIndexed { k, co -> "courseids[$k]" to co.id.toString() }.toMap()
        val res = ws.call("mod_assign_get_assignments", ids)
        val (toStatus, fresh) = SyncStore.saveAssignments(c, res, courses, now)
        // État de mes dépôts à venir : un devoir rendu (sur le site par exemple) ne sonnera plus.
        for (id in toStatus.take(MAX_STATUSES)) {
            unlessRefused("dépôt") {
                val status = ws.call("mod_assign_get_submission_status", mapOf("assignid" to id.toString()))
                SyncStore.saveSubmission(c, id, status, now)
            }
        }
        unlessRefused("tests") { readQuizzes(c, ws, now) }
        Db.use(c) { db ->
            Db.setMeta(db, "bg_sync_finished", now.toString())
            if (Db.meta(db, "sync_error") == "invalidtoken") Db.setMeta(db, "sync_error", "")
            Db.setMeta(db, "token_alert", "0")
        }
        notifyNew(c, fresh)
        for (n in SyncStore.finish(c, courses, now)) Reminders.show(c, n.id, n.title, n.body, n.route)
    }

    /** Une lecture refusée par eCampus n'arrête pas le reste : ce qui est connu est gardé, relu au prochain passage. */
    private fun unlessRefused(what: String, read: () -> Unit) {
        try { read() } catch (e: SyncFailed) { Log.w("SyncWorker", "$what : lecture refusée (${e.message})") }
    }

    /** Tests à faire (core/quizzes.mjs) : tous les cours en un appel, par pages. */
    private fun readQuizzes(c: Context, ws: MoodleWs, now: Long) {
        val found = mutableListOf<JSONObject>()
        var after = 0L
        var complete = false
        while (!complete && found.size < QUIZ_MAX) {
            val params = mapOf(
                "timesortfrom" to "$now", "timesortto" to "${now + QUIZ_AHEAD_S}",
                "limitnum" to "$QUIZ_PAGE", "aftereventid" to "$after",
            )
            val events = ws.call("core_calendar_get_action_events_by_timesort", params).getJSONArray("events").objects()
            found += events
            complete = events.size < QUIZ_PAGE
            after = found.lastOrNull()?.getLong("id") ?: 0
        }
        Db.use(c) { db -> Deadlines.saveQuizzes(db, found, complete, now) }
    }

    private fun sessionExpired(c: Context) {
        Db.use(c) { db ->
            Db.setMeta(db, "sync_error", "invalidtoken")
            if (Db.meta(db, "token_alert") != "1") {
                Db.setMeta(db, "token_alert", "1")
                val body = "Tes données restent lisibles. Ouvre l'appli pour te reconnecter."
                Reminders.show(c, 1, "Session eCampus expirée", body, "#/")
            }
        }
    }

    private fun notifyNew(c: Context, fresh: List<NewAssignment>) {
        val fmt = java.text.SimpleDateFormat("EEE d MMM, HH'h'mm", java.util.Locale.FRANCE)
        fmt.timeZone = java.util.TimeZone.getTimeZone("Europe/Paris")
        for ((id, name, due) in fresh) {
            val date = fmt.format(java.util.Date(TimeUnit.SECONDS.toMillis(due)))
            val body = if (due > 0) "$name · à rendre le $date" else name
            // Identifiant de notification : un entier, tiré du numéro du devoir.
            Reminders.show(c, (id % Int.MAX_VALUE).toInt(), "Nouveau devoir", body, "#/a/$id")
        }
    }

    companion object {
        private const val NAME = "ecampus-synchro"
        private const val PREFS = "ecampus_synchro"
        private const val DEFAULT_HOURS = 3L

        /** États relus par passage, au plus : un passage reste court même avec beaucoup de devoirs. */
        private const val MAX_STATUSES = 40

        /** Tests : aussi loin que le rappel le plus lointain, par pages de 50 (maximum de Moodle), 200 au plus. */
        private val QUIZ_AHEAD_S = TimeUnit.DAYS.toSeconds(QUIZ_AHEAD_D)
        private const val QUIZ_AHEAD_D = 60L
        private const val QUIZ_PAGE = 50
        private const val QUIZ_MAX = 200

        /**
         * Synchro toutes les `hours` heures (réseau requis, pas en batterie faible). Réglage gardé : « 0 » la coupe.
         */
        fun schedule(c: Context, hours: Long? = null) {
            val prefs = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            if (hours != null) prefs.edit { putLong("hours", hours) }
            val h = prefs.getLong("hours", DEFAULT_HOURS)
            val wm = WorkManager.getInstance(c)
            if (h <= 0) {
                wm.cancelUniqueWork(NAME)
                return
            }
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .setRequiresBatteryNotLow(true)
                .build()
            val req = PeriodicWorkRequestBuilder<SyncWorker>(h, TimeUnit.HOURS).setConstraints(constraints).build()
            val policy = if (hours != null) ExistingPeriodicWorkPolicy.UPDATE else ExistingPeriodicWorkPolicy.KEEP
            wm.enqueueUniquePeriodicWork(NAME, policy, req)
        }

        fun hours(c: Context) =
            c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("hours", DEFAULT_HOURS)
    }
}

/** eCampus refuse le jeton. */
private class TokenRefused : Exception()

/** eCampus répond en erreur (HTTP ou exception du web service) ou par autre chose que du JSON. */
private class SyncFailed(why: String) : Exception(why)

private data class Course(val id: Long, val groups: Set<String>, val end: Long) {
    /** Vieux devoir d'un cours terminé, jamais vu (`known` : devoirs connus) : il n'y a rien à suivre. */
    fun ignores(a: JSONObject, known: Set<Long>, now: Long) =
        end in 1..now && a.getLong("id") !in known && a.optLong("duedate") <= now
}

private data class NewAssignment(val id: Long, val name: String, val due: Long)

/** Appels web service vers le site lié au jeton (POST, jeton dans le corps), 20 s au plus chacun. */
private class MoodleWs(private val site: String, private val token: String) {
    /** Lève TokenRefused si eCampus refuse le jeton, SyncFailed pour toute autre erreur d'eCampus. */
    fun call(fn: String, params: Map<String, String>): JSONObject {
        val form = params + mapOf("wstoken" to token, "wsfunction" to fn, "moodlewsrestformat" to "json")
        val body = form.entries.joinToString("&") { enc(it.key) + "=" + enc(it.value) }
        val json = runCatching { JSONObject(post(body)) }.getOrElse { throw SyncFailed("réponse illisible") }
        if (json.has("exception")) {
            val code = json.optString("errorcode")
            throw if (code == "invalidtoken") TokenRefused() else SyncFailed(code)
        }
        return json
    }

    /** Forme à nom de jeu de caractères : URLEncoder.encode(String, Charset) n'existe qu'à partir d'Android 13. */
    private fun enc(s: String) = URLEncoder.encode(s, "UTF-8")

    private fun post(body: String): String {
        val conn = URL("$site/webservice/rest/server.php").openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = CONNECT_TIMEOUT_MS
            conn.readTimeout = READ_TIMEOUT_MS
            conn.instanceFollowRedirects = false
            conn.requestMethod = "POST"
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded")
            conn.outputStream.use { it.write(body.toByteArray()) }
            if (conn.responseCode != HttpURLConnection.HTTP_OK) throw SyncFailed("HTTP ${conn.responseCode}")
            return conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private companion object {
        const val CONNECT_TIMEOUT_MS = 10_000
        const val READ_TIMEOUT_MS = 20_000
    }
}

/** Groupes d'un intitulé (« Groupe B1 », « TP2 - A1 ») : même règle que core/groups.mjs. */
private object Groups {
    private val TOKEN = Regex("(?:^|[\\s(-])([A-D])\\s?(\\d)(?=$|[\\s)\\-,;:])", RegexOption.IGNORE_CASE)

    private fun tokens(s: String) = TOKEN.findAll(s).map { (it.groupValues[1] + it.groupValues[2]).uppercase() }.toSet()

    /** Un devoir est à moi s'il ne vise aucun groupe, ou si l'un des groupes cités est le mien. */
    fun isMine(name: String, mine: Set<String>): Boolean {
        val t = tokens(name)
        return t.isEmpty() || t.any { it in mine }
    }
}

/** Avertissements de Moodle : cours pas lus en entier (« course ») ou devoirs refusés (« module », cmid). */
private fun warnings(res: JSONObject, item: String): Set<Long> =
    (res.optJSONArray("warnings") ?: JSONArray()).objects().filter { it.optString("item") == item }
        .map { it.optLong("itemid") }.toSet()

/** Réglage du devoir dans configs (plugin de dépôt, nom), comme le lit le JS. */
private fun JSONObject.config(plugin: String, name: String): String? =
    (optJSONArray("configs") ?: JSONArray()).objects()
        .firstOrNull { it.optString("plugin") == plugin && it.optString("name") == name }?.optString("value")

/** Écritures de la synchro en arrière-plan, dans les tables et sous les formes qu'écrit le JS (core/sync.mjs). */
private object SyncStore {

    fun readCourses(c: Context): List<Course> = Db.use(c) { db ->
        db.rows("SELECT id, enddate, groups_json FROM courses") { cur ->
            val groups = JSONArray(cur.getString(cur.getColumnIndexOrThrow("groups_json")))
            Course(cur.getLong(0), (0 until groups.length()).map { groups.getString(it) }.toSet(), cur.getLong(1))
        }
    } ?: emptyList()

    /** Devoirs enregistrés ; rend ceux dont l'état est à relire, et ceux à signaler comme nouveaux. */
    fun saveAssignments(
        c: Context,
        res: JSONObject,
        courses: List<Course>,
        now: Long,
    ): Pair<List<Long>, List<NewAssignment>> {
        val fresh = mutableListOf<NewAssignment>()
        val seen = mutableSetOf<Long>()
        val toStatus = Db.use(c) { db ->
            // Pas d'alerte avant la première synchro complète de l'appli (tout serait « nouveau »).
            val alert = Db.meta(db, "notif_baseline") != null && newsWanted(db)
            val known = db.rows("SELECT id FROM assignments") { it.getLong(0) }.toSet()
            val warned = warnings(res, "course")
            val refused = warnings(res, "module")
            db.transaction {
                for (co in res.getJSONArray("courses").objects()) {
                    val courseId = co.getLong("id")
                    val course = courses.firstOrNull { it.id == courseId } ?: continue
                    val list = co.getJSONArray("assignments").objects()
                    for (a in list.filterNot { course.ignores(it, known, now) }) {
                        val id = a.getLong("id")
                        val mine = Groups.isMine(a.getString("name"), course.groups)
                        upsertAssignment(db, a, courseId, mine, now)
                        if (mine) seen += id
                        val firstSeen = mine && logNew(db, id, now)
                        if (firstSeen && alert) fresh += NewAssignment(id, a.getString("name"), a.optLong("duedate"))
                    }
                    val present = list.map { it.getLong("id") }.toSet()
                    if (courseId !in warned) Deadlines.hideMissing(db, courseId, present, refused, now)
                }
            }
            toRead(db, seen, now)
        }
        return (toStatus ?: emptyList()) to fresh
    }

    /** Devoirs dont l'état est à relire : les échéances à venir d'abord, les plus proches en tête, puis les retards. */
    private fun toRead(db: SQLiteDatabase, seen: Set<Long>, now: Long): List<Long> =
        Deadlines.tasks(db).filter { it.id in seen && it.toRead(now) }
            .sortedWith(compareBy({ it.due in 1 until now }, { it.due })).map { it.id }

    private fun prefs(db: SQLiteDatabase) =
        runCatching { JSONObject(Db.meta(db, "notif_prefs") ?: "{}") }.getOrDefault(JSONObject())

    /** Réglage « Nouveaux devoirs et dates changées ». */
    private fun newsWanted(db: SQLiteDatabase) = prefs(db).optBoolean("news", true)

    /** D'après la base à jour : rappels refaits, et échéances déplacées à signaler. */
    fun finish(c: Context, courses: List<Course>, now: Long): List<Notice> = Db.use(c) { db ->
        val moved = Deadlines.moved(db, now, newsWanted(db))
        val mine = courses.flatMap { it.groups }.toSet()
        val quizzes = Deadlines.quizzes(db) { Groups.isMine(it, mine) }
        val reminders = ReminderPlan.reminders(prefs(db))
        val alarms = ReminderPlan.alarms(Deadlines.tasks(db), quizzes, Deadlines.persos(db), reminders, now)
        Reminders.replan(c, alarms.map { it.json() }, now)
        moved
    } ?: emptyList()

    /** Note le devoir comme déjà vu ; vrai s'il ne l'était pas (journal partagé avec le JS : une seule alerte). */
    private fun logNew(db: SQLiteDatabase, id: Long, now: Long): Boolean =
        db.compileStatement("INSERT OR IGNORE INTO notif_log(key, sent_at) VALUES(?, ?)").use {
            it.bindString(1, "new:$id")
            it.bindLong(2, now)
            it.executeUpdateDelete() > 0
        }

    fun saveSubmission(c: Context, id: Long, st: JSONObject, now: Long) {
        // Devoir rendu en équipe : la remise du groupe (teamsubmission), comme submissionOf côté JS.
        val last = st.optJSONObject("lastattempt")
        val sub = last?.optJSONObject("teamsubmission") ?: last?.optJSONObject("submission")
        val canEdit = if (last?.optBoolean("canedit") == true) 1 else 0
        val row = ContentValues().apply {
            put("assign_id", id)
            put("status", sub?.optString("status", "new") ?: "new")
            put("can_edit", canEdit)
            if (sub != null) put("modified", sub.optLong("timemodified")) else putNull("modified")
            put("files_json", submissionFiles(sub).toString())
            put("synced_at", now)
        }
        // Prolongation propre à l'étudiant (0 : aucune), lue avec l'état du dépôt.
        val extension = last?.optLong("extensionduedate") ?: 0
        Db.use(c) { db ->
            Db.upsert(db, "submissions", "assign_id", row)
            db.execSQL("UPDATE assignments SET extension = ? WHERE id = ?", arrayOf(extension, id))
        }
    }

    /** Fichiers déposés, sous la forme que le JS enregistre (syncSubmission). */
    private fun submissionFiles(sub: JSONObject?): JSONArray {
        val out = JSONArray()
        val plugins = sub?.optJSONArray("plugins") ?: return out
        for (k in 0 until plugins.length()) {
            val p = plugins.getJSONObject(k)
            if (p.optString("type") != "file") continue
            val files = p.optJSONArray("fileareas")?.optJSONObject(0)?.optJSONArray("files") ?: JSONArray()
            for (m in 0 until files.length()) {
                val f = files.getJSONObject(m)
                out.put(
                    JSONObject().put("name", f.optString("filename")).put("size", f.optLong("filesize"))
                        .put("url", f.optString("fileurl")).put("time", f.optLong("timemodified")),
                )
            }
        }
        return out
    }

    private fun upsertAssignment(db: SQLiteDatabase, a: JSONObject, courseId: Long, mine: Boolean, now: Long) {
        fun ContentValues.putOrNull(key: String, v: Long?) = if (v == null) putNull(key) else put(key, v)
        val row = ContentValues().apply {
            put("id", a.getLong("id"))
            put("cmid", a.optLong("cmid"))
            put("course_id", courseId)
            put("name", a.getString("name"))
            put("intro_html", a.optString("intro", ""))
            putOrNull("allowfrom", a.optLong("allowsubmissionsfromdate").takeIf { it > 0 })
            putOrNull("duedate", a.optLong("duedate").takeIf { it > 0 })
            putOrNull("cutoff", a.optLong("cutoffdate").takeIf { it > 0 })
            put("direct", if (a.optInt("submissiondrafts") == 0) 1 else 0)
            put("requires_statement", a.optInt("requiresubmissionstatement"))
            putOrNull("max_files", a.config("file", "maxfilesubmissions")?.toLongOrNull())
            putOrNull("max_bytes", a.config("file", "maxsubmissionsizebytes")?.toLongOrNull())
            val types = a.config("file", "filetypeslist")?.ifEmpty { null }
            if (types == null) putNull("filetypes") else put("filetypes", types)
            put("file_enabled", if (a.config("file", "enabled") == "1") 1 else 0)
            put("text_enabled", if (a.config("onlinetext", "enabled") == "1") 1 else 0)
            put("mine", if (mine) 1 else 0)
            putNull("gone_at")
            put("synced_at", now)
        }
        // first_seen : posé à la création seulement.
        Db.upsert(db, "assignments", "id", row, ContentValues().apply { put("first_seen", now) })
    }
}
