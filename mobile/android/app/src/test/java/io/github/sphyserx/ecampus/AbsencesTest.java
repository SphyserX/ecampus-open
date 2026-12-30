package io.github.sphyserx.ecampus;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** Absences.kt sur les mêmes cas que core/absences.mjs (test/absences-cas.json, test/absences.test.mjs). */
public class AbsencesTest {
    private static JSONArray cases(String name) throws Exception {
        byte[] file = Files.readAllBytes(new File("../../../test/absences-cas.json").toPath());
        return new JSONObject(new String(file, StandardCharsets.UTF_8)).getJSONArray(name);
    }

    /** Valeurs Java ordinaires, pour comparer deux JSON (l'org.json d'Android n'a pas de comparaison). */
    private static Object plain(Object v) throws Exception {
        if (v instanceof JSONObject) {
            JSONObject o = (JSONObject) v;
            Map<String, Object> out = new TreeMap<>();
            for (Iterator<String> k = o.keys(); k.hasNext(); ) {
                String key = k.next();
                out.put(key, plain(o.get(key)));
            }
            return out;
        }
        if (v instanceof JSONArray) {
            List<Object> out = new ArrayList<>();
            for (int i = 0; i < ((JSONArray) v).length(); i++) out.add(plain(((JSONArray) v).get(i)));
            return out;
        }
        if (v instanceof Number) return new BigDecimal(v.toString()).stripTrailingZeros();
        return JSONObject.NULL.equals(v) ? null : v;
    }

    @Test
    public void gardeCommeLeJs() throws Exception {
        JSONArray all = cases("absences");
        assertTrue(all.length() > 0);
        for (int i = 0; i < all.length(); i++) {
            JSONObject c = all.getJSONObject(i);
            JSONObject kept = Absences.keep(c.getJSONObject("reponse"));
            Object expected = c.isNull("attendu") ? null : plain(c.getJSONObject("attendu"));
            assertEquals(c.getString("nom"), expected, plain(kept));
        }
    }

    @Test
    public void publieCommeLeJs() throws Exception {
        JSONArray all = cases("publication");
        assertTrue(all.length() > 0);
        for (int i = 0; i < all.length(); i++) {
            JSONObject c = all.getJSONObject(i);
            boolean published = AbsencePublication.published(AbsencePublication.setting(c.getJSONObject("config")), c.getJSONObject("releve"));
            assertEquals(c.getString("nom"), c.getBoolean("attendu"), published);
        }
    }

    @Test
    public void cleEtTexteDeLAlerte() throws Exception {
        JSONObject a = new JSONObject().put("date", "2026-12-18").put("dateFin", JSONObject.NULL).put("debut", 14).put("fin", 16.5);
        assertEquals("abs:2026-12-18:840", AbsenceText.key(a));
        assertEquals("ven. 18 déc., 14h – 16h30", AbsenceText.whenText(a));
        a.put("dateFin", "2026-12-20");
        assertEquals("du ven. 18 déc. au dim. 20 déc., 14h – 16h30", AbsenceText.whenText(a));
    }
}
