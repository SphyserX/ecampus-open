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
 * Messages de l'auteur, appli fermée (SyncWorker) : lit annonces.json, range les messages pour le bandeau de l'accueil
 * et notifie une seule fois ceux marqués « notify ». Mêmes clés meta que core/messages.mjs, qui valide chaque champ
 * avant de l'afficher. Sens unique : aucune donnée n'est envoyée.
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
        // null : pas encore l'heure, ou lecture ratée ; nouvel essai au prochain passage.
        val messages = try {
            if (last > now || now - last >= every) read() else null
        } catch (expected: IOException) {
            null
        } catch (expected: JSONException) {
            null
        }
        if (messages != null) notify(c, store(c, messages, now))
    }

    /** Range les messages lus ; rend ceux à notifier. */
    private fun store(c: Context, messages: List<JSONObject>, now: Long): List<JSONObject> = Db.use(c) { db ->
        val before = Db.meta(db, "broadcast_notified")
        val done = ids(before)
        val hidden = ids(Db.meta(db, "broadcast_dismissed"))
        // Toute première lecture : les messages déjà en ligne restent en bandeau, sans notification.
        val alerting = before != null && Db.wanted(db, "msg")
        val fresh = messages.filter { m ->
            val id = m.getString("id")
            val unseen = done.add(id)
            val shown = m.optBoolean("notify") && id !in hidden && live(m)
            unseen && alerting && shown
        }
        Db.setMeta(db, "broadcast_items", JSONArray(messages).toString())
        // Marqués avant l'envoi : jamais deux notifications pour un même message.
        Db.setMeta(db, "broadcast_notified", JSONArray(done.toList().takeLast(MAX_IDS)).toString())
        Db.setMeta(db, "broadcast_checked", now.toString())
        fresh
    } ?: emptyList()

    private fun notify(c: Context, fresh: List<JSONObject>) {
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
        val day = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { timeZone = TimeZone.getTimeZone("UTC") }
        return until.isEmpty() || until >= day.format(Date())
    }

    /** Messages lisibles, liste vide si le fichier n'existe pas, null si le serveur répond autre chose. */
    private fun read(): List<JSONObject>? {
        val conn = URL(BuildConfig.BROADCAST_URL).openConnection() as HttpURLConnection
        return try {
            conn.connectTimeout = TIMEOUT_MS
            conn.readTimeout = TIMEOUT_MS
            conn.setRequestProperty("User-Agent", "ecampus-mobile")
            when (conn.responseCode) {
                HttpURLConnection.HTTP_NOT_FOUND -> emptyList()
                HttpURLConnection.HTTP_OK -> body(conn)?.let(::parse)
                else -> null
            }
        } finally {
            conn.disconnect()
        }
    }

    /** Corps de la réponse ; null au-delà de la taille acceptée. */
    private fun body(conn: HttpURLConnection): String? {
        val buf = CharArray(MAX_CHARS + 1)
        var n = 0
        conn.inputStream.bufferedReader().use { r ->
            do {
                val k = r.read(buf, n, buf.size - n)
                n += maxOf(k, 0)
            } while (k > 0 && n < buf.size)
        }
        return if (n > MAX_CHARS) null else String(buf, 0, n)
    }

    private fun parse(json: String): List<JSONObject> = JSONObject(json).getJSONArray("messages").let { list ->
        (0 until list.length()).mapNotNull { list.optJSONObject(it) }.filter {
            val title = it.optString("title")
            val short = title.length <= TITLE_MAX && it.optString("body").length <= BODY_MAX
            ID.matches(it.optString("id")) && title.isNotBlank() && short
        }
    }
}
