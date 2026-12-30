package io.github.sphyserx.ecampus

/** Fichiers reçus d'une autre appli, qui peut forger son envoi : ce qui peut être lu, et sous quel nom. */
object ShareRules {
    private const val MAX_NAME = 255
    private const val MAX_EXTENSION = 20

    /** Caractères de contrôle et marques d'écriture de droite à gauche, qui maquillent une extension. */
    private val HIDDEN = Regex("[\\p{Cc}\\u200B\\u200E\\u200F\\u202A-\\u202E\\u2066-\\u2069\\uFEFF]")

    /**
     * Seuls les `content://` d'une autre appli sont lus : ni `file://`, ni un fournisseur de cette appli, qui donnerait
     * ses fichiers privés. `owner` : paquet du fournisseur, null s'il est invisible d'ici.
     */
    fun readable(scheme: String?, authority: String?, owner: String?, ours: String): Boolean {
        // « 10@autorité » désigne le même fournisseur, pour un autre utilisateur du téléphone.
        val name = authority.orEmpty().substringAfterLast('@')
        val mine = owner == ours || name == ours || name.startsWith("$ours.")
        return scheme == "content" && name.isNotEmpty() && !mine
    }

    /** Dernier élément du nom, sans caractère caché, 255 caractères au plus en gardant l'extension. */
    fun cleanName(raw: String?): String {
        val name = raw.orEmpty().replace(HIDDEN, "").substringAfterLast('/').substringAfterLast('\\').trim()
        return when {
            name.isEmpty() || name == "." || name == ".." -> "fichier"
            name.codePointCount(0, name.length) <= MAX_NAME -> name
            else -> shortened(name)
        }
    }

    private fun shortened(name: String): String {
        val dot = name.lastIndexOf('.')
        val ext = if (dot > 0 && name.length - dot <= MAX_EXTENSION) name.substring(dot) else ""
        return name.substring(0, name.offsetByCodePoints(0, MAX_NAME - ext.length)) + ext
    }
}
