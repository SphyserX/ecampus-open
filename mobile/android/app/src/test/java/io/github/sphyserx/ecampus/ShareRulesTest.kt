package io.github.sphyserx.ecampus

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Fichiers reçus d'une autre appli : ce qui peut être lu, et sous quel nom. */
class ShareRulesTest {
    private val ours = "io.github.sphyserx.ecampus"

    private fun readable(scheme: String?, authority: String?, owner: String?) =
        ShareRules.readable(scheme, authority, owner, ours)

    @Test
    fun seulsLesContentDUneAutreAppli() {
        assertTrue(readable("content", "media", "com.android.providers.media"))
        // Fournisseur invisible d'ici : l'ouverture dira s'il est lisible.
        assertTrue(readable("content", "com.exemple.files", null))
        assertFalse(readable("file", null, null))
        assertFalse(readable("http", "exemple.test", null))
        assertFalse(readable(null, "media", "com.android.providers.media"))
        assertFalse(readable("content", null, null))
        assertFalse(readable("content", "", null))
    }

    @Test
    fun jamaisUnFournisseurDeLAppli() {
        assertFalse(readable("content", "$ours.fileprovider", ours))
        assertFalse(readable("content", "$ours.fileprovider", null))
        assertFalse(readable("content", "0@$ours.fileprovider", null))
        assertFalse(readable("content", "10@autre.nom", ours))
        assertFalse(readable("content", "$ours.androidx-startup", null))
    }

    @Test
    fun nomNettoye() {
        assertEquals("rapport.pdf", ShareRules.cleanName("rapport.pdf"))
        assertEquals("passwd", ShareRules.cleanName("../../etc/passwd"))
        assertEquals("passwd", ShareRules.cleanName("..\\..\\passwd"))
        assertEquals("factfdp.exe", ShareRules.cleanName("fact‮fdp.exe\u0000\n"))
        assertEquals("fichier", ShareRules.cleanName(".."))
        assertEquals("fichier", ShareRules.cleanName("   "))
        assertEquals("fichier", ShareRules.cleanName(null))
        val long = ShareRules.cleanName("a".repeat(400) + ".pdf")
        assertEquals(255, long.length)
        assertTrue(long.endsWith(".pdf"))
    }
}
