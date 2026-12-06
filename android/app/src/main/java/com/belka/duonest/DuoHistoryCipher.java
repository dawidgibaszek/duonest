package com.belka.duonest;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

final class DuoHistoryCipher {
    private static final SecureRandom RANDOM = new SecureRandom();

    record Envelope(byte[] nonce, byte[] ciphertext) {}

    private DuoHistoryCipher() {}

    static byte[] random(int size) {
        byte[] bytes = new byte[size];
        RANDOM.nextBytes(bytes);
        return bytes;
    }

    static Envelope seal(byte[] plaintext, byte[] key, String uid, String tripId, String keyId) throws GeneralSecurityException {
        return seal(plaintext, key, historyContext(uid, tripId, keyId));
    }

    static Envelope seal(byte[] plaintext, byte[] key, String context) throws GeneralSecurityException {
        byte[] nonce = random(12);
        Cipher cipher = cipher(Cipher.ENCRYPT_MODE, key, nonce, context);
        return new Envelope(nonce, cipher.doFinal(plaintext));
    }

    static byte[] open(Envelope envelope, byte[] key, String uid, String tripId, String keyId) throws GeneralSecurityException {
        return open(envelope, key, historyContext(uid, tripId, keyId));
    }

    static byte[] open(Envelope envelope, byte[] key, String context) throws GeneralSecurityException {
        return cipher(Cipher.DECRYPT_MODE, key, envelope.nonce(), context).doFinal(envelope.ciphertext());
    }

    private static String historyContext(String uid, String tripId, String keyId) {
        return "duonest.location.history.v2|" + uid + "|" + tripId + "|" + keyId + "|owner";
    }

    private static Cipher cipher(int operation, byte[] key, byte[] nonce, String context)
        throws GeneralSecurityException {
        if (key.length != 32 || nonce.length != 12) throw new GeneralSecurityException("Invalid history encryption parameters");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(operation, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        cipher.updateAAD(context.getBytes(StandardCharsets.UTF_8));
        return cipher;
    }
}
