package io.github.sphyserx.ecampus

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

/** Contenu du widget : mêmes règles que « À rendre » (ui/format.js, core/assignments.mjs). Données inventées. */
class WidgetModelTest {
    private fun at(day: Int, hour: Int, minute: Int = 0, month: Int = 12, year: Int = 2026) =
        LocalDateTime.of(year, month, day, hour, minute).atZone(ZoneId.of("Europe/Paris")).toEpochSecond()

    private val now = at(30, 14, 5)
    private val tomorrow = at(31, 23, 59)
    private val january = at(4, 18, 0, 1, 2027)

    private fun task(id: Long, due: Long, change: Task.() -> Task = { this }) =
        Task(id, "Devoir $id", "R1.04", due, due, true, false, 0, false, false, false, false).change()

    private fun pick(tasks: List<Task> = emptyList(), quizzes: List<Quiz> = emptyList(), persos: List<Perso> = emptyList()) =
        WidgetModel.pick(tasks, quizzes, persos, now)

    @Test
    fun aVenirDansLOrdreDesEcheances() {
        val items = pick(
            listOf(task(1, january)),
            listOf(Quiz(7, "QCM", "R1.01", tomorrow)),
            listOf(Perso(3, "Relire", "", at(2, 9, 0, 1, 2027), false)),
        )
        assertEquals(listOf("QCM", "Relire", "Devoir 1"), items.map { it.title })
        assertEquals(listOf("#/", "#/p/3", "#/a/1"), items.map { it.route })
    }

    @Test
    fun niRendusNiFaitsNiNotesNiRetiresNiAnciensNiSansDate() {
        val items = pick(
            listOf(
                task(1, tomorrow) { copy(submitted = true) },
                task(2, tomorrow) { copy(done = true) },
                task(3, tomorrow) { copy(gradedOnly = true) },
                task(4, tomorrow) { copy(gone = true) },
                task(5, at(1, 8, 0, 11)),
                task(6, 0),
                task(7, at(29, 8), ) { copy(courseEnd = at(29, 12)) },
            ),
            listOf(Quiz(8, "Fermé", "", at(29, 8))),
            listOf(Perso(9, "Faite", "", tomorrow, true), Perso(10, "Sans date", "", 0, false)),
        )
        assertEquals(emptyList<String>(), items.map { it.title })
    }

    @Test
    fun unRetardSeulementSansRienAVenirLePlusRecentDAbord() {
        val late = listOf(task(1, at(20, 8)), task(2, at(28, 8)))
        assertEquals(listOf(2L, 1L), pick(late).map { it.id })
        assertEquals(listOf(3L), pick(late + task(3, tomorrow)).map { it.id })
    }

    @Test
    fun unDepotPrepareResteMemeRetireOuAncien() {
        assertEquals(1, pick(listOf(task(1, at(1, 8, 0, 11)) { copy(pending = true, gone = true) })).size)
    }

    @Test
    fun delaiEnGrosHeuresPuisJoursDeCalendrier() {
        assertEquals("40 min", WidgetModel.countdown(now + 40 * 60, now).toString())
        assertEquals("5 h", WidgetModel.countdown(now + 5 * 3600, now).toString())
        // Croquis : « demain, 23h59 » vaut « 1 j », à 34 heures de là.
        assertEquals("1 j", WidgetModel.countdown(tomorrow, now).toString())
        assertEquals("19 h", WidgetModel.countdown(at(31, 9), now).toString())
        assertEquals("5 j", WidgetModel.countdown(january, now).toString())
        assertEquals("En retard", WidgetModel.countdown(now - 1, now).toString())
    }

    @Test
    fun jourEtHeureEnFrancais() {
        assertEquals("Demain, 23h59", WidgetText.dateText(tomorrow, now))
        assertEquals("Aujourd'hui, 18h00", WidgetText.dateText(at(30, 18), now))
        assertEquals("Lun. 4 janv., 18h00", WidgetText.dateText(january, now))
    }

    @Test
    fun uneLigneSeLitEnUnePhrase() {
        val item = pick(listOf(task(1, tomorrow))).single()
        assertEquals("Devoir 1, R1.04, à rendre demain à 23h59, dans 1 jour", WidgetText.spoken(item, now))
        val late = WidgetItem(WidgetKind.PERSO, 2, "Relire", "", at(29, 8))
        assertEquals("Relire, en retard depuis hier à 8h00", WidgetText.spoken(late, now))
    }

    @Test
    fun heureDeLaDerniereSynchro() {
        assertEquals("à jour à 14h00", WidgetText.freshness(at(30, 14), now))
        assertEquals("à jour hier à 23h00", WidgetText.freshness(at(29, 23), now))
        assertEquals("à jour le 3 déc.", WidgetText.freshness(at(3, 8), now))
        assertEquals("", WidgetText.freshness(0, now))
    }

    @Test
    fun prochainRafraichissement() {
        val midnight = at(31, 0)
        // Rien à l'écran : à minuit, les « demain » deviennent « aujourd'hui ».
        assertEquals(midnight, WidgetModel.nextRefresh(emptyList(), emptyList(), now))
        // Une échéance qui passe avant.
        assertEquals(now + 600, WidgetModel.nextRefresh(listOf(now + 600), emptyList(), now).coerceAtLeast(now + 600))
        // À l'heure pile, l'échéance n'est pas encore en retard : une seconde plus tard, elle l'est.
        assertEquals(now + 121, WidgetModel.nextRefresh(listOf(now + 120), emptyList(), now))
        assertEquals(now + 1, WidgetModel.nextRefresh(listOf(now), emptyList(), now))
        // La fin du cours affiché.
        assertEquals(now + 900, WidgetModel.nextRefresh(emptyList(), listOf(now + 900), now))
        // Un délai en heures change : « 5 h » devient « 4 h » à 4 h 30 de l'échéance.
        assertEquals(now + 1801, WidgetModel.nextRefresh(listOf(now + 5 * 3600), emptyList(), now))
        // Au-delà d'un jour, le délai passe en heures 24 heures avant.
        assertEquals(now + 1001, WidgetModel.nextRefresh(listOf(now + 86_400 + 1000), emptyList(), now))
        // Jamais plus souvent que toutes les 5 minutes pour un délai en minutes.
        assertTrue(WidgetModel.nextRefresh(listOf(now + 1800), emptyList(), now) >= now + 300)
    }

    @Test
    fun tailleDApresLesDimensions() {
        assertEquals(WidgetShape.SMALL, WidgetModel.shape(160, 160, 1f))
        assertEquals(WidgetShape.WIDE, WidgetModel.shape(320, 150, 1f))
        assertEquals(WidgetShape.TALL, WidgetModel.shape(320, 260, 1f))
        assertEquals(WidgetShape.WIDE, WidgetModel.shape(320, 220, 1.3f))
        assertEquals(WidgetShape.STRIP, WidgetModel.shape(320, 90, 1f))
    }

    @Test
    fun coursSurUneLigne() {
        assertEquals("R1.02 · TD · Salle 204", Lesson(0, 0, "R1.02", "Réseaux", "TD", "Salle 204").label)
        assertEquals("Anglais", Lesson(0, 0, null, "Anglais", null, "").label)
    }
}
