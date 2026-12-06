package com.belka.duonest;

import android.content.Context;
import android.util.AtomicFile;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Arrays;
import org.json.JSONException;
import org.json.JSONObject;

final class DuoLocationSharing {
    private static final String DIRECTORY = "duo-location-sharing";
    private static final String CONTEXT = "duonest.location.share.v1";
    private static final int BASE64URL = Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP;
    private static final int MAX_CIPHERTEXT_BYTES = 120 * 1024;
    private static final int TAG_BYTES = 16;

    record Scope(String uid, String pid, String senderUid, String recipientUid) {
        Scope {
            if (!validIdentifier(uid) || !validIdentifier(pid) || !validIdentifier(senderUid) || !validIdentifier(recipientUid) ||
                senderUid.equals(recipientUid) || !uid.equals(senderUid) && !uid.equals(recipientUid)) {
                throw new IllegalArgumentException("Invalid sharing scope");
            }
        }

        private String pairDirection() {
            return pid + "|" + senderUid + "|" + recipientUid;
        }

        private String localBinding(String keyId) {
            return uid + "|" + pairDirection() + "|" + keyId;
        }

        private String envelopeBinding(String kind, String id, String keyId) {
            if (!("fix".equals(kind) || "trip".equals(kind) || "recovery".equals(kind)) || id == null ||
                !id.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}")) {
                throw new IllegalArgumentException("Invalid sharing message");
            }
            return CONTEXT + "|" + pairDirection() + "|" + kind + "|" + id + "|" + keyId;
        }

        private void requireSender() {
            if (!uid.equals(senderUid)) throw new IllegalArgumentException("Sender required");
        }

        private void requireRecipient() {
            if (!uid.equals(recipientUid)) throw new IllegalArgumentException("Recipient required");
        }
    }

    record Transfer(String keyId, String transferCode) {}
    record Envelope(String keyId, String nonce, String ciphertext) {
        JSONObject json() throws JSONException {
            return new JSONObject().put("keyId", keyId).put("nonce", nonce).put("ciphertext", ciphertext);
        }
    }

    private DuoLocationSharing() {}

    static synchronized Transfer create(Context context, Scope scope) throws IOException, GeneralSecurityException {
        scope.requireSender();
        byte[] key = DuoHistoryCipher.random(32);
        try {
            String id = keyId(key);
            save(context, scope, id, key);
            return new Transfer(id, encode(key));
        } finally {
            Arrays.fill(key, (byte) 0);
        }
    }

    static synchronized void importKey(Context context, Scope scope, String id, String transferCode)
        throws IOException, GeneralSecurityException {
        scope.requireRecipient();
        byte[] key = decode(transferCode, 32, 32);
        try {
            byte[] expected = decode(id, 16, 16);
            byte[] actual = Arrays.copyOf(digest(key), 16);
            if (!MessageDigest.isEqual(actual, expected)) throw new GeneralSecurityException("Sharing key does not match");
            save(context, scope, id, key);
        } finally {
            Arrays.fill(key, (byte) 0);
        }
    }

    static Envelope seal(Context context, Scope scope, String kind, String id, String keyId, String payload)
        throws IOException, GeneralSecurityException {
        if (payload == null || payload.isEmpty() || payload.length() > MAX_CIPHERTEXT_BYTES - TAG_BYTES) {
            throw new IllegalArgumentException("Invalid sharing payload");
        }
        byte[] plaintext = payload.getBytes(StandardCharsets.UTF_8);
        try {
            return seal(context, scope, kind, id, keyId, plaintext);
        } finally {
            Arrays.fill(plaintext, (byte) 0);
        }
    }

    static synchronized Envelope seal(Context context, Scope scope, String kind, String id, String keyId, byte[] payload)
        throws IOException, GeneralSecurityException {
        scope.requireSender();
        if (payload.length == 0 || payload.length > MAX_CIPHERTEXT_BYTES - TAG_BYTES) {
            throw new IllegalArgumentException("Invalid sharing payload");
        }
        String binding = scope.envelopeBinding(kind, id, keyId);
        byte[] key = load(context, scope, keyId);
        try {
            var sealed = DuoHistoryCipher.seal(payload, key, binding);
            return new Envelope(keyId, encode(sealed.nonce()), encode(sealed.ciphertext()));
        } finally {
            Arrays.fill(key, (byte) 0);
        }
    }

    static synchronized String open(Context context, Scope scope, String kind, String id, JSONObject envelope)
        throws IOException, GeneralSecurityException, JSONException {
        scope.requireRecipient();
        if (envelope == null) throw new IllegalArgumentException("Missing sharing envelope");
        String keyId = envelope.getString("keyId");
        String binding = scope.envelopeBinding(kind, id, keyId);
        var sealed = new DuoHistoryCipher.Envelope(
            decode(envelope.getString("nonce"), 12, 12),
            decode(envelope.getString("ciphertext"), TAG_BYTES + 1, MAX_CIPHERTEXT_BYTES));
        byte[] key = load(context, scope, keyId);
        try {
            byte[] plaintext = DuoHistoryCipher.open(sealed, key, binding);
            try {
                return new String(plaintext, StandardCharsets.UTF_8);
            } finally {
                Arrays.fill(plaintext, (byte) 0);
            }
        } finally {
            Arrays.fill(key, (byte) 0);
        }
    }

    static synchronized void remove(Context context, String uid, String pid) throws IOException, GeneralSecurityException {
        File directory = pairDirectory(context, uid, pid);
        File[] entries = directory.listFiles();
        if (entries == null) return;
        for (File entry : entries) {
            if (!entry.isFile() || !entry.delete()) throw new IOException("Unable to remove sharing keys");
        }
        if (!directory.delete()) throw new IOException("Unable to remove sharing key directory");
    }

    static synchronized void removeKey(Context context, Scope scope, String id) throws IOException, GeneralSecurityException {
        decode(id, 16, 16);
        AtomicFile file = keyFile(context, scope, scope.localBinding(id));
        file.delete();
        if (file.getBaseFile().exists()) throw new IOException("Unable to remove sharing key");
    }

    static synchronized boolean hasSenderKey(Context context, Scope scope, String id) {
        try {
            scope.requireSender();
            byte[] key = load(context, scope, id);
            Arrays.fill(key, (byte) 0);
            return true;
        } catch (IOException | GeneralSecurityException | RuntimeException unavailable) {
            return false;
        }
    }

    private static void save(Context context, Scope scope, String id, byte[] key) throws IOException, GeneralSecurityException {
        String binding = scope.localBinding(id);
        AtomicFile file = keyFile(context, scope, binding);
        String sealed = DuoLocationSecret.encrypt(CONTEXT, binding, encode(key));
        FileOutputStream out = file.startWrite();
        try {
            out.write(sealed.getBytes(StandardCharsets.US_ASCII));
            file.finishWrite(out);
        } catch (IOException | RuntimeException error) {
            file.failWrite(out);
            throw error;
        }
    }

    private static byte[] load(Context context, Scope scope, String id) throws IOException, GeneralSecurityException {
        decode(id, 16, 16);
        String binding = scope.localBinding(id);
        String sealed = new String(keyFile(context, scope, binding).readFully(), StandardCharsets.US_ASCII);
        String transfer = DuoLocationSecret.decrypt(CONTEXT, binding, sealed);
        return decode(transfer, 32, 32);
    }

    private static AtomicFile keyFile(Context context, Scope scope, String binding) throws GeneralSecurityException {
        String name = encode(digest(binding.getBytes(StandardCharsets.UTF_8)));
        return new AtomicFile(new File(pairDirectory(context, scope.uid(), scope.pid()), name));
    }

    private static File pairDirectory(Context context, String uid, String pid) throws GeneralSecurityException {
        if (!validIdentifier(uid) || !validIdentifier(pid)) throw new IllegalArgumentException("Invalid sharing scope");
        String pairing = encode(digest((uid + "|" + pid).getBytes(StandardCharsets.UTF_8)));
        return new File(new File(context.getNoBackupFilesDir(), DIRECTORY), pairing);
    }

    private static boolean validIdentifier(String value) {
        return value != null && value.matches("[A-Za-z0-9_-]{1,128}");
    }

    private static String keyId(byte[] key) throws GeneralSecurityException {
        return encode(Arrays.copyOf(digest(key), 16));
    }

    private static byte[] digest(byte[] data) throws GeneralSecurityException {
        return MessageDigest.getInstance("SHA-256").digest(data);
    }

    private static String encode(byte[] bytes) {
        return Base64.encodeToString(bytes, BASE64URL);
    }

    private static byte[] decode(String value, int min, int max) {
        if (value == null || value.length() > (max * 4 + 2) / 3 || !value.matches("[A-Za-z0-9_-]+")) {
            throw new IllegalArgumentException("Invalid base64url");
        }
        byte[] decoded = Base64.decode(value, BASE64URL);
        if (decoded.length < min || decoded.length > max || !encode(decoded).equals(value)) {
            Arrays.fill(decoded, (byte) 0);
            throw new IllegalArgumentException("Invalid base64url");
        }
        return decoded;
    }
}
