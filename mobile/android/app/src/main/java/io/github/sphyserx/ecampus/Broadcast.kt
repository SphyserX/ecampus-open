package io.github.sphyserx.ecampus

import android.content.Context
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit

/**
 * Messages de l'auteur, appli fermée (SyncWorker) : lit annonces.json, range les messages pour le bandeau de l'accueil et
 * notifie une seule fois ceux marqués « notify ». Mêmes clés meta que core/messages.mjs, qui valide chaque champ avant de
 * l'afficher. Sens unique : aucune donnée n'est envoyée.
 */
object Broadcast {
    private const val EVERY_S = 6 * 3600L
    private const val MAX_CHARS = 64 * 1024
    private const val MAX_IDS = 200
    private const val TIMEOUT_MS = 10000
    private const val TITLE_MAX = 120
    private const val BODY_MAX = 1000
    private const val NOTIF_BASE = 0x6E0000
    private const val NOTIF_MASK = 0xFFFF
    private val ID = Regex("^[a-z0-9][a-z0-9-]{0,63}$")

    fun sync(c: Context) {
        val now = TimeUnit.MILLISECONDS.toSeconds(System.currentTimeMillis())
        val last = Db.use(c) { Db.meta(it, "broadcast_checked")?.toLongOrNull() ?: 0 } ?: return
        val every = if (BuildConfig.DEBUG) 0 else EVERY_S
        if (last <= now && now - last < every) return
        val messages = try {
            read() ?: return
        } catch (expected: IOException) {
            return // nouvel essai au prochain passage
        } catch (expected: JSONException) {
            return
        }
        val fresh = mutableListOf<JSONObject>()
        Db.use(c) { db ->
            val before = Db.meta(db, "broadcast_notified")
            val done = ids(before)
            val hidden = ids(Db.meta(db, "broadcast_dismissed"))
            val prefs = runCatching { JSONObject(Db.meta(db, "notif_prefs") ?: "{}") }.getOrDefault(JSONObject())
            for (m in messages) {
                val id = m.getString("id")
                // Toute première lecture : les messages déjà en ligne restent en bandeau, sans notification.
                val alert = before != null && m.optBoolean("notify") && prefs.optBoolean("msg", true)
                if (done.add(id) && alert && id !in hidden && live(m)) fresh += m
            }
            Db.setMeta(db, "broadcast_items", JSONArray(messages).toString())
            // Marqués avant l'envoi : jamais deux notifications pour un même message.
            Db.setMeta(db, "broadcast_notified", JSONArray(done.toList().takeLast(MAX_IDS)).toString())
            Db.setMeta(db, "broadcast_checked", now.toString())
        }
        for (m in fresh) {
            val id = NOTIF_BASE or (m.getString("id").hashCode() and NOTIF_MASK)
            Reminders.show(c, id, m.getString("title"), m.optString("body"), "#/")
        }
    }

    private fun ids(json: String?): LinkedHashSet<String> {
        val a = runCatching { JSONArray(json ?: "[]") }.getOrDefault(JSONArray())
        return (0 until a.length()).mapTo(LinkedHashSet()) { a.optString(it) }
    }

    /** `until` : dernier jour affiché. */
    private fun live(m: JSONObject): Boolean {
        val until = m.optString("until")
        val today = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date())
        return until.isEmpty() || until >= today
    }

    /** Messages lisibles, liste vide si le fichier n'existe pas, null si le serveur répond autre chose. */
    private fun read(): List<JSONObject>? {
        val conn = URL(BuildConfig.BROADCAST_URL).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = TIMEOUT_MS
            conn.readTimeout = TIMEOUT_MS
            conn.setRequestProperty("User-Agent", "ecampus-mobile")
            if (conn.responseCode == HttpURLConnection.HTTP_NOT_FOUND) return emptyList()
            if (conn.responseCode != HttpURLConnection.HTTP_OK) return null
            val buf = CharArray(MAX_CHARS + 1)
            var n = 0
            conn.inputStream.bufferedReader().use { r ->
                while (n < buf.size) {
                    val k = r.read(buf, n, buf.size - n)
                    if (k < 0) break
                    n += k
                }
            }
            if (n > MAX_CHARS) return null
            val list = JSONObject(String(buf, 0, n)).getJSONArray("messages")
            return (0 until list.length()).mapNotNull { list.optJSONObject(it) }.filter {
                val title = it.optString("title")
                ID.matches(it.optString("id")) && title.isNotBlank() && title.length <= TITLE_MAX && it.optString("body").length <= BODY_MAX
            }
        } finally {
            conn.disconnect()
        }
    }
}
