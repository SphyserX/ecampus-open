package io.github.sphyserx.ecampus;

import android.annotation.SuppressLint;
import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Identifiant et mot de passe de l'établissement, gardés seulement si l'utilisateur coche « Garder mes identifiants » à la
 * connexion. Chiffrés en AES-GCM avec une clé de l'Android Keystore (distincte de celle du jeton), dans des préférences
 * privées exclues des sauvegardes. Ils servent au bulletin ScoDoc et à la reconnexion automatique, et ne sont envoyés qu'à
 * l'hôte où ils ont été tapés (`host`) ou au CAS du site des bulletins fixé à la construction (voir Scodoc).
 * Le mot de passe ne passe jamais par le JS et n'est jamais journalisé.
 */
final class Credentials {
    private static final String ALIAS = "ecampus_credentials_key";
    private static final String PREFS = "ecampus_credentials";

    /** Identifiants en clair, avec l'hôte de la page où ils ont été tapés. */
    static final class Creds {
        final String user;
        final String password;
        final String host;

        Creds(String user, String password, String host) {
            this.user = user;
            this.password = password;
            this.host = host;
        }
    }

    private Credentials() {}

    private static SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            kg.generateKey();
        }
        return ((KeyStore.SecretKeyEntry) ks.getEntry(ALIAS, null)).getSecretKey();
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String seal(String plain) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] ct = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    private static String open(String packed) throws Exception {
        String[] p = packed.split(":", 2);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
        return new String(cipher.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
    }

    /**
     * Nouveaux identifiants, tapés sur `host`. `idp` : adresse eCampus du choix de l'établissement (rejouée à la reconnexion),
     * ou null. Le blocage après un refus est effacé : ce sont peut-être d'autres identifiants.
     */
    @SuppressLint("ApplySharedPref")
    static synchronized void save(Context c, String user, String password, String host, String idp) throws Exception {
        SharedPreferences.Editor e = prefs(c).edit()
            .putString("user", seal(user))
            .putString("password", seal(password))
            .putString("host", host)
            .remove("blocked");
        if (idp != null) e.putString("idp", idp); else e.remove("idp");
        if (!e.commit()) throw new IllegalStateException("écriture refusée");
    }

    /** Identifiants en clair, ou null s'il n'y en a pas ou s'ils sont illisibles (clé perdue : ils sont alors effacés). */
    static synchronized Creds get(Context c) {
        SharedPreferences p = prefs(c);
        String u = p.getString("user", null), pw = p.getString("password", null), host = p.getString("host", null);
        if (u == null || pw == null || host == null) return null;
        try {
            return new Creds(open(u), open(pw), host);
        } catch (Exception e) {
            clear(c);
            return null;
        }
    }

    static synchronized boolean stored(Context c) {
        SharedPreferences p = prefs(c);
        return p.contains("user") && p.contains("password") && p.contains("host");
    }

    /** Identifiant seul (affiché dans les réglages), ou null. */
    static synchronized String user(Context c) {
        Creds cr = get(c);
        return cr == null ? null : cr.user;
    }

    static synchronized String idp(Context c) {
        return prefs(c).getString("idp", null);
    }

    /** Refusés une fois : plus aucun envoi (risque de verrouillage du compte) avant de nouveaux identifiants. */
    static synchronized boolean blocked(Context c) {
        return prefs(c).getBoolean("blocked", false);
    }

    @SuppressLint("ApplySharedPref")
    static synchronized void block(Context c) {
        prefs(c).edit().putBoolean("blocked", true).commit();
    }

    @SuppressLint("ApplySharedPref") // écriture immédiate : le mot de passe doit avoir disparu du disque avant la suite
    static synchronized void clear(Context c) {
        prefs(c).edit().clear().commit();
    }
}
