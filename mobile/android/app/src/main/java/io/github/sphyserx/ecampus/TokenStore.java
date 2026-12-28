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
 * Jeton eCampus chiffré en AES-GCM avec une clé de l'Android Keystore (la clé ne quitte jamais le matériel sécurisé).
 * Le texte chiffré est rangé dans des préférences privées, exclues des sauvegardes Android. Le site lié au jeton est gardé
 * avec lui : le jeton n'est jamais envoyé ailleurs. Rien n'est jamais journalisé.
 */
final class TokenStore {
    private static final String ALIAS = "ecampus_token_key";
    private static final String PREFS = "ecampus_secure";

    private TokenStore() {}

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

    static synchronized void save(Context c, String token, String site) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] ct = cipher.doFinal(token.getBytes(StandardCharsets.UTF_8));
        String packed = Base64.encodeToString(cipher.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
        if (!prefs(c).edit().putString("token", packed).putString("site", site).commit()) throw new IllegalStateException("écriture refusée");
    }

    /** Jeton en clair, ou null s'il n'y en a pas ou s'il est illisible (clé perdue : il est alors effacé). */
    static synchronized String token(Context c) {
        String packed = prefs(c).getString("token", null);
        if (packed == null) return null;
        try {
            String[] p = packed.split(":", 2);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            return new String(cipher.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            clear(c);
            return null;
        }
    }

    static synchronized String site(Context c) {
        return prefs(c).getString("site", null);
    }

    @SuppressLint("ApplySharedPref") // écriture immédiate : le jeton doit avoir disparu du disque avant la suite de la déconnexion
    static synchronized void clear(Context c) {
        prefs(c).edit().clear().commit();
    }
}
