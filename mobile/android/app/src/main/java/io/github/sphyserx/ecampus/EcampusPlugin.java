package io.github.sphyserx.ecampus;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.res.Configuration;
import android.database.Cursor;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.view.Window;
import android.webkit.MimeTypeMap;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.UnsupportedEncodingException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Iterator;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import javax.net.ssl.SSLException;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Pont natif de l'appli : connexion dans une WebView dédiée, jeton chiffré (TokenStore), appels web service de Moodle.
 * Le jeton n'est ajouté qu'ici, dans le corps POST, et seulement vers le site lié au jeton. Les erreurs rendues au JS
 * portent un code (notoken, timeout, network, site, cancelled) et un message sans URL ni corps de requête.
 */
@CapacitorPlugin(name = "Ecampus")
public class EcampusPlugin extends Plugin {
    private static final int MAX_BODY = 32 * 1024 * 1024;
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    /** Site des bulletins : une lecture à la fois (Scodoc est synchronisé), sans occuper les fils des autres appels. */
    private final ExecutorService grades = Executors.newSingleThreadExecutor();
    private final ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor();

    /** Dernier thème annoncé par le JS : fond de la fenêtre et icônes des barres système. */
    private boolean barsDark;
    private Integer barsColor;

    /**
     * Barres système accordées au thème de l'appli (forcé clair ou sombre, différent de celui du téléphone) : icônes
     * lisibles, et fond de la fenêtre à la couleur du thème, visible derrière les barres avec une WebView d'avant la 140.
     */
    @PluginMethod
    public void setBars(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        String color = call.getString("color");
        getActivity().runOnUiThread(() -> {
            barsDark = dark;
            if (color != null && color.matches("#[0-9a-fA-F]{6}")) barsColor = Color.parseColor(color);
            applyBars();
            call.resolve();
        });
    }

    private void applyBars() {
        Window w = getActivity().getWindow();
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, w.getDecorView());
        c.setAppearanceLightStatusBars(!barsDark);
        c.setAppearanceLightNavigationBars(!barsDark);
        if (barsColor != null) w.getDecorView().setBackgroundColor(barsColor);
    }

    /** Thème du téléphone changé : SystemBars (Capacitor) remet alors les siens, ceux de l'appli sont reposés après. */
    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        if (barsColor != null) getActivity().getWindow().getDecorView().post(this::applyBars);
    }

    @PluginMethod
    public void login(PluginCall call) {
        String url = call.getString("url");
        // La connexion ne commence que sur la page launch.php de l'eCampus de cette appli (fixé à la construction).
        if (url == null || !url.startsWith(BuildConfig.ECAMPUS_URL + "/admin/tool/mobile/launch.php?")) {
            call.reject("Adresse de connexion refusée.", "site");
            return;
        }
        Intent i = new Intent(getContext(), LoginActivity.class).putExtra(LoginActivity.EXTRA_URL, url)
            .putExtra(LoginActivity.EXTRA_KEEP, Boolean.TRUE.equals(call.getBoolean("keep", false)));
        startActivityForResult(call, i, "loginResult");
    }

    /** Reconnexion automatique avec les identifiants gardés (voir Renewer) : { url } -> { url } (moodlemobile://…). */
    @PluginMethod
    public void renew(PluginCall call) {
        String url = call.getString("url");
        if (url == null || !url.startsWith(BuildConfig.ECAMPUS_URL + "/admin/tool/mobile/launch.php?")) {
            call.reject("Adresse de connexion refusée.", "site");
            return;
        }
        Activity a = getActivity();
        a.runOnUiThread(() -> Renewer.start(a, url, new Renewer.Done() {
            @Override
            public void ok(String back) {
                JSObject r = new JSObject();
                r.put("url", back);
                call.resolve(r);
            }

            @Override
            public void fail(String code) {
                call.reject("Reconnexion automatique impossible.", code);
            }
        }));
    }

    /** État des identifiants gardés : { stored, blocked, user }. Le mot de passe ne sort jamais du natif. */
    @PluginMethod
    public void credentials(PluginCall call) {
        pool.execute(() -> {
            JSObject r = new JSObject();
            boolean stored = Credentials.stored(getContext());
            r.put("stored", stored);
            r.put("blocked", stored && Credentials.blocked(getContext()));
            r.put("user", stored ? Credentials.user(getContext()) : null);
            call.resolve(r);
        });
    }

    @PluginMethod
    public void forgetCredentials(PluginCall call) {
        Credentials.clear(getContext());
        Scodoc.forget(getContext());
        call.resolve();
    }

    /** Bulletin ScoDoc, notes seules : -> { semestres: [{ id, semestre, releve }] }. Codes d'échec : voir Scodoc.fetch. */
    @PluginMethod
    public void scodoc(PluginCall call) {
        grades.execute(() -> {
            try {
                JSObject r = new JSObject();
                r.put("semestres", Scodoc.fetch(getContext()));
                call.resolve(r);
            } catch (Scodoc.Failure f) {
                call.reject(f.detail == null ? "Bulletin indisponible." : f.detail, f.code);
            }
        });
    }

    /** Notes de la promo à une évaluation, sans nom : { id } -> { notes: [nombres] }. Codes d'échec : voir Scodoc.notes. */
    @PluginMethod
    public void scodocNotes(PluginCall call) {
        grades.execute(() -> {
            try {
                JSObject r = new JSObject();
                r.put("notes", Scodoc.notes(getContext(), call.getString("id")));
                call.resolve(r);
            } catch (Scodoc.Failure f) {
                call.reject(f.detail == null ? "Répartition indisponible." : f.detail, f.code);
            }
        });
    }

    @ActivityCallback
    private void loginResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        String url = data == null ? null : data.getStringExtra(LoginActivity.EXTRA_URL);
        if (result.getResultCode() != Activity.RESULT_OK || url == null) {
            call.reject("Connexion annulée.", "cancelled");
            return;
        }
        JSObject r = new JSObject();
        r.put("url", url);
        call.resolve(r);
    }

    @PluginMethod
    public void setToken(PluginCall call) {
        String token = call.getString("token");
        String site = call.getString("site");
        // Le jeton n'est lié qu'à l'eCampus de cette appli : un script injecté ne peut pas le rattacher à un autre site.
        if (token == null || !token.matches("[0-9a-fA-F]{32}") || !BuildConfig.ECAMPUS_URL.equals(site)) {
            call.reject("Jeton ou site invalide.", "invalid");
            return;
        }
        try {
            TokenStore.save(getContext(), token, site);
            call.resolve();
        } catch (Exception e) {
            call.reject("Enregistrement du jeton impossible.", "store");
        }
    }

    @PluginMethod
    public void hasToken(PluginCall call) {
        JSObject r = new JSObject();
        r.put("value", TokenStore.token(getContext()) != null);
        call.resolve(r);
    }

    @PluginMethod
    public void clearToken(PluginCall call) {
        TokenStore.clear(getContext());
        call.resolve();
    }

    /** Appel REST : { site, wsfunction, params (déjà aplatis), timeoutMs } -> { status, body }. */
    @PluginMethod
    public void ws(PluginCall call) {
        pool.execute(() -> {
            String token = TokenStore.token(getContext());
            String bound = TokenStore.site(getContext());
            String site = call.getString("site");
            if (token == null) { call.reject("Pas de jeton.", "notoken"); return; }
            if (site == null || !site.equals(bound)) { call.reject("Site différent de celui de la connexion.", "site"); return; }
            int timeout = Math.max(1000, call.getInt("timeoutMs", 20000));
            StringBuilder form = new StringBuilder();
            JSObject params = call.getObject("params", new JSObject());
            for (Iterator<String> it = params.keys(); it.hasNext(); ) {
                String k = it.next();
                append(form, k, params.optString(k, ""));
            }
            append(form, "wsfunction", call.getString("wsfunction", ""));
            append(form, "moodlewsrestformat", "json");
            append(form, "wstoken", token);
            post(call, site + "/webservice/rest/server.php", form.toString().getBytes(StandardCharsets.UTF_8), timeout);
        });
    }

    /**
     * Téléchargement sans jeton (emploi du temps) : { url, timeoutMs } -> { status, body }. HTTPS seulement (HTTP permis
     * dans l'APK de test), redirections suivies à la main (4 au plus), chaque étape contrôlée comme l'adresse de départ.
     */
    @PluginMethod
    public void get(PluginCall call) {
        pool.execute(() -> {
            String url = call.getString("url");
            int timeout = Math.max(1000, call.getInt("timeoutMs", 20000));
            AtomicBoolean expired = new AtomicBoolean(false);
            long deadline = System.currentTimeMillis() + timeout;
            try {
                for (int hop = 0; hop < 5; hop++) {
                    if (url == null || !(url.startsWith("https://") || (BuildConfig.DEBUG && url.startsWith("http://")))) {
                        call.reject("Adresse refusée.", "site");
                        return;
                    }
                    int left = (int) Math.max(1000, deadline - System.currentTimeMillis());
                    HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
                    ScheduledFuture<?> guard = watchdog.schedule(() -> { expired.set(true); conn.disconnect(); }, left, TimeUnit.MILLISECONDS);
                    try {
                        conn.setConnectTimeout(Math.min(left, 10000));
                        conn.setReadTimeout(left);
                        conn.setInstanceFollowRedirects(false);
                        conn.setRequestProperty("User-Agent", "ecampus-mobile");
                        conn.setRequestProperty("Accept", "*/*");
                        int status = conn.getResponseCode();
                        String loc = conn.getHeaderField("Location");
                        if (status >= 300 && status < 400 && loc != null) { url = new URL(new URL(url), loc).toString(); continue; }
                        String text;
                        try (InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream()) { text = read(in); }
                        JSObject r = new JSObject();
                        r.put("status", status);
                        r.put("body", text);
                        call.resolve(r);
                        return;
                    } finally {
                        guard.cancel(false);
                        conn.disconnect();
                    }
                }
                call.reject("Trop de redirections.", "network");
            } catch (SocketTimeoutException e) {
                call.reject("Délai dépassé.", "timeout");
            } catch (SSLException e) {
                // Certificat refusé (chaîne incomplète, nom ou date invalides) : pas une panne de réseau.
                call.reject("Certificat du site refusé.", "tls");
            } catch (java.net.UnknownHostException e) {
                // Nom introuvable : DNS du réseau ou d'un VPN, pas une panne du site.
                call.reject("UnknownHostException", "dns");
            } catch (Exception e) {
                // Message : nom de la classe de l'exception seulement (diagnostic), jamais son texte qui peut citer l'adresse.
                call.reject(expired.get() ? "Délai dépassé." : e.getClass().getSimpleName(), expired.get() ? "timeout" : "network");
            }
        });
    }

    /**
     * Ouvre un lien hors de l'appli : http(s) et mailto dans l'appli par défaut, intent:// seulement vers l'appli Moodle
     * officielle (avec repli sur le navigateur). Tout autre schéma est refusé.
     */
    @PluginMethod
    public void openExternal(PluginCall call) {
        String url = call.getString("url", "");
        try {
            Intent i;
            if (url.startsWith("intent://")) {
                i = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                if (!"com.moodle.moodlemobile".equals(i.getPackage())) { call.reject("Lien refusé.", "site"); return; }
                i.addCategory(Intent.CATEGORY_BROWSABLE);
                i.setComponent(null);
                i.setSelector(null);
                try {
                    getActivity().startActivity(i);
                } catch (ActivityNotFoundException e) {
                    String fallback = i.getStringExtra("browser_fallback_url");
                    // Repli sur le site : HTTPS seulement (HTTP vers le faux eCampus dans l'APK de test).
                    boolean web = fallback != null && (fallback.startsWith("https://") || (BuildConfig.DEBUG && fallback.startsWith("http://10.0.2.2:")));
                    if (!web) { call.reject("Appli Moodle absente.", "notfound"); return; }
                    getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(fallback)).addCategory(Intent.CATEGORY_BROWSABLE));
                }
            } else if (url.startsWith("https://") || url.startsWith("http://") || url.startsWith("mailto:")) {
                getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE));
            } else {
                call.reject("Lien refusé.", "site");
                return;
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Ouverture impossible.", "open");
        }
    }

    // ---- Fichiers hors ligne (dossier privé de l'appli, sous files/fichiers/) ----

    /** Chemin relatif accepté : sous « fichiers/ », sans « .. » ni chemin absolu. */
    private File safeFile(String rel) {
        if (rel == null || !(rel.startsWith("fichiers/") || rel.startsWith("depots/")) || rel.contains("..") || rel.contains("\\")) return null;
        return new File(getContext().getFilesDir(), rel);
    }

    @PluginMethod
    public void filesRoot(PluginCall call) {
        JSObject r = new JSObject();
        r.put("path", getContext().getFilesDir().getAbsolutePath());
        call.resolve(r);
    }

    /** { connected, metered } : réseau utilisable et réseau facturé au volume (données mobiles, partage de connexion). */
    @PluginMethod
    public void network(PluginCall call) {
        ConnectivityManager cm = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
        NetworkCapabilities caps = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
        JSObject r = new JSObject();
        r.put("connected", caps != null && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET));
        r.put("metered", cm != null && cm.isActiveNetworkMetered());
        call.resolve(r);
    }

    @PluginMethod
    public void fileExists(PluginCall call) {
        File f = safeFile(call.getString("path"));
        JSObject r = new JSObject();
        r.put("value", f != null && f.isFile());
        call.resolve(r);
    }

    @PluginMethod
    public void deleteFile(PluginCall call) {
        File f = safeFile(call.getString("path"));
        if (f != null) { f.delete(); new File(f.getPath() + ".part").delete(); }
        call.resolve();
    }

    /**
     * Téléchargement en flux d'un fichier d'eCampus vers le dossier privé : { url, path } -> { size }. Le jeton est ajouté
     * ici (adresse webservice/pluginfile.php), seulement vers le site lié au jeton. Écrit dans « .part » puis renommé :
     * un téléchargement coupé ne laisse pas de fichier tronqué. 30 s sans données : abandon ; 15 min au total au plus.
     */
    @PluginMethod
    public void download(PluginCall call) {
        pool.execute(() -> {
            String token = TokenStore.token(getContext());
            String bound = TokenStore.site(getContext());
            File dest = safeFile(call.getString("path"));
            String url = call.getString("url");
            if (token == null) { call.reject("Pas de jeton.", "notoken"); return; }
            if (dest == null || url == null || bound == null || !url.startsWith(bound + "/")) { call.reject("Adresse refusée.", "site"); return; }
            Uri u = Uri.parse(url);
            String path = u.getEncodedPath();
            if (path == null || !(path.startsWith("/pluginfile.php/") || path.startsWith("/webservice/pluginfile.php/"))) { call.reject("Adresse refusée.", "site"); return; }
            if (path.startsWith("/pluginfile.php/")) path = "/webservice" + path;
            String target = u.buildUpon().encodedPath(path).appendQueryParameter("token", token).build().toString();
            File part = new File(dest.getPath() + ".part");
            AtomicBoolean expired = new AtomicBoolean(false);
            HttpURLConnection conn = null;
            ScheduledFuture<?> guard = null;
            try {
                File dir = dest.getParentFile();
                if (dir != null && !dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("dossier");
                conn = (HttpURLConnection) new URL(target).openConnection();
                final HttpURLConnection c = conn;
                guard = watchdog.schedule(() -> { expired.set(true); c.disconnect(); }, 15, TimeUnit.MINUTES);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(false);
                int status = conn.getResponseCode();
                if (status != 200) { call.reject("Fichier indisponible (HTTP " + status + ").", status == 403 || status == 401 ? "notoken" : "http"); return; }
                long size = 0;
                try (InputStream in = conn.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                    byte[] buf = new byte[65536];
                    for (int n; (n = in.read(buf)) > 0; ) { out.write(buf, 0, n); size += n; }
                    out.getFD().sync();
                }
                if (!part.renameTo(dest)) throw new IllegalStateException("renommage");
                JSObject r = new JSObject();
                r.put("size", size);
                call.resolve(r);
            } catch (SocketTimeoutException e) {
                part.delete();
                call.reject("Délai dépassé.", "timeout");
            } catch (Exception e) {
                part.delete();
                call.reject(expired.get() ? "Délai dépassé." : "Téléchargement interrompu.", expired.get() ? "timeout" : "network");
            } finally {
                if (guard != null) guard.cancel(false);
                if (conn != null) conn.disconnect();
            }
        });
    }

    /** Ouvre un fichier téléchargé dans l'appli choisie par l'utilisateur (lecture seule, droit accordé à cette ouverture). */
    @PluginMethod
    public void openFile(PluginCall call) {
        File f = safeFile(call.getString("path"));
        if (f == null || !f.isFile()) { call.reject("Fichier absent.", "missing"); return; }
        String name = call.getString("name", f.getName());
        String ext = MimeTypeMap.getFileExtensionFromUrl(Uri.encode(name)).toLowerCase(Locale.ROOT);
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
        Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime != null ? mime : "application/octet-stream")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            getActivity().startActivity(Intent.createChooser(i, name));
            call.resolve();
        } catch (ActivityNotFoundException e) {
            call.reject("Aucune appli de ce téléphone n'ouvre ce type de fichier.", "noapp");
        }
    }

    // ---- Dépôt : fichiers choisis copiés dans l'appli, puis envoyés en flux ----

    /**
     * Entier venu du JS. org.json le range en Integer, Long ou Double selon sa valeur, et PluginCall.getLong ne lit que
     * Long : un identifiant de devoir ou de zone de brouillon y deviendrait la valeur par défaut.
     */
    private static long longOption(PluginCall call, String name, long fallback) {
        Object v = call.getData().opt(name);
        return v instanceof Number ? ((Number) v).longValue() : fallback;
    }

    /** Sélecteur Android (plusieurs fichiers) : { assignId } -> { files: [{ path, name, size }] }, copiés sous depots/<id>/. */
    @PluginMethod
    public void pickFiles(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        startDocumentActivity(call, i, "pickResult");
    }

    /**
     * Sélecteur de documents d'Android : absent sur certains téléphones (appli « Fichiers » désactivée, système allégé).
     * Selon l'état de l'appli, Android lève alors une exception ou rend un simple « annulé » : l'absence est vérifiée
     * avant (intentions déclarées dans <queries> du manifeste), et refusée avec le code « noapp ».
     */
    private void startDocumentActivity(PluginCall call, Intent i, String callback) {
        String none = "Aucun sélecteur de fichiers sur ce téléphone : l'appli « Fichiers » d'Android est peut-être désactivée.";
        if (i.resolveActivity(getContext().getPackageManager()) == null) { call.reject(none, "noapp"); return; }
        try {
            startActivityForResult(call, i, callback);
        } catch (ActivityNotFoundException e) {
            getBridge().releaseCall(call);
            call.reject(none, "noapp");
        }
    }

    @ActivityCallback
    private void pickResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) { call.reject("Annulé.", "cancelled"); return; }
        java.util.List<Uri> uris = new java.util.ArrayList<>();
        if (data.getClipData() != null) for (int k = 0; k < data.getClipData().getItemCount(); k++) uris.add(data.getClipData().getItemAt(k).getUri());
        else if (data.getData() != null) uris.add(data.getData());
        long assign = longOption(call, "assignId", 0L);
        if (assign <= 0) { call.reject("Devoir inconnu.", "invalid"); return; }
        pool.execute(() -> {
            JSArray out = new JSArray();
            // Copies faites par cet appel : effacées si l'une échoue (stockage plein, fichier illisible).
            java.util.List<File> copied = new java.util.ArrayList<>();
            try {
                File dir = new File(getContext().getFilesDir(), "depots/" + assign);
                if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("dossier");
                // Copie sous un nom unique, sans le nom choisi : un nom accepté par Moodle (255 caractères) dépasserait la limite
                // du système de fichiers (255 octets), et deux noms réduits à l'ASCII pourraient désigner la même copie.
                for (Uri uri : uris) {
                    String name = displayName(uri);
                    String rel = "depots/" + assign + "/" + java.util.UUID.randomUUID();
                    File dest = new File(getContext().getFilesDir(), rel);
                    copied.add(dest);
                    long size = 0;
                    try (InputStream in = getContext().getContentResolver().openInputStream(uri); FileOutputStream o = new FileOutputStream(dest)) {
                        byte[] buf = new byte[65536];
                        for (int n; (n = in.read(buf)) > 0; ) { o.write(buf, 0, n); size += n; }
                        o.getFD().sync();
                    }
                    JSObject f = new JSObject();
                    f.put("path", rel);
                    f.put("name", name);
                    f.put("size", size);
                    out.put(f);
                }
                JSObject r = new JSObject();
                r.put("files", out);
                call.resolve(r);
            } catch (Exception e) {
                for (File f : copied) f.delete();
                call.reject("Copie du fichier impossible.", "copy");
            }
        });
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) { String n = c.getString(0); if (n != null && !n.isEmpty()) return n; }
        } catch (Exception ignored) { /* nom par défaut */ }
        return "fichier";
    }

    /**
     * Envoi d'un fichier de l'appli dans la zone brouillon d'eCampus (webservice/upload.php), en flux (morceaux de 64 Ko,
     * jamais le fichier entier en mémoire) : { path, name, itemid } -> { itemid }. Jeton dans le corps, site lié au jeton.
     */
    @PluginMethod
    public void upload(PluginCall call) {
        pool.execute(() -> {
            String token = TokenStore.token(getContext());
            String bound = TokenStore.site(getContext());
            File src = safeFile(call.getString("path"));
            String name = call.getString("name", "fichier").replace("\"", "_").replace("\r", "").replace("\n", "");
            long itemid = longOption(call, "itemid", 0L);
            if (token == null) { call.reject("Pas de jeton.", "notoken"); return; }
            if (src == null || !src.isFile() || bound == null) { call.reject("Fichier absent.", "missing"); return; }
            String boundary = "----ecampus" + System.nanoTime();
            HttpURLConnection conn = null;
            AtomicBoolean expired = new AtomicBoolean(false);
            ScheduledFuture<?> guard = null;
            try {
                conn = (HttpURLConnection) new URL(bound + "/webservice/upload.php").openConnection();
                final HttpURLConnection c = conn;
                guard = watchdog.schedule(() -> { expired.set(true); c.disconnect(); }, 15, TimeUnit.MINUTES);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(60000);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestMethod("POST");
                conn.setDoOutput(true);
                conn.setChunkedStreamingMode(65536);
                conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=" + boundary);
                try (OutputStream out = conn.getOutputStream(); InputStream in = new FileInputStream(src)) {
                    StringBuilder head = new StringBuilder();
                    for (String[] kv : new String[][] { { "token", token }, { "filearea", "draft" }, { "itemid", String.valueOf(itemid) }, { "filepath", "/" } }) {
                        head.append("--").append(boundary).append("\r\nContent-Disposition: form-data; name=\"").append(kv[0]).append("\"\r\n\r\n").append(kv[1]).append("\r\n");
                    }
                    head.append("--").append(boundary).append("\r\nContent-Disposition: form-data; name=\"file_1\"; filename=\"").append(name)
                        .append("\"\r\nContent-Type: application/octet-stream\r\n\r\n");
                    out.write(head.toString().getBytes(StandardCharsets.UTF_8));
                    byte[] buf = new byte[65536];
                    for (int n; (n = in.read(buf)) > 0; ) out.write(buf, 0, n);
                    out.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
                }
                int status = conn.getResponseCode();
                String text;
                try (InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream()) { text = read(in); }
                org.json.JSONArray arr = text.trim().startsWith("[") ? new org.json.JSONArray(text) : null;
                if (status != 200 || arr == null || arr.length() == 0 || !arr.getJSONObject(0).has("itemid")) {
                    call.reject("Envoi de « " + name + " » refusé par eCampus.", text.contains("invalidtoken") ? "notoken" : "http");
                    return;
                }
                JSObject r = new JSObject();
                r.put("itemid", arr.getJSONObject(0).getLong("itemid"));
                call.resolve(r);
            } catch (SocketTimeoutException e) {
                call.reject("Délai dépassé.", "timeout");
            } catch (Exception e) {
                call.reject(expired.get() ? "Délai dépassé." : "Envoi interrompu.", expired.get() ? "timeout" : "network");
            } finally {
                if (guard != null) guard.cancel(false);
                if (conn != null) conn.disconnect();
            }
        });
    }

    // ---- Widget et partage reçu d'une autre appli ----

    /** Redessine le widget après un changement fait dans l'appli. */
    @PluginMethod
    public void refreshWidget(PluginCall call) {
        android.content.Context app = getContext().getApplicationContext();
        Widgets.INSTANCE.getPool().execute(() -> Widgets.INSTANCE.refresh(app));
        call.resolve();
    }

    /** { share: null | { id, problem, files: [{ name, size }] } } : partage en attente de son devoir. */
    @PluginMethod
    public void pendingShare(PluginCall call) {
        Share share = ShareInbox.INSTANCE.get();
        JSObject r = new JSObject();
        if (share == null) { r.put("share", org.json.JSONObject.NULL); call.resolve(r); return; }
        JSObject s = new JSObject();
        s.put("id", share.getId());
        s.put("problem", share.getProblem());
        s.put("files", sharedFiles(share.getFiles()));
        r.put("share", s);
        call.resolve(r);
    }

    /** { id, assignId } -> { files: [{ path, name, size }] }, rangés sous depots/<id>/ comme après « Ajouter des fichiers ». */
    @PluginMethod
    public void claimShare(PluginCall call) {
        java.util.List<SharedFile> files = ShareInbox.INSTANCE.claim(getContext(), call.getString("id", ""), longOption(call, "assignId", 0L));
        if (files == null) { call.reject("Les fichiers partagés ne sont plus là : partage-les à nouveau.", "gone"); return; }
        JSObject r = new JSObject();
        r.put("files", sharedFiles(files));
        call.resolve(r);
    }

    @PluginMethod
    public void dropShare(PluginCall call) {
        ShareInbox.INSTANCE.drop(getContext(), call.getString("id"));
        call.resolve();
    }

    private static JSArray sharedFiles(java.util.List<SharedFile> files) {
        JSArray out = new JSArray();
        for (SharedFile file : files) {
            JSObject f = new JSObject();
            f.put("path", file.getPath());
            f.put("name", file.getName());
            f.put("size", file.getSize());
            out.put(f);
        }
        return out;
    }

    // ---- Rappels et synchro en arrière-plan (Reminders.kt, SyncWorker.kt) ----

    /** Remplace les rappels programmés : { items: [{ id, at, title, body, route, assignId ou quizId?, due?, pending? }] }. */
    @PluginMethod
    public void setReminders(PluginCall call) {
        try {
            Reminders.INSTANCE.replace(getContext(), new org.json.JSONArray(call.getArray("items", new JSArray()).toString()));
            call.resolve();
        } catch (Exception e) {
            call.reject("Programmation des rappels impossible.", "schedule");
        }
    }

    /** Affiche tout de suite des notifications (nouveautés) : { items: [{ id, title, body, route }] }. */
    @PluginMethod
    public void notifyNow(PluginCall call) {
        try {
            org.json.JSONArray items = new org.json.JSONArray(call.getArray("items", new JSArray()).toString());
            for (int k = 0; k < items.length(); k++) {
                org.json.JSONObject n = items.getJSONObject(k);
                Reminders.INSTANCE.show(getContext(), n.getInt("id"), n.getString("title"), n.getString("body"), n.optString("route", "#/"));
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Notification impossible.", "notify");
        }
    }

    /** Synchro en arrière-plan : { hours } (0 = coupée) ; rend le réglage en vigueur. */
    @PluginMethod
    public void background(PluginCall call) {
        if (call.getData().has("hours")) SyncWorker.Companion.schedule(getContext(), (long) call.getInt("hours", 3));
        JSObject r = new JSObject();
        r.put("hours", SyncWorker.Companion.hours(getContext()));
        call.resolve(r);
    }

    /** APK de test : lance une synchro en arrière-plan tout de suite (vérification du Worker). */
    @PluginMethod
    public void runBackgroundNow(PluginCall call) {
        if (!BuildConfig.DEBUG) { call.reject("Indisponible.", "release"); return; }
        // 8 s de délai par défaut : le temps de passer l'appli en arrière-plan (le Worker ne tourne pas appli ouverte).
        long delay = Math.max(1, call.getInt("delay", 8));
        androidx.work.WorkManager.getInstance(getContext()).enqueue(new androidx.work.OneTimeWorkRequest.Builder(SyncWorker.class)
            // Réseau demandé comme la synchro périodique : sans cela, Android le coupe à une appli en arrière-plan.
            .setConstraints(new androidx.work.Constraints.Builder().setRequiredNetworkType(androidx.work.NetworkType.CONNECTED).build())
            .setInitialDelay(delay, java.util.concurrent.TimeUnit.SECONDS).build());
        call.resolve();
    }

    // ---- Export et import des notes (fichier choisi par l'utilisateur) ----

    @PluginMethod
    public void saveDocument(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("application/json").putExtra(Intent.EXTRA_TITLE, call.getString("name", "notes.json"));
        startDocumentActivity(call, i, "saveResult");
    }

    @ActivityCallback
    private void saveResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) { call.reject("Annulé.", "cancelled"); return; }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt")) {
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve();
        } catch (Exception e) {
            call.reject("Écriture impossible.", "write");
        }
    }

    @PluginMethod
    public void openDocument(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
            .putExtra(Intent.EXTRA_MIME_TYPES, new String[] { "application/json", "text/plain", "application/octet-stream" });
        startDocumentActivity(call, i, "openResult");
    }

    @ActivityCallback
    private void openResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        Uri uri = result.getData() == null ? null : result.getData().getData();
        if (result.getResultCode() != Activity.RESULT_OK || uri == null) { call.reject("Annulé.", "cancelled"); return; }
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            String text = read(in);
            if (text.length() > 5 * 1024 * 1024) throw new IllegalStateException("trop gros");
            JSObject r = new JSObject();
            r.put("text", text);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Lecture impossible.", "read");
        }
    }

    // ---- Mise à jour de l'appli, hors Play Store ----
    // Manifeste update.json et APK publiés sous BuildConfig.UPDATE_BASE, et UPDATE_BASE_DEV pour le canal dev (adresses fixées
    // à la construction ; le JS ne donne que le nom du canal). L'APK n'est proposé à l'installateur Android qu'après trois contrôles : empreinte SHA-256 du manifeste, même
    // nom de paquet et version annoncée, mêmes certificats de signature que l'appli installée. Android refait ce dernier
    // contrôle à l'installation et demande toujours confirmation : rien ne s'installe sans l'accord de l'utilisateur.

    private static final int MAX_MANIFEST = 64 * 1024;
    private static final long MAX_APK = 200L * 1024 * 1024;
    /** Une seule mise à jour à la fois : deux appels écriraient le même fichier. */
    private final AtomicBoolean updating = new AtomicBoolean(false);

    private File updateDir() { return new File(getContext().getFilesDir(), "maj"); }

    /** Ouvre une adresse de mise à jour en suivant 5 redirections au plus (HTTPS seulement ; HTTP vers l'émulateur en test). */
    private HttpURLConnection openUpdate(String url, int readTimeout, AtomicReference<HttpURLConnection> cur) throws Exception {
        if (!url.startsWith(BuildConfig.UPDATE_BASE) && !url.startsWith(BuildConfig.UPDATE_BASE_DEV)) throw new SecurityException("site");
        for (int hop = 0; hop < 6; hop++) {
            if (!(url.startsWith("https://") || (BuildConfig.DEBUG && url.startsWith("http://10.0.2.2:")))) throw new SecurityException("site");
            HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
            cur.set(c);
            c.setConnectTimeout(10000);
            c.setReadTimeout(readTimeout);
            c.setInstanceFollowRedirects(false);
            int s = c.getResponseCode();
            String loc = c.getHeaderField("Location");
            if (s >= 300 && s < 400 && loc != null) { c.disconnect(); url = new URL(new URL(url), loc).toString(); continue; }
            return c;
        }
        throw new IllegalStateException("redirections");
    }

    /** Version publiée : son manifeste, et l'adresse sous laquelle se trouve son APK. */
    private static final class Release {
        final JSONObject manifest;
        final String base;
        Release(JSONObject manifest, String base) { this.manifest = manifest; this.base = base; }
    }

    /** Version la plus haute du canal, ou null. Canal dev : la stable compte aussi. Tout autre nom vaut « stable ». */
    private Release fetchRelease(String channel) throws Exception {
        JSONObject stable = fetchManifest(BuildConfig.UPDATE_BASE);
        JSONObject dev = "dev".equals(channel) ? fetchManifest(BuildConfig.UPDATE_BASE_DEV) : null;
        if (dev != null && (stable == null || dev.getInt("versionCode") > stable.getInt("versionCode"))) return new Release(dev, BuildConfig.UPDATE_BASE_DEV);
        return stable == null ? null : new Release(stable, BuildConfig.UPDATE_BASE);
    }

    /** Manifeste validé, ou null s'il n'est pas publié (404). 20 s au plus, redirections comprises. */
    private JSONObject fetchManifest(String base) throws Exception {
        AtomicReference<HttpURLConnection> cur = new AtomicReference<>();
        ScheduledFuture<?> guard = watchdog.schedule(() -> { HttpURLConnection c = cur.get(); if (c != null) c.disconnect(); }, 20, TimeUnit.SECONDS);
        try {
            HttpURLConnection c = openUpdate(base + "update.json", 15000, cur);
            int s = c.getResponseCode();
            if (s == 404) return null;
            if (s != 200) throw new IllegalStateException("http");
            String text;
            try (InputStream in = c.getInputStream()) {
                ByteArrayOutputStream buf = new ByteArrayOutputStream();
                byte[] chunk = new byte[8192];
                for (int n; (n = in.read(chunk)) > 0; ) {
                    buf.write(chunk, 0, n);
                    if (buf.size() > MAX_MANIFEST) throw new IllegalArgumentException("manifeste");
                }
                text = buf.toString(StandardCharsets.UTF_8.name());
            }
            JSONObject m = new JSONObject(text);
            long size = m.optLong("size", -1);
            if (m.optInt("versionCode", 0) <= 0
                || !m.optString("versionName").matches("[0-9A-Za-z.-]{1,32}")
                || !m.optString("apk").matches("[A-Za-z0-9._-]{1,100}\\.apk")
                || !m.optString("sha256").matches("[0-9a-f]{64}")
                || size <= 0 || size > MAX_APK) throw new IllegalArgumentException("manifeste");
            return m;
        } finally {
            guard.cancel(false);
            HttpURLConnection c = cur.get();
            if (c != null) c.disconnect();
        }
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder();
        for (byte x : b) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[65536];
            for (int n; (n = in.read(buf)) > 0; ) md.update(buf, 0, n);
        }
        return hex(md.digest());
    }

    @SuppressWarnings("deprecation") // GET_SIGNATURES et versionCode : seule voie avant Android 9 (minSdk 26).
    private static Signature[] signers(PackageInfo p) {
        if (Build.VERSION.SDK_INT >= 28) return p.signingInfo == null ? null : p.signingInfo.getApkContentsSigners();
        return p.signatures;
    }

    /** L'APK téléchargé doit être cette appli, à la version annoncée (plus récente), signée par la même clé. */
    @SuppressWarnings("deprecation") // GET_SIGNATURES et versionCode : seule voie avant Android 9 (minSdk 26).
    private void verifyArchive(File apk, int expected) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        String pkg = getContext().getPackageName();
        int flags = Build.VERSION.SDK_INT >= 28 ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
        PackageInfo a = pm.getPackageArchiveInfo(apk.getPath(), flags);
        PackageInfo me = pm.getPackageInfo(pkg, flags);
        if (a == null || !pkg.equals(a.packageName)) throw new SecurityException("paquet");
        long code = Build.VERSION.SDK_INT >= 28 ? a.getLongVersionCode() : a.versionCode;
        if (code != expected || code <= BuildConfig.VERSION_CODE) throw new SecurityException("version");
        Signature[] theirs = signers(a), mine = signers(me);
        if (theirs == null || mine == null || theirs.length == 0 || !Arrays.equals(theirs, mine)) throw new SecurityException("signature");
    }

    /**
     * channel : « stable » ou « dev ». Rend { current, currentName, published, available, versionName?, size?, notes? }.
     * published : un manifeste est en ligne.
     * Sans version plus récente, l'APK d'une mise à jour déjà faite est effacé.
     */
    @PluginMethod
    public void updateCheck(PluginCall call) {
        pool.execute(() -> {
            try {
                Release release = fetchRelease(call.getString("channel"));
                JSONObject m = release == null ? null : release.manifest;
                boolean avail = m != null && m.getInt("versionCode") > BuildConfig.VERSION_CODE;
                JSObject r = new JSObject();
                r.put("current", BuildConfig.VERSION_CODE);
                r.put("currentName", BuildConfig.VERSION_NAME);
                r.put("published", m != null);
                r.put("available", avail);
                if (avail) {
                    r.put("versionName", m.getString("versionName"));
                    r.put("size", m.getLong("size"));
                    String notes = m.optString("notes", "");
                    r.put("notes", notes.length() > 2000 ? notes.substring(0, 2000) : notes);
                } else {
                    File[] old = updateDir().listFiles();
                    if (old != null) for (File f : old) f.delete();
                }
                call.resolve(r);
            } catch (SecurityException e) {
                call.reject("Adresse de mise à jour refusée.", "site");
            } catch (IllegalArgumentException | JSONException e) {
                call.reject("Manifeste de mise à jour invalide.", "invalid");
            } catch (SocketTimeoutException e) {
                call.reject("Délai dépassé.", "timeout");
            } catch (Exception e) {
                call.reject("Réseau indisponible.", "network");
            }
        });
    }

    /**
     * Télécharge la version annoncée (relue ici, jamais reçue du JS), la vérifie, puis ouvre l'installateur Android.
     * 30 s sans données ou 15 min au total : abandon. Un APK déjà téléchargé et intact n'est pas retéléchargé.
     */
    @PluginMethod
    public void updateInstall(PluginCall call) {
        if (!updating.compareAndSet(false, true)) { call.reject("Mise à jour déjà en cours.", "busy"); return; }
        pool.execute(() -> {
            File dir = updateDir();
            File apk = new File(dir, "ecampus.apk");
            File part = new File(dir, "ecampus.apk.part");
            AtomicReference<HttpURLConnection> cur = new AtomicReference<>();
            AtomicBoolean expired = new AtomicBoolean(false);
            ScheduledFuture<?> guard = null;
            try {
                Release release = fetchRelease(call.getString("channel"));
                if (release == null || release.manifest.getInt("versionCode") <= BuildConfig.VERSION_CODE) { call.reject("Pas de nouvelle version.", "none"); return; }
                JSONObject m = release.manifest;
                String sha = m.getString("sha256");
                long size = m.getLong("size");
                if (!(apk.isFile() && sha.equals(sha256(apk)))) {
                    apk.delete();
                    if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("dossier");
                    guard = watchdog.schedule(() -> { expired.set(true); HttpURLConnection c = cur.get(); if (c != null) c.disconnect(); }, 15, TimeUnit.MINUTES);
                    HttpURLConnection c = openUpdate(release.base + m.getString("apk"), 30000, cur);
                    if (c.getResponseCode() != 200) { call.reject("APK indisponible (HTTP " + c.getResponseCode() + ").", "http"); return; }
                    MessageDigest md = MessageDigest.getInstance("SHA-256");
                    long got = 0;
                    try (InputStream in = c.getInputStream(); FileOutputStream out = new FileOutputStream(part)) {
                        byte[] buf = new byte[65536];
                        for (int n; (n = in.read(buf)) > 0; ) {
                            got += n;
                            if (got > size) throw new IllegalArgumentException("taille");
                            md.update(buf, 0, n);
                            out.write(buf, 0, n);
                        }
                        out.getFD().sync();
                    }
                    if (got != size || !sha.equals(hex(md.digest()))) { part.delete(); call.reject("APK altéré (empreinte différente).", "hash"); return; }
                    if (!part.renameTo(apk)) throw new IllegalStateException("renommage");
                }
                try {
                    verifyArchive(apk, m.getInt("versionCode"));
                } catch (SecurityException e) {
                    apk.delete();
                    call.reject("APK refusé (" + e.getMessage() + ").", "rejected");
                    return;
                }
                if (!getContext().getPackageManager().canRequestPackageInstalls()) {
                    Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                    getActivity().runOnUiThread(() -> { try { getActivity().startActivity(s); } catch (Exception ignored) { } });
                    call.reject("Autorise « Installer des applis inconnues » pour eCampus, puis relance la mise à jour.", "permission");
                    return;
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent i = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().runOnUiThread(() -> {
                    try { getActivity().startActivity(i); call.resolve(); } catch (Exception e) { call.reject("Installateur introuvable.", "noapp"); }
                });
            } catch (SecurityException e) {
                part.delete();
                call.reject("Adresse de mise à jour refusée.", "site");
            } catch (IllegalArgumentException | JSONException e) {
                part.delete();
                call.reject("Manifeste ou APK invalide.", "invalid");
            } catch (SocketTimeoutException e) {
                part.delete();
                call.reject("Délai dépassé.", "timeout");
            } catch (Exception e) {
                part.delete();
                call.reject(expired.get() ? "Délai dépassé." : "Téléchargement interrompu.", expired.get() ? "timeout" : "network");
            } finally {
                if (guard != null) guard.cancel(false);
                HttpURLConnection c = cur.get();
                if (c != null) c.disconnect();
                updating.set(false);
            }
        });
    }

    private static void append(StringBuilder sb, String k, String v) {
        if (sb.length() > 0) sb.append('&');
        sb.append(urlEncode(k)).append('=').append(urlEncode(v));
    }

    /** Forme à nom de jeu de caractères : URLEncoder.encode(String, Charset) n'existe qu'à partir d'Android 13. */
    private static String urlEncode(String s) {
        try {
            return URLEncoder.encode(s, "UTF-8");
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException(e); // UTF-8 est toujours disponible
        }
    }

    /** POST avec délai global : un réseau qui répond goutte à goutte est coupé au bout de `timeout` ms au total. */
    private void post(PluginCall call, String address, byte[] body, int timeout) {
        HttpURLConnection conn = null;
        AtomicBoolean expired = new AtomicBoolean(false);
        ScheduledFuture<?> guard = null;
        try {
            conn = (HttpURLConnection) new URL(address).openConnection();
            final HttpURLConnection c = conn;
            guard = watchdog.schedule(() -> { expired.set(true); c.disconnect(); }, timeout, TimeUnit.MILLISECONDS);
            conn.setConnectTimeout(Math.min(timeout, 10000));
            conn.setReadTimeout(timeout);
            conn.setInstanceFollowRedirects(false);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            conn.setFixedLengthStreamingMode(body.length);
            try (OutputStream out = conn.getOutputStream()) { out.write(body); }
            int status = conn.getResponseCode();
            String text;
            try (InputStream in = status >= 400 ? conn.getErrorStream() : conn.getInputStream()) { text = read(in); }
            JSObject r = new JSObject();
            r.put("status", status);
            r.put("body", text);
            call.resolve(r);
        } catch (SocketTimeoutException e) {
            call.reject("Délai dépassé.", "timeout");
        } catch (Exception e) {
            call.reject(expired.get() ? "Délai dépassé." : "Réseau indisponible.", expired.get() ? "timeout" : "network");
        } finally {
            if (guard != null) guard.cancel(false);
            if (conn != null) conn.disconnect();
        }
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
}
