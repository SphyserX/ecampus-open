package io.github.sphyserx.ecampus;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UnsupportedEncodingException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.SSLException;
import org.json.JSONArray;
import org.json.JSONObject;
import org.json.JSONTokener;

/**
 * Bulletin de notes : passerelle ScoDoc (Scodoc_Notes) de l'IUT, connexion par son CAS avec les identifiants gardés.
 * Utilisé par le plugin (appli ouverte) et par SyncWorker (appli fermée). Seules les notes et les absences publiées sortent
 * d'ici : l'état civil du relevé (INE, NIP, naissance, courriels) est retiré avant de rendre quoi que ce soit, comme les
 * noms d'enseignants des absences (Absences.kt).
 *
 * Le mot de passe ne part que vers une page HTTPS (HTTP permis dans l'APK de test) dont l'hôte est le CAS du site des
 * bulletins fixé à la construction (BuildConfig.SCODOC_CAS) ou l'hôte où il a été tapé. Un refus du CAS bloque tout nouvel
 * envoi jusqu'à de nouveaux identifiants. Aucune erreur ne contient d'adresse ni de corps de réponse.
 */
final class Scodoc {
    static final class Failure extends Exception {
        final String code;
        /** Nom de la classe de l'exception d'origine (diagnostic affiché), jamais son message : il peut citer une adresse. */
        final String detail;

        Failure(String code) {
            this(code, null);
        }

        Failure(String code, Throwable cause) {
            super(code);
            this.code = code;
            this.detail = cause == null ? null : cause.getClass().getSimpleName();
        }
    }

    private static final int MAX_BODY = 8 * 1024 * 1024;
    private static final int TIMEOUT_MS = 20000;
    private static Session cached = null;

    private Scodoc() {}

    private static String base() {
        return BuildConfig.SCODOC_URL.replaceAll("/+$", "");
    }

    private static final class Resp {
        int status;
        String location;
        String body;
        URL url;
    }

    /** Requêtes HTTP avec cookies par hôte, redirections suivies à la main. */
    private static final class Session {
        private final Map<String, Map<String, String>> jar = new HashMap<>();

        /**
         * Cookies de la réponse, lus un par un dans l'ordre d'envoi : posé deux fois, un cookie garde sa dernière valeur.
         */
        private void store(URL u, HttpURLConnection conn) {
            Map<String, String> m = jar.computeIfAbsent(u.getAuthority(), k -> new HashMap<>());
            for (int i = 0; ; i++) {
                String value = conn.getHeaderField(i);
                if (value == null) return;
                if (!"Set-Cookie".equalsIgnoreCase(conn.getHeaderFieldKey(i))) continue;
                String pair = value.split(";", 2)[0];
                int eq = pair.indexOf('=');
                if (eq <= 0) continue;
                String name = pair.substring(0, eq).trim(), v = pair.substring(eq + 1).trim();
                // Valeur vide ou « deleted » (PHP) : cookie supprimé par le serveur.
                if (v.isEmpty() || "deleted".equals(v)) m.remove(name); else m.put(name, v);
            }
        }

        private String cookies(URL u) {
            Map<String, String> m = jar.get(u.getAuthority());
            if (m == null || m.isEmpty()) return null;
            StringBuilder sb = new StringBuilder();
            for (Map.Entry<String, String> e : m.entrySet()) {
                if (sb.length() > 0) sb.append("; ");
                sb.append(e.getKey()).append('=').append(e.getValue());
            }
            return sb.toString();
        }

        Resp request(URL u, String form) throws Failure {
            checkScheme(u);
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) u.openConnection();
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(TIMEOUT_MS);
                conn.setInstanceFollowRedirects(false);
                // Même en-têtes que la version web (ecampus-open), dont les appels à ces serveurs passent.
                conn.setRequestProperty("User-Agent", "ecampus-mobile");
                conn.setRequestProperty("Accept", "*/*");
                String ck = cookies(u);
                if (ck != null) conn.setRequestProperty("Cookie", ck);
                if (form != null) {
                    byte[] body = form.getBytes(StandardCharsets.UTF_8);
                    conn.setRequestMethod("POST");
                    conn.setDoOutput(true);
                    conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
                    conn.setFixedLengthStreamingMode(body.length);
                    try (OutputStream out = conn.getOutputStream()) { out.write(body); }
                }
                Resp r = new Resp();
                r.status = conn.getResponseCode();
                r.url = u;
                store(u, conn);
                String loc = conn.getHeaderField("Location");
                r.location = loc == null ? null : new URL(u, loc).toString();
                try (InputStream in = r.status >= 400 ? conn.getErrorStream() : conn.getInputStream()) { r.body = read(in); }
                return r;
            } catch (Failure f) {
                throw f;
            } catch (SocketTimeoutException e) {
                throw new Failure("timeout", e);
            } catch (UnknownHostException e) {
                throw new Failure("dns", e);
            } catch (SSLException e) {
                throw new Failure("tls", e);
            } catch (Exception e) {
                throw new Failure("network", e);
            } finally {
                if (conn != null) conn.disconnect();
            }
        }

        /** GET qui suit les redirections (12 au plus). */
        Resp follow(String start) throws Failure {
            try {
                URL u = new URL(start);
                for (int hop = 0; hop < 13; hop++) {
                    Resp r = request(u, null);
                    if (r.status >= 300 && r.status < 400 && r.location != null) { u = new URL(r.location); continue; }
                    return r;
                }
            } catch (Failure f) {
                throw f;
            } catch (Exception e) {
                throw new Failure("network", e);
            }
            throw new Failure("loop");
        }
    }

    private static void checkScheme(URL u) throws Failure {
        String p = u.getProtocol();
        if (!("https".equals(p) || (BuildConfig.DEBUG && "http".equals(p)))) throw new Failure("host");
    }

    private static String read(InputStream in) throws Exception {
        if (in == null) return "";
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        byte[] chunk = new byte[16384];
        for (int n; (n = in.read(chunk)) > 0; ) {
            buf.write(chunk, 0, n);
            if (buf.size() > MAX_BODY) throw new IllegalStateException("réponse trop grosse");
        }
        return buf.toString(StandardCharsets.UTF_8.name());
    }

    private static String enc(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8");
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static final Pattern EXECUTION = Pattern.compile("name=\"execution\"\\s+value=\"([^\"]+)\"");
    private static final Pattern ACTION = Pattern.compile("\\saction=\"([^\"]+)\"");

    /** Action de la balise <form id="fm1"> (formulaire du CAS), cherchée balise par balise. */
    private static String fm1Action(String html) {
        int from = 0;
        while (true) {
            int open = html.indexOf("<form", from);
            if (open < 0) return null;
            int end = html.indexOf('>', open);
            if (end < 0) return null;
            String tag = html.substring(open, end);
            if (tag.contains("id=\"fm1\"")) {
                Matcher m = ACTION.matcher(tag);
                return m.find() ? m.group(1) : null;
            }
            from = end + 1;
        }
    }

    private static boolean isLoginForm(String html) {
        return html != null && html.contains("name=\"execution\"") && html.contains("type=\"password\"");
    }

    private static Session login(Context c, Credentials.Creds creds) throws Failure {
        Session s = new Session();
        // doAuth.php renvoie vers le formulaire du CAS ; on le remplit, le CAS renvoie le ticket à doAuth.php.
        Resp form = s.follow(base() + "/services/doAuth.php");
        Matcher ex = EXECUTION.matcher(form.body == null ? "" : form.body);
        String action = form.body == null ? null : fm1Action(form.body);
        if (!ex.find() || action == null) throw new Failure("format");
        URL target;
        try {
            target = new URL(form.url, action.replace("&amp;", "&"));
            // action="login" sans paramètre : on garde le « service » de la page du formulaire.
            if (target.getQuery() == null && form.url.getQuery() != null) target = new URL(target + "?" + form.url.getQuery());
        } catch (Exception e) {
            throw new Failure("format");
        }
        checkScheme(target);
        String auth = target.getAuthority();
        if (!BuildConfig.SCODOC_CAS.equals(auth) && !creds.host.equals(auth)) throw new Failure("host");
        String body = "username=" + enc(creds.user) + "&password=" + enc(creds.password) + "&execution=" + enc(ex.group(1))
            + "&_eventId=submit&geolocation=";
        Resp res = s.request(target, body);
        if (res.location == null || !res.location.contains("ticket=")) {
            // Refus seulement si le CAS renvoie son formulaire : une page de maintenance ou d'erreur n'en est pas un.
            if (isLoginForm(res.body)) { Credentials.block(c); throw new Failure("refused"); }
            throw new Failure("cas");
        }
        s.follow(res.location);
        return s;
    }

    private static Object query(Context c, Credentials.Creds creds, String q, String name, String value) throws Failure {
        String url = base() + "/services/data.php?q=" + enc(q) + (name == null ? "" : "&" + name + "=" + enc(value));
        for (int attempt = 0; attempt < 2; attempt++) {
            if (cached == null) cached = login(c, creds);
            Resp r = cached.follow(url);
            Object json;
            try {
                json = new JSONTokener(r.body).nextValue();
            } catch (Exception e) {
                throw new Failure("format");
            }
            if (json instanceof JSONObject && ((JSONObject) json).has("redirect")) { cached = null; continue; }
            if (json instanceof JSONObject && ((JSONObject) json).has("erreur")) throw new Failure("scodoc");
            return json;
        }
        throw new Failure("cas");
    }

    private static void copy(JSONObject from, JSONObject to, String... keys) throws Exception {
        for (String k : keys) if (from.has(k)) to.put(k, from.get(k));
    }

    private static final String PREFS = "ecampus_absences";
    private static final long DAY_MS = 86_400_000L;

    /**
     * Publication des absences par l'IUT : réglage de la passerelle, demandé une fois par jour au plus. Illisible ou
     * refusé par le site : pas d'absences jusqu'au lendemain ; une panne garde le dernier réglage connu et est
     * retentée à la lecture suivante.
     */
    private static JSONObject absenceSetting(Context c, Credentials.Creds creds) throws Exception {
        SharedPreferences prefs = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        long now = System.currentTimeMillis();
        String kept = prefs.getString("setting", "");
        JSONObject known = kept.isEmpty() ? null : new JSONObject(kept);
        if (now - prefs.getLong("at", 0) < DAY_MS) return known;
        JSONObject setting = null;
        try {
            setting = AbsencePublication.setting(query(c, creds, "donnéesAuthentification", null, null));
        } catch (Failure f) {
            if ("refused".equals(f.code) || "host".equals(f.code)) throw f;
            if (!"scodoc".equals(f.code)) return known;
        }
        prefs.edit().putLong("at", now).putString("setting", setting == null ? "" : setting.toString()).apply();
        return setting;
    }

    /** Seules les notes sont gardées : l'état civil du relevé n'est jamais rendu. */
    static JSONObject keepGrades(JSONObject r) throws Exception {
        JSONObject out = new JSONObject();
        if (r == null) return out;
        copy(r, out, "publie", "ues", "ressources", "saes", "options");
        JSONObject sem = r.optJSONObject("semestre");
        JSONObject s = new JSONObject();
        if (sem != null) copy(sem, s, "numero", "annee_universitaire", "date_debut", "notes", "rang", "ECTS");
        out.put("semestre", s);
        return out;
    }

    /**
     * Tous les semestres de l'étudiant : [{ id, semestre: { titre, dates… }, releve: notes seules, absences }], absences
     * valant null quand l'IUT ne les publie pas.
     * Codes d'échec : nocreds, blocked, refused, host, cas, format, scodoc, loop, network, dns, timeout, tls.
     */
    static synchronized JSONArray fetch(Context c) throws Failure {
        if (Credentials.blocked(c)) throw new Failure("blocked");
        Credentials.Creds creds = Credentials.get(c);
        if (creds == null) throw new Failure("nocreds");
        try {
            Object sems = query(c, creds, "semestresEtudiant", null, null);
            JSONArray list = sems instanceof JSONArray ? (JSONArray) sems : new JSONArray();
            JSONArray out = new JSONArray();
            JSONObject setting = null;
            boolean asked = false;
            for (int i = 0; i < list.length(); i++) {
                JSONObject s = list.optJSONObject(i);
                String id = s == null ? "" : s.optString("formsemestre_id", "");
                if (!id.matches("\\d+")) continue;
                Object rel = query(c, creds, "relevéEtudiant", "semestre", id);
                JSONObject releve = rel instanceof JSONObject ? ((JSONObject) rel).optJSONObject("relevé") : null;
                JSONObject sem = new JSONObject();
                copy(s, sem, "formsemestre_id", "titre_num", "titre", "date_debut", "date_fin", "annee_scolaire");
                if (!asked) {
                    setting = absenceSetting(c, creds);
                    asked = true;
                }
                JSONObject absences = releve != null && AbsencePublication.published(setting, releve) ? Absences.keep((JSONObject) rel) : null;
                out.put(new JSONObject().put("id", id).put("semestre", sem).put("releve", keepGrades(releve))
                    .put("absences", absences == null ? JSONObject.NULL : absences));
            }
            return out;
        } catch (Failure f) {
            if (!"network".equals(f.code) && !"timeout".equals(f.code)) cached = null;
            throw f;
        } catch (Exception e) {
            cached = null;
            throw new Failure("format", e);
        }
    }

    /** Notes de la promo à une évaluation, sans nom. Mêmes codes d'échec que fetch ; « scodoc » : le site ne les donne pas. */
    static synchronized JSONArray notes(Context c, String id) throws Failure {
        if (id == null || !id.matches("\\d+")) throw new Failure("format");
        if (Credentials.blocked(c)) throw new Failure("blocked");
        Credentials.Creds creds = Credentials.get(c);
        if (creds == null) throw new Failure("nocreds");
        try {
            Object list = query(c, creds, "listeNotes", "eval", id);
            if (!(list instanceof JSONArray)) throw new Failure("scodoc");
            return (JSONArray) list;
        } catch (Failure f) {
            if (!"network".equals(f.code) && !"timeout".equals(f.code) && !"scodoc".equals(f.code)) cached = null;
            throw f;
        } catch (Exception e) {
            cached = null;
            throw new Failure("format", e);
        }
    }

    /** Session et réglage des absences oubliés (identifiants changés ou effacés). */
    static synchronized void forget(Context c) {
        cached = null;
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply();
    }
}
