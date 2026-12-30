package io.github.sphyserx.ecampus

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Parcelable
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.concurrent.thread

/**
 * « Partager vers eCampus ». Une autre appli peut forger cette intention : seuls les fichiers joints sont lus
 * (ShareRules), rien d'autre de l'intention. Ils sont copiés ici, tant que le droit de les lire est accordé, puis
 * l'appli demande pour quel devoir. Rien n'est envoyé à eCampus.
 */
class ShareActivity : Activity() {
    private val abandoned = AtomicBoolean(false)
    private var progress: AlertDialog? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val sent = intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE
        // Recréée par Android : le partage a déjà été pris en charge, il ne l'est pas deux fois.
        if (savedInstanceState != null || !sent) return finish()
        Leftovers.sweep(applicationContext)
        val uris = streams(intent)
        val problem = when {
            TokenStore.token(this) == null -> "notoken"
            uris.isEmpty() -> "none"
            uris.size > MAX_FILES -> "toomany"
            !uris.all(::readable) -> "unreadable"
            else -> null
        }
        if (problem != null) deliver(Share(newId(), problem = problem)) else copy(uris)
    }

    @Suppress("DEPRECATION")
    private fun streams(intent: Intent): List<Uri> {
        val sent: List<Parcelable?> = if (intent.action == Intent.ACTION_SEND_MULTIPLE) {
            intent.getParcelableArrayListExtra<Parcelable>(Intent.EXTRA_STREAM).orEmpty()
        } else {
            listOf(intent.getParcelableExtra<Parcelable>(Intent.EXTRA_STREAM))
        }
        return sent.filterIsInstance<Uri>()
    }

    private fun readable(uri: Uri): Boolean {
        val owner = uri.authority?.substringAfterLast('@')?.let { packageManager.resolveContentProvider(it, 0) }
        return ShareRules.readable(uri.scheme, uri.authority, owner?.packageName, packageName)
    }

    private fun copy(uris: List<Uri>) {
        progress = AlertDialog.Builder(this)
            .setMessage(R.string.share_copying)
            .setNegativeButton(R.string.share_cancel) { _, _ -> abandon() }
            .setOnCancelListener { abandon() }
            .show()
        thread {
            val share = ShareCopy(this, abandoned).of(uris)
            runOnUiThread {
                if (abandoned.get()) {
                    share.files.forEach { File(filesDir, it.path).delete() }
                } else {
                    deliver(share)
                }
            }
        }
    }

    private fun abandon() {
        abandoned.set(true)
        finish()
    }

    private fun deliver(share: Share) {
        ShareInbox.put(applicationContext, share)
        // Sans route : une appli déjà ouverte reste sur son écran, la feuille du partage vient par-dessus.
        val flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP
        startActivity(Intent(this, MainActivity::class.java).addFlags(flags).putExtra(MainActivity.SHARED, true))
        finish()
    }

    override fun onDestroy() {
        progress?.dismiss()
        if (isFinishing.not()) abandoned.set(true)
        super.onDestroy()
    }

    private fun newId() = UUID.randomUUID().toString()

    private companion object {
        const val MAX_FILES = 50
    }
}
