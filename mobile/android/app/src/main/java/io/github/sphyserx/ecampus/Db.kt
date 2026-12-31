package io.github.sphyserx.ecampus

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import net.zetetic.database.sqlcipher.SQLiteDatabase
import org.json.JSONArray
import org.json.JSONObject

/** Lignes d'une requête, chacune lue par `read`. */
fun <T> SQLiteDatabase.rows(sql: String, args: Array<String>? = null, read: (Cursor) -> T): List<T> =
    rawQuery(sql, args).use { c -> buildList { while (c.moveToNext()) add(read(c)) } }

/** Noms des colonnes d'une table ; vide si elle n'existe pas. */
fun SQLiteDatabase.columns(table: String): List<String> = rows("PRAGMA table_info($table)") { it.getString(1) }

/** Tout ou rien : ce que fait `body` est annulé s'il lève une exception. */
inline fun <T> SQLiteDatabase.transaction(body: SQLiteDatabase.() -> T): T {
    beginTransaction()
    try {
        return body().also { setTransactionSuccessful() }
    } finally {
        endTransaction()
    }
}

/** Objets d'un tableau JSON. */
fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

/**
 * Accès natif à la base de l'appli (la même que celle du JS, fichier du plugin SQLite). Utilisé quand le JS ne tourne
 * pas (alarmes de rappel, synchro en arrière-plan) et par le widget. Attente de 5 s si le JS écrit au même moment.
 *
 * Toujours avec la bibliothèque du plugin (SQLCipher, sans chiffrement), jamais avec le SQLite d'Android : deux copies
 * de SQLite dans un même processus ne voient pas leurs verrous, et l'une peut défaire l'écriture en cours de l'autre
 * (sqlite.org/howtocorrupt.html, § 2.2.1).
 */
object Db {
    private const val FILE = "ecampusSQLite.db"

    init {
        System.loadLibrary("sqlcipher")
    }

    fun <T> use(context: Context, block: (SQLiteDatabase) -> T): T? {
        val path = context.getDatabasePath(FILE)
        if (!path.isFile) return null
        val db = SQLiteDatabase.openDatabase(path.path, "", null, SQLiteDatabase.OPEN_READWRITE, null)
        return try {
            db.rawQuery("PRAGMA busy_timeout = 5000", null).close()
            block(db)
        } finally {
            db.close()
        }
    }

    fun meta(db: SQLiteDatabase, key: String): String? =
        db.rawQuery("SELECT value FROM meta WHERE key = ?", arrayOf(key)).use {
            if (it.moveToFirst()) it.getString(0) else null
        }

    fun setMeta(db: SQLiteDatabase, key: String, value: String) {
        db.execSQL("INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)", arrayOf(key, value))
    }

    /**
     * Ligne mise à jour d'après sa clé, ou créée (avec `onInsert` en plus) si elle n'existe pas. Pas d'UPSERT
     * (INSERT … ON CONFLICT DO UPDATE) : le SQLite d'Android ne le connaît qu'à partir d'Android 11.
     */
    fun upsert(
        db: SQLiteDatabase,
        table: String,
        key: String,
        row: ContentValues,
        onInsert: ContentValues = ContentValues(),
    ) {
        val updated = db.update(table, row, "$key = ?", arrayOf(row.getAsString(key)))
        if (updated == 0) db.insertOrThrow(table, null, ContentValues(row).apply { putAll(onInsert) })
    }

    /** Réserve une alerte ; vrai si elle ne l'était pas (journal notif_log, partagé avec le JS : une seule alerte). */
    fun claim(db: SQLiteDatabase, key: String, now: Long): Boolean =
        db.compileStatement("INSERT OR IGNORE INTO notif_log(key, sent_at) VALUES(?, ?)").use {
            it.bindString(1, key)
            it.bindLong(2, now)
            it.executeUpdateDelete() > 0
        }

    /** Réglages des alertes (meta notif_prefs, core/reminders.mjs). */
    fun prefs(db: SQLiteDatabase): JSONObject =
        runCatching { JSONObject(meta(db, "notif_prefs") ?: "{}") }.getOrDefault(JSONObject())

    /** Une alerte est activée tant qu'elle n'est pas coupée. */
    fun wanted(db: SQLiteDatabase, pref: String): Boolean = prefs(db).optBoolean(pref, true)

    /** Le devoir est-il rendu, d'après la dernière lecture d'eCampus (synchro de l'appli ou en arrière-plan) ? */
    fun isSubmitted(context: Context, assignId: Long): Boolean =
        use(context) { db ->
            db.rawQuery("SELECT status FROM submissions WHERE assign_id = ?", arrayOf(assignId.toString())).use {
                it.moveToFirst() && it.getString(0) == "submitted"
            }
        } ?: false
}
