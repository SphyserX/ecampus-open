package io.github.sphyserx.ecampus

import android.content.Context
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit

/** Un fichier reçu, copié dans l'appli (chemin relatif à son dossier). */
data class SharedFile(val path: String, val name: String, val size: Long)

/** Un partage en attente de son devoir ; `problem` : pourquoi rien n'a été copié. */
data class Share(val id: String, val files: List<SharedFile> = emptyList(), val problem: String? = null)

/**
 * Partage reçu, gardé jusqu'au choix du devoir. En mémoire : une appli tuée le perd, et ses copies (dossier partage/)
 * sont effacées au démarrage suivant (Leftovers) ou par la synchro en arrière-plan.
 */
object ShareInbox {
    const val DIR = "partage"
    private val ORPHAN_MS = TimeUnit.HOURS.toMillis(1)

    private var current: Share? = null

    @Synchronized
    fun get(): Share? = current

    /** Un nouveau partage remplace le précédent, dont les copies sont effacées. */
    @Synchronized
    fun put(c: Context, share: Share) {
        current?.let { delete(c, it.files) }
        current = share
    }

    /**
     * Range les copies dans les dépôts du devoir choisi et rend leurs chemins. Une seule fois : un second appel pour le
     * même partage rend null.
     */
    @Synchronized
    fun claim(c: Context, id: String, assign: Long): List<SharedFile>? {
        val dir = File(c.filesDir, "depots/$assign")
        val share = current?.takeIf { it.id == id && it.problem == null && assign > 0 }
        if (share == null || !dir.isDirectory && !dir.mkdirs()) return null
        val moved = share.files.map { file ->
            val to = "depots/$assign/${UUID.randomUUID()}"
            file.copy(path = to).takeIf { File(c.filesDir, file.path).renameTo(File(c.filesDir, to)) }
        }
        delete(c, share.files)
        current = null
        val all = moved.filterNotNull()
        if (all.size != moved.size) delete(c, all)
        return all.takeIf { it.size == moved.size }
    }

    /** Abandon : aucune copie ne reste. `id` null : quel que soit le partage en attente. */
    @Synchronized
    fun drop(c: Context, id: String? = null) {
        val share = current?.takeIf { id == null || it.id == id } ?: return
        delete(c, share.files)
        current = null
    }

    /** Copies laissées par un processus arrêté ; celles d'il y a moins d'une heure sont peut-être en cours. */
    @Synchronized
    fun sweepOrphans(c: Context) {
        val kept = current?.files.orEmpty().map { File(c.filesDir, it.path) }.toSet()
        val old = System.currentTimeMillis() - ORPHAN_MS
        File(c.filesDir, DIR).listFiles().orEmpty().filter { it !in kept && it.lastModified() < old }
            .forEach { it.delete() }
    }

    private fun delete(c: Context, files: List<SharedFile>) = files.forEach { File(c.filesDir, it.path).delete() }
}
