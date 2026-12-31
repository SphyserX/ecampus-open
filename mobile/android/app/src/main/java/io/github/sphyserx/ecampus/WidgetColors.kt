package io.github.sphyserx.ecampus

/** Couleurs d'un thème et d'un mode pour le widget : celles de ui/style.css (test/widget.test.mjs compare les deux). */
data class WidgetColors(
    /** --surf */
    val surface: String,
    /** --tx */
    val text: String,
    /** --mu */
    val muted: String,
    /** --line */
    val line: String,
    /** --line2 */
    val edge: String,
    /** --soon */
    val soon: String,
    /** --late */
    val late: String,
    /** --ac */
    val accent: String,
) {
    companion object {
        private val TABLE = mapOf(
            "beton:light" to WidgetColors(
                "#ffffff", "#1c1d1f", "#66625c", "#e4e1dc", "#d4d0c9", "#95560d", "#c2342a", "#2450b8",
            ),
            "beton:dark" to WidgetColors(
                "#1d1c1a", "#efede9", "#a6a29b", "#2b2a27", "#3b3a36", "#eaae62", "#ff8378", "#8aa6f5",
            ),
            "lagon:light" to WidgetColors(
                "#ffffff", "#16201f", "#55635f", "#dbe5e7", "#c6d4d8", "#95560d", "#c2342a", "#0b6078",
            ),
            "lagon:dark" to WidgetColors(
                "#152023", "#e6eff1", "#98a9ae", "#213034", "#31444a", "#eaae62", "#ff8378", "#6cc4de",
            ),
            "lavande:light" to WidgetColors(
                "#ffffff", "#1f1b28", "#655f72", "#e3deed", "#cfc8de", "#95560d", "#c2342a", "#6337ab",
            ),
            "lavande:dark" to WidgetColors(
                "#1d1a26", "#eeebf5", "#a59fb4", "#2c2838", "#3f394f", "#eaae62", "#ff8378", "#bda2f5",
            ),
            "rose:light" to WidgetColors(
                "#ffffff", "#241a1e", "#6f5d64", "#ecdfe4", "#dcc9d1", "#95560d", "#c2342a", "#99286a",
            ),
            "rose:dark" to WidgetColors(
                "#231a1e", "#f5ebef", "#b3a0a8", "#342830", "#4a3941", "#eaae62", "#ff8378", "#f094c4",
            ),
            "encre:light" to WidgetColors(
                "#ffffff", "#111111", "#595959", "#e2e2e2", "#cccccc", "#95560d", "#c2342a", "#111111",
            ),
            "encre:dark" to WidgetColors(
                "#0f0f0f", "#f5f5f5", "#a3a3a3", "#222222", "#383838", "#eaae62", "#ff8378", "#f5f5f5",
            ),
        )

        /** Thème inconnu ou jamais choisi : Béton. */
        fun of(palette: String?, dark: Boolean): WidgetColors {
            val mode = if (dark) "dark" else "light"
            return TABLE["$palette:$mode"] ?: TABLE.getValue("beton:$mode")
        }
    }
}
