package io.github.sphyserx.ecampus;

import android.content.Intent;
import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    /** Appli au premier plan : la synchro en arrière-plan ne tourne pas, c'est le JS qui synchronise. */
    public static volatile boolean visible = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Avant le JS (chargé par super.onCreate) : restes d'une appli tuée en pleine opération effacés.
        Leftovers.INSTANCE.sweep(getApplicationContext());
        registerPlugin(EcampusPlugin.class);
        super.onCreate(savedInstanceState);
        // Capacitor branche les cookies de la WebView sur toutes les requêtes HttpURLConnection de l'appli, même plugin
        // désactivé. Ajoutés à ceux de Scodoc, ils envoient PHPSESSID en double et la connexion au bulletin tourne en rond.
        // Aucun appel natif n'a besoin de ces cookies.
        java.net.CookieHandler.setDefault(null);
        EdgeToEdge.enable(this);
        // APK de test seulement : inspection de la WebView par adb (diagnostic, captures d'écran).
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        Reminders.INSTANCE.channel(this);
        // Un arrêt forcé efface les alarmes de l'appli : les rappels gardés sont reprogrammés à chaque ouverture, même
        // sans réseau (une alarme déjà posée est remplacée, pas doublée).
        Reminders.INSTANCE.arm(this);
        SyncWorker.Companion.schedule(this, null);
        openRoute(getIntent());
        // Retour : la page traite d'abord (feuille ouverte, écran de détail, autre onglet) ; sinon comportement d'Android.
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView web = getBridge() == null ? null : getBridge().getWebView();
                if (web == null) { leave(); return; }
                web.evaluateJavascript("typeof ecampusBack === 'function' && ecampusBack()", (r) -> { if (!"true".equals(r)) leave(); });
            }

            private void leave() {
                setEnabled(false);
                getOnBackPressedDispatcher().onBackPressed();
                setEnabled(true);
            }
        });
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        openRoute(intent);
    }

    @Override
    public void onResume() { super.onResume(); visible = true; }

    @Override
    public void onPause() { visible = false; super.onPause(); }

    /** Notification touchée : l'écran visé (#/a/123, #/news…) s'ouvre une fois la page chargée. */
    private void openRoute(Intent intent) {
        String route = Reminders.INSTANCE.routeOf(intent);
        if (route == null || getBridge() == null) return;
        WebView web = getBridge().getWebView();
        web.postDelayed(() -> web.evaluateJavascript("location.hash = " + JSONObject.quote(route), null), 600);
    }
}
