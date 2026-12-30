package io.github.sphyserx.ecampus

import android.content.Context
import android.database.sqlite.SQLiteException
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Restes d'une appli tuée en pleine opération : morceau « .part » d'un téléchargement de fichier de cours, copie
 * d'un fichier choisi pas encore enregistrée par le JS, copie temporaire d'un fichier gardé pendant un envoi, fichiers
 * d'un partage sans devoir choisi. Effacés
 * une fois par processus, au démarrage, avant que le JS ne tourne : aucun téléchargement ni envoi n'est alors en cours.
 */
object Leftovers {
    private val done = AtomicBoolean(false)

    fun sweep(c: Context) {
        if (!done.compareAndSet(false, true)) return
        val root = c.filesDir
        // Partage reçu puis appli tuée avant le choix du devoir.
        File(root, ShareInbox.DIR).listFiles().orEmpty().forEach { it.delete() }
        File(root, "fichiers").walkTopDown().filter { it.isFile && it.name.endsWith(".part") }.forEach { it.delete() }
        val depots = File(root, "depots")
        val kept = if (depots.isDirectory) preparedFiles(c) else null
        // Sans liste lisible (base absente ou ancienne), rien n'est effacé dans les dépôts.
        if (kept != null) {
            depots.walkTopDown().filter { it.isFile && it.relativeTo(root).path !in kept }.forEach { it.delete() }
        }
    }

    /** Chemins des fichiers de dépôts préparés (relatifs au dossier de l'appli) ; null si la base ne les donne pas. */
    private fun preparedFiles(c: Context): Set<String>? =
        try {
            Db.use(c) { db -> db.rows("SELECT path FROM pending_files") { it.getString(0) }.toSet() }
        } catch (expected: SQLiteException) {
            null
        }
}
