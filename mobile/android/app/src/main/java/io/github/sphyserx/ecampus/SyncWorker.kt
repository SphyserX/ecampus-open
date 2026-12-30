package io.github.sphyserx.ecampus

import android.content.ContentValues
import android.content.Context
import android.text.Html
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
 * Synchro en arrière-plan, appli fermée (le JS ne tourne pas) : devoirs de mes cours et état de mes dépôts, écrits dans
 * la même base que l'appli, et bulletin ScoDoc si les identifiants sont gardés (Grades). Signale les nouveaux devoirs,
 * les devoirs notés (parmi ceux dont l'état est relu ici), les nouvelles notes du bulletin et l'expiration de la
 * session. Le reste (contenus des cours, agenda, annonces, rappels des nouveaux devoirs) est relu à la prochaine
 * ouverture de l'appli.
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
        val courses = SyncStore.readCourses(c)
        if (courses.isEmpty()) return
        val ids = courses.mapIndexed { k, co -> "courseids[$k]" to co.id.toString() }.toMap()
        val res = ws.call("mod_assign_get_assignments", ids)
        val (toStatus, fresh) = SyncStore.saveAssignments(c, res, courses, now)
        // État de mes dépôts à venir : un devoir rendu (sur le site par exemple) ne sonnera plus.
        val graded = toStatus.take(MAX_STATUSES).mapNotNull { id ->
            val status = ws.call("mod_assign_get_submission_status", mapOf("assignid" to id.toString()))
            SyncStore.saveSubmission(c, id, status, now)
        }
        Db.use(c) { db ->
            Db.setMeta(db, "bg_sync_finished", now.toString())
            if (Db.meta(db, "sync_error") == "invalidtoken") Db.setMeta(db, "sync_error", "")
            Db.setMeta(db, "token_alert", "0")
        }
        notifyNew(c, fresh)
        notifyGraded(c, graded)
    }

    /** Le texte ne donne pas la note : il se lirait sur l'écran verrouillé. */
    private fun notifyGraded(c: Context, graded: List<Graded>) {
        for ((id, name) in graded) Reminders.show(c, "grade:$id".hashCode(), "Devoir noté", name, "#/a/$id")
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

private data class Course(val id: Long, val groups: Set<String>)

private data class NewAssignment(val id: Long, val name: String, val due: Long)

private data class Graded(val id: Long, val name: String)

/** Retour du professeur d'un devoir, sous la forme qu'écrit le JS (feedbackOf, core/sync.mjs). */
private object Feedback {
    private val SHOWN_FILES = listOf("file" to "feedback_files", "editpdf" to "download")

    private fun text(html: String) = Html.fromHtml(html, Html.FROM_HTML_MODE_LEGACY).toString()
        .replace('\u00A0', ' ').replace("\uFFFC", "").replace(Regex("\\s+"), " ").trim()

    private fun JSONObject.find(array: String, key: String, value: String): JSONObject? {
        val list = optJSONArray(array) ?: return null
        return (0 until list.length()).map { list.getJSONObject(it) }.firstOrNull { it.optString(key) == value }
    }

    /** null quand il n'y a rien à montrer. */
    fun of(status: JSONObject): JSONObject? {
        val f = status.optJSONObject("feedback") ?: return null
        val shown = if (f.isNull("gradefordisplay")) "" else text(f.optString("gradefordisplay"))
        val grade = shown.takeIf { it.isNotEmpty() && it != "-" }
        val comment = comment(f)
        val files = files(f)
        val empty = grade == null && comment == null && files.length() == 0
        val graded = f.optJSONObject("grade")
        val date = f.optLong("gradeddate").takeIf { it > 0 } ?: graded?.optLong("timemodified")?.takeIf { it > 0 }
        return JSONObject()
            .put("grade", grade ?: JSONObject.NULL)
            .put("date", date ?: JSONObject.NULL)
            .put("attempt", graded?.optInt("attemptnumber") ?: 0)
            .put("comment", comment ?: JSONObject.NULL)
            .put("files", files)
            .takeUnless { empty }
    }

    private fun comment(f: JSONObject): String? {
        val raw = f.find("plugins", "type", "comments")?.find("editorfields", "name", "comments")?.optString("text")
        return raw?.takeIf { text(it).isNotEmpty() || it.contains("<img", ignoreCase = true) }
    }

    private fun files(f: JSONObject): JSONArray {
        val out = JSONArray()
        for ((type, area) in SHOWN_FILES) {
            val list = f.find("plugins", "type", type)?.find("fileareas", "area", area)?.optJSONArray("files")
            for (i in 0 until (list?.length() ?: 0)) out.put(fileRow(list!!.getJSONObject(i)))
        }
        return out
    }
}

/** Fichier d'eCampus sous la forme que le JS enregistre. */
private fun fileRow(f: JSONObject): JSONObject = JSONObject().put("name", f.optString("filename"))
    .put("size", f.optLong("filesize")).put("url", f.optString("fileurl")).put("time", f.optLong("timemodified"))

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

/** Écritures de la synchro en arrière-plan, dans les tables et sous les formes qu'écrit le JS (core/sync.mjs). */
private object SyncStore {
    private val ONE_DAY_S = TimeUnit.DAYS.toSeconds(1)

    fun readCourses(c: Context): List<Course> = Db.use(c) { db ->
        db.rawQuery("SELECT id, groups_json FROM courses", null).use { cur ->
            generateSequence {
                if (!cur.moveToNext()) return@generateSequence null
                val groups = JSONArray(cur.getString(1))
                Course(cur.getLong(0), (0 until groups.length()).map { groups.getString(it) }.toSet())
            }.toList()
        }
    } ?: emptyList()

    /** Devoirs enregistrés ; rend ceux dont l'état est à relire, et ceux à signaler comme nouveaux. */
    fun saveAssignments(
        c: Context,
        res: JSONObject,
        courses: List<Course>,
        now: Long,
    ): Pair<List<Long>, List<NewAssignment>> {
        val toStatus = mutableListOf<Long>()
        val fresh = mutableListOf<NewAssignment>()
        Db.use(c) { db ->
            val prefs = runCatching { JSONObject(Db.meta(db, "notif_prefs") ?: "{}") }.getOrDefault(JSONObject())
            // Pas d'alerte avant la première synchro complète de l'appli (tout serait « nouveau »).
            val alert = Db.meta(db, "notif_baseline") != null && prefs.optBoolean("news", true)
            db.transaction {
                val cs = res.getJSONArray("courses")
                for (i in 0 until cs.length()) {
                    val co = cs.getJSONObject(i)
                    val groups = courses.firstOrNull { it.id == co.getLong("id") }?.groups ?: emptySet()
                    val list = co.getJSONArray("assignments")
                    for (j in 0 until list.length()) {
                        val a = list.getJSONObject(j)
                        val id = a.getLong("id")
                        val mine = Groups.isMine(a.getString("name"), groups)
                        upsertAssignment(db, a, co.getLong("id"), mine, now)
                        val due = a.optLong("duedate", 0)
                        if (mine && (due == 0L || due > now - ONE_DAY_S)) toStatus += id
                        val firstSeen = mine && claim(db, "new:$id", now)
                        if (firstSeen && alert) fresh += NewAssignment(id, a.getString("name"), due)
                    }
                }
            }
        }
        return toStatus to fresh
    }

    /** Réserve une alerte ; vrai si elle ne l'était pas (journal partagé avec le JS : une seule alerte). */
    private fun claim(db: SQLiteDatabase, key: String, now: Long): Boolean =
        db.compileStatement("INSERT OR IGNORE INTO notif_log(key, sent_at) VALUES(?, ?)").use {
            it.bindString(1, key)
            it.bindLong(2, now)
            it.executeUpdateDelete() > 0
        }

    /** Enregistre l'état du dépôt ; rend le devoir s'il faut le signaler comme noté. */
    fun saveSubmission(c: Context, id: Long, st: JSONObject, now: Long): Graded? {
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
        return Db.use(c) { db ->
            // Colonne posée à l'ouverture de l'appli : absente après une mise à jour pas encore ouverte.
            val graded = if (hasFeedback(db)) putFeedback(db, id, st, row, now) else null
            Db.upsert(db, "submissions", "assign_id", row)
            graded
        }
    }

    private fun hasFeedback(db: SQLiteDatabase): Boolean =
        db.rawQuery("PRAGMA table_info(submissions)", null).use { cur ->
            generateSequence { if (cur.moveToNext()) cur.getString(1) else null }.any { it == "feedback_json" }
        }

    private fun putFeedback(db: SQLiteDatabase, id: Long, st: JSONObject, row: ContentValues, now: Long): Graded? {
        val feedback = Feedback.of(st)
        row.put("feedback_json", feedback?.toString() ?: "null")
        val graded = feedback?.takeUnless { it.isNull("grade") } ?: return null
        return newGrade(db, id, graded.getInt("attempt"), now)
    }

    /**
     * Même règle que core/sync.mjs : la note déjà là à la première lecture du retour est notée comme connue. À appeler
     * avant d'écrire la ligne.
     */
    private fun newGrade(db: SQLiteDatabase, id: Long, attempt: Int, now: Long): Graded? {
        val readBefore = db.rawQuery(
            "SELECT 1 FROM submissions WHERE assign_id = ? AND feedback_json IS NOT NULL",
            arrayOf(id.toString()),
        ).use { it.moveToFirst() }
        val unknown = claim(db, "grade:$id:$attempt", now)
        // Pas d'alerte avant la première synchro complète de l'appli, ni réglage coupé.
        val wanted = Db.meta(db, "notif_baseline") != null && Db.gradeAlerts(db)
        if (!unknown || !readBefore || !wanted) return null
        return db.rawQuery("SELECT name FROM assignments WHERE id = ? AND mine = 1", arrayOf(id.toString()))
            .use { if (it.moveToFirst()) Graded(id, it.getString(0)) else null }
    }

    /** Fichiers déposés, sous la forme que le JS enregistre (syncSubmission). */
    private fun submissionFiles(sub: JSONObject?): JSONArray {
        val out = JSONArray()
        val plugins = sub?.optJSONArray("plugins") ?: return out
        for (k in 0 until plugins.length()) {
            val p = plugins.getJSONObject(k)
            if (p.optString("type") != "file") continue
            val files = p.optJSONArray("fileareas")?.optJSONObject(0)?.optJSONArray("files") ?: JSONArray()
            for (m in 0 until files.length()) out.put(fileRow(files.getJSONObject(m)))
        }
        return out
    }

    /** Réglage du devoir dans configs (plugin de dépôt, nom), comme le lit le JS. */
    private fun JSONObject.config(plugin: String, name: String): String? {
        val cs = optJSONArray("configs") ?: JSONArray()
        return (0 until cs.length()).map { cs.getJSONObject(it) }
            .firstOrNull { it.optString("plugin") == plugin && it.optString("name") == name }?.optString("value")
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
            put("synced_at", now)
        }
        // first_seen : posé à la création seulement.
        Db.upsert(db, "assignments", "id", row, ContentValues().apply { put("first_seen", now) })
    }
}
