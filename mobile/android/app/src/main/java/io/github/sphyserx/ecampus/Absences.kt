package io.github.sphyserx.ecampus

import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.roundToInt

/**
 * Absences et retards joints au relevé : mêmes règles que core/absences.mjs, vérifiées sur les mêmes cas
 * (test/absences-cas.json, AbsencesTest). Jamais le nom de l'enseignant ni les justificatifs.
 */
object Absences {
    private val DAY = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val KEPT = setOf("absent", "retard")
    private val UNITS = mapOf("Heure(s)" to "heure", "Journée(s)" to "journee", "1/2 Jour." to "demi")
    private const val LAST_HOUR = 24.0
    private const val CENTS = 100.0

    internal fun yes(v: Any?) = v == true || v == "true" || v == "1" || (v is Number && v.toDouble() == 1.0)

    internal fun text(o: JSONObject?, key: String) = if (o == null || o.isNull(key)) "" else o.optString(key)

    private fun hour(v: Any?): Double? = v?.toString()?.toDoubleOrNull()?.takeIf { it in 0.0..LAST_HOUR }

    /** Matière : numéro du module dans le relevé, texte (absences tenues par la passerelle) ou rien. */
    private fun module(m: Any?): Any {
        if (m is Number) return m.toLong()
        val s = (m as? String)?.trim().orEmpty()
        val named = s.takeIf { it.isNotEmpty() && it != "Non défini" }
        return named?.let { it.toLongOrNull() ?: it } ?: JSONObject.NULL
    }

    private fun entry(date: String, a: JSONObject): JSONObject? {
        val said = text(a, "statut").lowercase(Locale.ROOT)
        val statut = if (said == "justifie") "absent" else said
        val justified = said == "justifie" || yes(a.opt("justifie"))
        val start = hour(a.opt("debut"))
        val end = hour(a.opt("fin"))
        val last = text(a, "dateFin")
        return if (statut !in KEPT || start == null || end == null) {
            null
        } else {
            JSONObject().put("date", date)
                .put("dateFin", if (DAY.matches(last) && last != date) last else JSONObject.NULL)
                .put("debut", start).put("fin", end).put("statut", statut).put("justifie", justified)
                .put("matiere", module(a.opt("matiereComplet")))
        }
    }

    private fun entries(days: JSONObject): List<JSONObject> = days.keys().asSequence().filter(DAY::matches)
        .flatMap { date ->
            val day = days.optJSONArray(date) ?: JSONArray()
            (0 until day.length()).mapNotNull { i -> day.optJSONObject(i)?.let { entry(date, it) } }
        }
        .sortedWith(compareByDescending<JSONObject> { it.getString("date") }.thenByDescending { it.getDouble("debut") })
        .toList()

    fun toJustify(a: JSONObject) = a.optString("statut") == "absent" && !a.optBoolean("justifie")

    private fun hours(list: List<JSONObject>): Double =
        (list.sumOf { it.getDouble("fin") - it.getDouble("debut") } * CENTS).roundToInt() / CENTS

    /** Totaux comme le site : aucun sur plusieurs jours ; ceux de ScoDoc ; sinon les heures de la liste. */
    private fun totals(list: List<JSONObject>, response: JSONObject): Any {
        if (list.any { !it.isNull("dateFin") }) return JSONObject.NULL
        val semester = response.optJSONObject("relevé")?.optJSONObject("semestre")
        val unit = UNITS[text(semester?.optJSONObject("absences"), "metrique")] ?: "compte"
        val absent = response.optJSONObject("totauxAbsences")?.optJSONObject("absent")
        val justified = absent?.optJSONObject("justifie")?.opt(unit) as? Number
        val unjustified = absent?.optJSONObject("non_justifie")?.opt(unit) as? Number
        val scodoc = justified != null && unjustified != null
        return JSONObject().put("unit", if (scodoc) unit else "heure")
            .put("justifie", if (scodoc) justified else hours(list.filter { it.getBoolean("justifie") }))
            .put("injustifie", if (scodoc) unjustified else hours(list.filter(::toJustify)))
    }

    /** Réponse de « relevéEtudiant » ramenée à { list, totaux } ; null si elle ne dit rien des absences. */
    @JvmStatic
    fun keep(response: JSONObject): JSONObject? {
        val raw = response.opt("absences")
        // Une liste vide sort de PHP en tableau, ou en chaîne vide quand l'étudiant n'a pas encore de fichier.
        val empty = raw == "" || (raw is JSONArray && raw.length() == 0)
        val days = if (empty) JSONObject() else raw as? JSONObject
        return days?.let {
            val list = entries(it)
            JSONObject().put("list", JSONArray(list)).put("totaux", totals(list, response))
        }
    }
}

/** Publication des absences par l'IUT (mêmes règles que core/absences.mjs). */
object AbsencePublication {
    /** Réglage de la passerelle (« donnéesAuthentification ») : { on, deps }, ou null s'il est illisible. */
    @JvmStatic
    fun setting(response: Any?): JSONObject? {
        val config = (response as? JSONObject)?.optJSONObject("config")
        return config?.takeIf { it.has("afficher_absences") }?.let { c ->
            val listed = Absences.text(c, "liste_dep_publi_absences").split(",")
            val deps = listed.map(String::trim).filter(String::isNotEmpty)
            JSONObject().put("on", Absences.yes(c.opt("afficher_absences"))).put("deps", JSONArray(deps))
        }
    }

    private fun department(releve: JSONObject?): String {
        val student = releve?.optJSONObject("etudiant")
        val photo = Absences.text(student, "photo_url").split("/").getOrNull(2).orEmpty()
        return Absences.text(student, "dept_acronym").ifEmpty { photo }
    }

    /** Comme le site : affichées par l'IUT, pour tous les départements (liste vide) ou pour ceux de la liste. */
    @JvmStatic
    fun published(setting: JSONObject?, releve: JSONObject?): Boolean {
        if (setting?.optBoolean("on") != true) return false
        val list = setting.getJSONArray("deps")
        val deps = (0 until list.length()).map(list::getString)
        return deps.isEmpty() || department(releve) in deps
    }
}

/** Clé et texte de l'alerte d'une absence (mêmes que core/absences.mjs). */
object AbsenceText {
    private const val MINUTES = 60

    /** Une alerte par créneau (même clé que le JS). */
    @JvmStatic
    fun key(a: JSONObject) = "abs:${a.getString("date")}:${(a.getDouble("debut") * MINUTES).roundToInt()}"

    private fun day(date: String): String {
        val utc = TimeZone.getTimeZone("UTC")
        val read = SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).apply { timeZone = utc }
        val show = SimpleDateFormat("EEE d MMM", Locale.FRANCE).apply { timeZone = utc }
        return show.format(read.parse(date) ?: Date(0))
    }

    private fun clock(h: Double): String {
        val minutes = (h * MINUTES).roundToInt()
        val rest = minutes % MINUTES
        return "${minutes / MINUTES}h" + if (rest == 0) "" else rest.toString().padStart(2, '0')
    }

    /** « ven. 18 déc., 14h – 16h », « du … au … » pour plusieurs jours. */
    @JvmStatic
    fun whenText(a: JSONObject): String {
        val date = a.getString("date")
        val days = if (a.isNull("dateFin")) day(date) else "du ${day(date)} au ${day(a.getString("dateFin"))}"
        return "$days, ${clock(a.getDouble("debut"))} – ${clock(a.getDouble("fin"))}"
    }
}
