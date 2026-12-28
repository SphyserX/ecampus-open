package io.github.sphyserx.ecampus;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.security.SecureRandom;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONObject;

/**
 * Page de connexion d'eCampus dans une WebView dédiée. L'utilisateur tape son mot de passe sur le vrai site ; l'activité
 * attend la redirection finale vers moodlemobile://token=…, l'intercepte ici (le schéma n'est pas déclaré dans le manifeste,
 * pour ne pas entrer en conflit avec l'appli Moodle officielle) et la rend à l'appli. Cookies et stockage de la WebView sont
 * effacés en sortant.
 *
 * Avec EXTRA_KEEP (case « Garder mes identifiants »), un script lit l'identifiant et le mot de passe du formulaire au moment
 * où il est envoyé, avec l'hôte de la page. Ils ne sont gardés (chiffrés, voir Credentials) que si la connexion aboutit.
 * Sans cette case, aucun champ n'est lu et aucun script n'est injecté.
 */
public class LoginActivity extends AppCompatActivity {
    static final String EXTRA_URL = "url";
    static final String EXTRA_KEEP = "keep";
    private WebView web;
    private TextView where;
    private boolean done = false;
    private boolean keep = false;
    // Jeton à usage unique par page où le script est injecté, associé à l'hôte de cette page : un envoi n'est accepté que
    // depuis une page où l'appli a elle-même posé le script, et l'hôte retenu est celui que l'appli a vu, pas celui annoncé.
    private final Map<String, String> nonces = new ConcurrentHashMap<>();
    private volatile String capUser, capPassword, capHost;
    private String idp;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        String start = getIntent().getStringExtra(EXTRA_URL);
        if (start == null) { finishWith(null); return; }
        keep = getIntent().getBooleanExtra(EXTRA_KEEP, false);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.rgb(13, 15, 19));

        LinearLayout bar = new LinearLayout(this);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setGravity(Gravity.CENTER_VERTICAL);
        bar.setPadding(dp(12), dp(6), dp(4), dp(6));
        where = new TextView(this);
        where.setTextColor(Color.WHITE);
        where.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        where.setSingleLine(true);
        bar.addView(where, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        Button cancel = new Button(this);
        cancel.setText("Annuler");
        cancel.setMinHeight(dp(48));
        cancel.setOnClickListener(v -> finishWith(null));
        bar.addView(cancel);
        root.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); // les pages SAML de l'université s'envoient par script
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        if (keep) web.addJavascriptInterface(new Capture(), "ecampusKeep");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request.isForMainFrame()) noteIdp(request.getUrl().toString());
                return handle(request.getUrl());
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (url != null && url.startsWith("moodlemobile://")) { finishWith(url); return; }
                Uri u = Uri.parse(url);
                show(u);
                noteIdp(url);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (keep && url != null) armCapture(view, Uri.parse(url));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                // Certaines versions de la WebView signalent la redirection finale comme une erreur de schéma inconnu.
                if (request.isForMainFrame() && "moodlemobile".equals(request.getUrl().getScheme())) finishWith(request.getUrl().toString());
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                // Moteur de la page arrêté (manque de mémoire) : la WebView est inutilisable, la connexion est annulée.
                ((ViewGroup) view.getParent()).removeView(view);
                view.destroy();
                web = null;
                finishWith(null);
                return true;
            }
        });
        LinearLayout.LayoutParams fill = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f);
        root.addView(web, fill);
        setContentView(root);

        ViewCompat.setOnApplyWindowInsetsListener(root, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack(); else finishWith(null);
            }
        });

        // Session neuve à chaque connexion : aucun cookie d'une connexion précédente.
        CookieManager.getInstance().removeAllCookies(ok -> web.loadUrl(start));
    }

    /** true : la navigation est arrêtée ici. Seuls http(s) se chargent ; moodlemobile:// termine la connexion. */
    private boolean handle(Uri uri) {
        String scheme = uri.getScheme();
        if ("moodlemobile".equals(scheme)) { finishWith(uri.toString()); return true; }
        return !("https".equals(scheme) || "http".equals(scheme));
    }

    /** Choix de l'établissement sur eCampus (lien vers /auth/…) : rejoué tel quel par la reconnexion automatique. */
    private void noteIdp(String url) {
        if (idp == null && url != null && url.startsWith(BuildConfig.ECAMPUS_URL + "/auth/") && !url.contains("/sp/")) idp = url;
    }

    /** Pose le script de capture sur une page HTTPS (HTTP permis dans l'APK de test) qui contient un mot de passe. */
    private void armCapture(WebView view, Uri uri) {
        String scheme = uri.getScheme();
        if (uri.getHost() == null || !("https".equals(scheme) || (BuildConfig.DEBUG && "http".equals(scheme)))) return;
        byte[] raw = new byte[16];
        new SecureRandom().nextBytes(raw);
        StringBuilder nonce = new StringBuilder();
        for (byte b : raw) nonce.append(String.format("%02x", b));
        nonces.put(nonce.toString(), uri.getAuthority());
        view.evaluateJavascript("(function(n){if(window.__ecampusKeep)return;window.__ecampusKeep=1;"
            + "document.addEventListener('submit',function(e){var f=e.target,p=f&&f.querySelector('input[type=password]');"
            + "if(!p||!p.value)return;var u=f.querySelector('input[name=username],input[autocomplete=username],input[type=email],input[type=text]');"
            + "ecampusKeep.put(n,u?u.value:'',p.value);},true);})(" + JSONObject.quote(nonce.toString()) + ")", null);
    }

    /** Pont appelé par le script de capture : seulement des valeurs entrantes, rien n'est jamais rendu à la page. */
    private final class Capture {
        @JavascriptInterface
        public void put(String nonce, String user, String password) {
            String host = nonce == null ? null : nonces.get(nonce);
            if (host == null || user == null || password == null || user.trim().isEmpty() || password.isEmpty()) return;
            capUser = user.trim();
            capPassword = password;
            capHost = host;
        }
    }

    private void show(Uri uri) {
        if (where == null || uri == null || uri.getHost() == null) return;
        where.setText(("https".equals(uri.getScheme()) ? "Connexion sécurisée · " : "NON SÉCURISÉ · ") + uri.getHost());
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private void finishWith(String url) {
        if (done) return;
        done = true;
        if (url != null) setResult(Activity.RESULT_OK, new Intent().putExtra(EXTRA_URL, url));
        else setResult(Activity.RESULT_CANCELED);
        // Connexion aboutie avec la case cochée : les derniers identifiants envoyés sont ceux qui ont été acceptés.
        if (url != null && keep && capUser != null && capPassword != null && capHost != null) {
            try { Credentials.save(this, capUser, capPassword, capHost, idp); } catch (Exception ignored) { /* reste sans identifiants */ }
        }
        capUser = null; capPassword = null; nonces.clear();
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        // Stockage des pages de connexion effacé, origine par origine : deleteAllData() viderait aussi celui de l'appli
        // (https://localhost : thème choisi, date de la dernière recherche de mise à jour).
        WebStorage.getInstance().getOrigins(origins -> {
            if (origins == null) return;
            for (Object o : origins.keySet()) {
                String origin = String.valueOf(o);
                if (!origin.startsWith("https://localhost")) WebStorage.getInstance().deleteOrigin(origin);
            }
        });
        if (web != null) { web.stopLoading(); web.clearCache(true); web.clearHistory(); }
        finish();
    }

    @Override
    protected void onDestroy() {
        if (web != null) { web.destroy(); web = null; }
        super.onDestroy();
    }
}
