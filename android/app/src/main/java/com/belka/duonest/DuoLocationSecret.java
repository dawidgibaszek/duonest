package com.belka.duonest;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class DuoLocationSecret {
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "duonest-location-device-secret";
    private static final String ALGORITHM = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;

    private DuoLocationSecret() {}

    private static synchronized SecretKey key(boolean create) throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        SecretKey key = (SecretKey) store.getKey(ALIAS, null);
        if (key != null || !create) return key;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .build());
        return generator.generateKey();
    }

    static String encrypt(String grant, String uid, String secret) throws GeneralSecurityException, IOException {
        Cipher cipher = Cipher.getInstance(ALGORITHM);
        cipher.init(Cipher.ENCRYPT_MODE, key(true));
        bind(cipher, grant, uid);
        byte[] ciphertext = cipher.doFinal(secret.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        byte[] stored = new byte[iv.length + ciphertext.length];
        System.arraycopy(iv, 0, stored, 0, iv.length);
        System.arraycopy(ciphertext, 0, stored, iv.length, ciphertext.length);
        return Base64.encodeToString(stored, Base64.NO_WRAP);
    }

    static String decrypt(String grant, String uid, String stored) throws GeneralSecurityException, IOException {
        SecretKey key = key(false);
        if (key == null) return null;
        byte[] bytes = Base64.decode(stored, Base64.NO_WRAP);
        if (bytes.length <= IV_BYTES) return null;
        Cipher cipher = Cipher.getInstance(ALGORITHM);
        cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, bytes, 0, IV_BYTES));
        bind(cipher, grant, uid);
        return new String(cipher.doFinal(bytes, IV_BYTES, bytes.length - IV_BYTES), StandardCharsets.UTF_8);
    }

    private static void bind(Cipher cipher, String grant, String uid) {
        cipher.updateAAD((grant + "\n" + uid).getBytes(StandardCharsets.UTF_8));
    }
}
