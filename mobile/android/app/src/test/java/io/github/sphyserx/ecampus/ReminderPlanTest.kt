package io.github.sphyserx.ecampus

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Rappels et alertes calculés appli fermée, comparés à ceux du cœur : mobile/test/natif-rappels.tsv est écrit par
 * mobile/test/natif.test.mjs. Lancer : gradlew testDebugUnitTest.
 */
class ReminderPlanTest {
    private val lines = File("../../test/natif-rappels.tsv").readLines().filter { it.isNotEmpty() }.map { it.split("\t") }
    private fun rows(kind: String) = lines.filter { it[0] == kind }.map { it.drop(1) }
    private val now = rows("now").single()[0].toLong()
    private val tasks = rows("devoir").map {
        Task(
            it[0].toLong(), it[1], it[2], it[3].toLong(), it[4].toLongOrNull(), it[5] == "1", it[6] == "1",
            it[7].toLong(), it[8] == "1", it[9] == "1", it[10] == "1", it[11] == "1",
        )
    }
    private val quizzes = rows("test").map { Quiz(it[0].toLong(), it[1], it[2], it[3].toLong()) }
    private val persos = rows("perso").map { Perso(it[0].toLong(), it[1], it[2], it[3].toLong(), it[4] == "1") }

    @Test
    fun `mêmes rappels que le cœur`() {
        val alarms = ReminderPlan.alarms(tasks, quizzes, persos, rows("seuils").single()[0], now).map {
            val pending = if (it.pending) "1" else "0"
            listOf(ReminderPlan.notifId(it.key), it.at, it.title, it.body, it.route, it.ref, it.id, it.due, pending).joinToString("\t")
        }
        assertEquals(rows("rappel").map { it.joinToString("\t") }.sorted(), alarms.sorted())
    }

    @Test
    fun `mêmes alertes d'échéance déplacée que le cœur`() {
        val notices = tasks.filter { it.read && !it.gone && it.known != null && it.known != it.due && it.open && it.listed(now) }
            .mapNotNull { ReminderPlan.moved(it, it.known!!) }.map { listOf(it.id, it.title, it.body, it.route).joinToString("\t") }
        assertEquals(rows("alerte").map { it.joinToString("\t") }.sorted(), notices.sorted())
    }

    @Test
    fun `délai restant, comme lead du cœur`() {
        val at = 1_800_000_000L
        assertEquals("dans 3 heures", ReminderPlan.lead("h3", at, at - 10_800 + 240))
        assertEquals("dans 2 heures", ReminderPlan.lead("h3", at, at - 7_200))
        assertEquals("dans 1 h 30", ReminderPlan.lead("h3", at, at - 5_400))
        assertEquals("dans 1 heure", ReminderPlan.lead("h1", at, at - 3_600))
        assertEquals("dans 20 minutes", ReminderPlan.lead("h3", at, at - 1_200))
        assertEquals("aujourd'hui", ReminderPlan.lead("j1", at, at - 3_600))
        assertEquals("demain", ReminderPlan.lead("j1", at, at - 86_400))
    }

    @Test
    fun `un rappel ne sonne que pour un élément encore à faire et à la même date`() {
        val t = tasks.first { it.id == 1L }
        assertFalse(ReminderPlan.isStale(t, t.due, false, now))
        assertFalse(ReminderPlan.isStale(t, 0, false, now))
        assertTrue("échéance déplacée", ReminderPlan.isStale(t, t.due - 60, false, now))
        assertTrue("rendu", ReminderPlan.isStale(t.copy(submitted = true), t.due, false, now))
        assertTrue("fait", ReminderPlan.isStale(t.copy(done = true), t.due, false, now))
        assertTrue("retiré", ReminderPlan.isStale(t.copy(gone = true), t.due, false, now))
        assertTrue("inconnu", ReminderPlan.isStale(null, t.due, false, now))
        assertFalse("retiré, dépôt préparé", ReminderPlan.isStale(t.copy(gone = true, pending = true), t.due, true, now))
        assertTrue("dépôt envoyé ou abandonné", ReminderPlan.isStale(t, t.due, true, now))
    }

    @Test
    fun `noté sans dépôt, plus rien à rappeler, même avec un dépôt préparé`() {
        val graded = tasks.first { it.id == 17L }
        assertFalse(graded.open)
        assertTrue(ReminderPlan.isStale(graded, graded.due, false, now))
        assertTrue(ReminderPlan.isStale(graded, graded.due, true, now))
        assertTrue(ReminderPlan.alarms(listOf(graded), emptyList(), emptyList(), "1d", now).isEmpty())
    }

    @Test
    fun `une tâche faite ou déplacée ne sonne plus`() {
        val p = persos.first { it.id == 1L }
        assertFalse(p.isStale(p.due))
        assertTrue("déplacée", p.isStale(p.due - 60))
        assertTrue("faite", p.copy(done = true).isStale(p.due))
    }

    @Test
    fun `seuils invalides ignorés`() {
        assertEquals(listOf("j3" to 259_200L, "h5" to 18_000L), ReminderPlan.thresholds("3d, x, 0h, 5H"))
        assertEquals(emptyList<Pair<String, Long>>(), ReminderPlan.thresholds(""))
    }
}
