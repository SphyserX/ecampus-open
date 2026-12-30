package io.github.sphyserx.ecampus

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import org.json.JSONArray
import org.json.JSONObject

/** Lignes d'une requête, chacune lue par `read`. */
fun <T> SQLiteDatabase.rows(sql: String, read: (Cursor) -> T): List<T> = rawQuery(sql, null).use { c ->
    buildList { while (c.moveToNext()) add(read(c)) }
}

/** Objets d'un tableau JSON. */
fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }

/**
 * Accès natif à la base de l'appli (la même que celle du JS, fichier du plugin SQLite). Utilisé quand le JS ne tourne
 * pas : alarmes de rappel, synchro en arrière-plan. Attente de 5 s si le JS écrit au même moment.
 */
object Db {
    private const val FILE = "ecampusSQLite.db"

    fun <T> use(context: Context, block: (SQLiteDatabase) -> T): T? {
        val path = context.getDatabasePath(FILE)
        if (!path.isFile) return null
        val db = SQLiteDatabase.openDatabase(path.path, null, SQLiteDatabase.OPEN_READWRITE)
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

    /** Le devoir est-il rendu, d'après la dernière lecture d'eCampus (synchro de l'appli ou en arrière-plan) ? */
    fun isSubmitted(context: Context, assignId: Long): Boolean =
        use(context) { db ->
            db.rawQuery("SELECT status FROM submissions WHERE assign_id = ?", arrayOf(assignId.toString())).use {
                it.moveToFirst() && it.getString(0) == "submitted"
            }
        } ?: false
}
