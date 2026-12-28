package io.github.sphyserx.ecampus;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import org.json.JSONObject;

/**
 * Reconnexion automatique : rejoue la connexion de LoginActivity dans une WebView invisible, avec les identifiants gardés.
 * launch.php, choix de l'établissement retenu à la connexion, formulaire du CAS rempli et envoyé, puis retour
 * moodlemobile://token=… rendu au JS, qui en vérifie la signature comme pour une connexion normale.
 *
 * Le mot de passe n'est posé que dans une page de l'hôte où il a été tapé, et une seule fois : si le formulaire revient,
 * c'est un refus, les identifiants sont bloqués (pas de verrouillage du compte à force d'essais). La page de consentement
 * est validée comme à la connexion. Toute autre page inattendue (maintenance) arrête l'essai au délai : l'utilisateur se reconnecte alors lui-même.
 * Codes d'échec : nocreds, blocked, refused, host, idp, timeout, crash.
 */
final class Renewer {
    interface Done {
        void ok(String url);

        void fail(String code);
    }

    private static final long TIMEOUT_MS = 45000;
    private final Activity activity;
    private final Credentials.Creds creds;
    private final String idp;
    private final Done done;
    private final Handler main = new Handler(Looper.getMainLooper());
    private WebView web;
    private boolean finished = false;
    private boolean submitted = false;
    private boolean idpUsed = false;
    private boolean consented = false;

    private Renewer(Activity activity, Credentials.Creds creds, String idp, Done done) {
        this.activity = activity;
        this.creds = creds;
        this.idp = idp;
        this.done = done;
    }

    /** À appeler sur le fil principal. `launch` a déjà été contrôlée (launch.php de l'eCampus de cette appli). */
    static void start(Activity activity, String launch, Done done) {
        if (Credentials.blocked(activity)) { done.fail("blocked"); return; }
        Credentials.Creds c = Credentials.get(activity);
        if (c == null) { done.fail("nocreds"); return; }
        new Renewer(activity, c, Credentials.idp(activity), done).run(launch);
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void run(String launch) {
        web = new WebView(activity);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true); // les pages SAML de l'université s'envoient par script
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if ("moodlemobile".equals(u.getScheme())) { finish(u.toString(), null); return true; }
                return !("https".equals(u.getScheme()) || "http".equals(u.getScheme()));
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (url != null && url.startsWith("moodlemobile://")) finish(url, null);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, android.webkit.WebResourceError error) {
                if (request.isForMainFrame() && "moodlemobile".equals(request.getUrl().getScheme())) finish(request.getUrl().toString(), null);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (url != null) step(Uri.parse(url));
            }

            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                finish(null, "crash");
                return true;
            }
        });
        // Attachée à l'écran, invisible et d'un pixel : les pages se chargent et leurs scripts tournent comme à l'écran.
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(1, 1);
        web.setVisibility(View.INVISIBLE);
        ((ViewGroup) activity.findViewById(android.R.id.content)).addView(web, lp);
        main.postDelayed(() -> finish(null, "timeout"), TIMEOUT_MS);
        CookieManager.getInstance().removeAllCookies(ok -> { if (!finished) web.loadUrl(launch); });
    }

    private void step(Uri u) {
        if (finished || u.getHost() == null) return;
        String page = u.getScheme() + "://" + u.getAuthority() + u.getPath();
        // Page de connexion d'eCampus : le lien de l'établissement choisi à la connexion, une seule fois.
        if (page.equals(BuildConfig.ECAMPUS_URL + "/login/index.php")) {
            if (idp == null || idpUsed || !idp.startsWith(BuildConfig.ECAMPUS_URL + "/auth/")) { finish(null, "idp"); return; }
            idpUsed = true;
            web.loadUrl(idp);
            return;
        }
        // Page de consentement de l'établissement (Shibboleth), montrée à chaque connexion : l'utilisateur l'a acceptée en se
        // connectant lui-même. Validée une seule fois, après l'envoi du mot de passe, sans mémoriser le choix.
        boolean safe = "https".equals(u.getScheme()) || BuildConfig.DEBUG;
        if (submitted && !consented && safe) {
            web.evaluateJavascript("(function(){var ok=document.querySelector('[name=_eventId_proceed]');"
                + "if(!ok||!document.querySelector('[name=_shib_idp_consentIds],[name=_shib_idp_consentOptions]'))return false;"
                + "var o=document.querySelector('[name=_shib_idp_consentOptions][value=_shib_idp_doNotRememberConsent]');"
                + "if(o)o.checked=true;ok.click();return true;})()", done -> { if ("true".equals(done)) consented = true; });
        }
        // Formulaire avec mot de passe : rempli seulement sur l'hôte où les identifiants ont été tapés.
        web.evaluateJavascript("!!document.querySelector('form input[type=password]')", has -> {
            if (finished || !"true".equals(has)) return;
            boolean secure = "https".equals(u.getScheme()) || (BuildConfig.DEBUG && "http".equals(u.getScheme()));
            if (!secure || !creds.host.equals(u.getAuthority())) { finish(null, "host"); return; }
            if (submitted) { Credentials.block(activity); finish(null, "refused"); return; }
            submitted = true;
            // Évènement « input » après chaque valeur : le CAS de l'UVSQ laisse son bouton désactivé tant qu'il n'en reçoit pas.
            web.evaluateJavascript("(function(u,p){function set(e,v){e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));}"
                + "var pw=document.querySelector('form input[type=password]'),f=pw.form;"
                + "var us=f.querySelector('input[name=username],input[autocomplete=username],input[type=email],input[type=text]');"
                + "if(us)set(us,u);set(pw,p);var b=f.querySelector('[type=submit]');if(b)b.click();else f.submit();})("
                + JSONObject.quote(creds.user) + "," + JSONObject.quote(creds.password) + ")", null);
        });
    }

    private void finish(String url, String code) {
        if (finished) return;
        finished = true;
        main.removeCallbacksAndMessages(null);
        if (web != null) {
            web.stopLoading();
            ViewGroup parent = (ViewGroup) web.getParent();
            if (parent != null) parent.removeView(web);
            web.destroy();
            web = null;
        }
        CookieManager.getInstance().removeAllCookies(null);
        CookieManager.getInstance().flush();
        // Pas de WebStorage.deleteAllData() : il viderait aussi le stockage de l'appli (thème choisi).
        if (url != null) done.ok(url); else done.fail(code);
    }
}
