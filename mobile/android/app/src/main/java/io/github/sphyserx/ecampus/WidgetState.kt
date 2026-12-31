package io.github.sphyserx.ecampus

import android.content.Context
import android.database.sqlite.SQLiteException
import net.zetetic.database.sqlcipher.SQLiteDatabase
import org.json.JSONArray
import java.util.concurrent.TimeUnit

/** Ce que le widget a à dire : des échéances, ou pourquoi il n'en a pas. Jamais un widget vide ou une erreur. */
data class WidgetState(
    val items: List<WidgetItem> = emptyList(),
    val lesson: Lesson? = null,
    val synced: Long = 0,
    val palette: String? = null,
    /** « light », « dark », ou null : le mode du téléphone. */
    val mode: String? = null,
    /** Titre et explication quand il n'y a rien à montrer. */
    val message: Pair<String, String>? = null,
) {
    companion object {
        private val SIGNED_OUT = "Pas connecté" to "Ouvre l'appli pour te connecter à eCampus."
        private val OUTDATED = "Mise à jour à finir" to "Ouvre l'appli une fois pour terminer la mise à jour."
        private val NEVER = "Pas encore synchronisé" to "Ouvre l'appli pour lire tes devoirs."
        private val NOTHING = "Rien à rendre" to "Aucun devoir, test ni tâche à venir."

        /** Lu dans la base ; null : base occupée, l'affichage en place est gardé. */
        fun read(c: Context, now: Long): WidgetState? = try {
            Db.use(c) { db -> of(db, TokenStore.token(c) != null, now) } ?: WidgetState(message = SIGNED_OUT)
        } catch (expected: SQLiteException) {
            null
        }

        private fun of(db: SQLiteDatabase, connected: Boolean, now: Long): WidgetState {
            val meta = if (db.columns("meta").isEmpty()) emptyMap() else db.rows("SELECT key, value FROM meta") {
                it.getString(0) to it.getString(1)
            }.toMap()
            val mode = meta["theme_mode"]?.takeIf { it == "light" || it == "dark" }
            val look = WidgetState(palette = meta["theme_palette"], mode = mode)
            return when {
                !connected -> look.copy(message = SIGNED_OUT)
                !Deadlines.ready(db) -> look.copy(message = OUTDATED)
                else -> filled(db, look, synced(meta), now)
            }
        }

        private fun synced(meta: Map<String, String?>) = listOf("sync_finished", "bg_sync_finished")
            .maxOf { meta[it]?.toLongOrNull() ?: 0 }

        private fun filled(db: SQLiteDatabase, look: WidgetState, synced: Long, now: Long): WidgetState {
            val groups = db.rows("SELECT groups_json FROM courses") { JSONArray(it.getString(0)) }
                .flatMap { list -> (0 until list.length()).map { list.getString(it) } }.toSet()
            val quizzes = Deadlines.quizzes(db) { Groups.isMine(it, groups) }
            val items = WidgetModel.pick(Deadlines.tasks(db), quizzes, Deadlines.persos(db), now)
            val state = look.copy(items = items, lesson = lesson(db, now), synced = synced)
            val none = if (synced <= 0) NEVER else NOTHING
            return if (items.isEmpty()) state.copy(message = none) else state
        }

        private fun lesson(db: SQLiteDatabase, now: Long): Lesson? = db.rows(
            "SELECT start, end, code, title, type, location FROM timetable WHERE end > $now ORDER BY start LIMIT 1",
        ) { c ->
            val text = { name: String -> c.getString(c.getColumnIndexOrThrow(name)) }
            Lesson(c.getLong(0), c.getLong(1), text("code"), text("title").orEmpty(), text("type"), text("location"))
        }.firstOrNull()

        fun nowSeconds() = TimeUnit.MILLISECONDS.toSeconds(System.currentTimeMillis())
    }
}
