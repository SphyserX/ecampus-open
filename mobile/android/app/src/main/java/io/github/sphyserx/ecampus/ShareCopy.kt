package io.github.sphyserx.ecampus

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/** Copie des fichiers partagés dans le dossier de l'appli ; `abandoned` l'arrête en route. */
class ShareCopy(private val c: Context, private val abandoned: AtomicBoolean) {
    private val dir = File(c.filesDir, ShareInbox.DIR)

    /** Tout ou rien, comme « Ajouter des fichiers » : un fichier illisible ou disparu annule les autres copies. */
    fun of(uris: List<Uri>): Share {
        val id = UUID.randomUUID().toString()
        val files = mutableListOf<SharedFile>()
        val made = mutableListOf<File>()
        var total = 0L
        dir.mkdirs()
        val problem = uris.firstNotNullOfOrNull { uri ->
            val to = File(dir, UUID.randomUUID().toString()).also { made += it }
            val size = runCatching { read(uri, to, MAX_BYTES - total) }.getOrNull()
            if (size != null && size >= 0) {
                total += size
                files += SharedFile("${ShareInbox.DIR}/${to.name}", name(uri), size)
            }
            when {
                size == null -> "unreadable"
                size < 0 -> "toobig"
                else -> null
            }
        }
        if (problem == null && !abandoned.get()) return Share(id, files)
        made.forEach { it.delete() }
        return Share(id, problem = problem)
    }

    /** Taille copiée ; -1 : plus de `limit` octets, ou plus assez de place ; null ou exception : illisible. */
    private fun read(uri: Uri, to: File, limit: Long): Long? = c.contentResolver.openInputStream(uri)?.use { input ->
        to.outputStream().use { out ->
            val buffer = ByteArray(BUFFER)
            var size = 0L
            var n = input.read(buffer)
            fun room() = size <= limit && to.usableSpace > KEEP_FREE
            while (n >= 0 && !abandoned.get() && room()) {
                out.write(buffer, 0, n)
                size += n
                n = input.read(buffer)
            }
            out.fd.sync()
            if (n >= 0) -1 else size
        }
    }

    private fun name(uri: Uri): String {
        val shown = runCatching {
            c.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0) else null
            }
        }.getOrNull()
        return ShareRules.cleanName(shown)
    }

    private companion object {
        const val MAX_BYTES = 1L shl 30
        const val KEEP_FREE = 100L shl 20
        const val BUFFER = 1 shl 16
    }
}
