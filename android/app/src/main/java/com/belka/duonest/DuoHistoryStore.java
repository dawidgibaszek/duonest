package com.belka.duonest;

import android.content.Context;
import android.content.pm.ApplicationInfo;
import android.util.AtomicFile;
import android.util.Base64;
import androidx.work.WorkManager;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

final class DuoHistoryStore {
    private static final String DIR = "duo-location-history";
    private static final String HISTORY_UPLOAD = "https://duonestapp.pl/api/location/history/upload";
    private static final String GRANT = "grant";
    private static final String ACTIVE_TRIP = "active-trip";
    private static final String PENDING_TRIP = "trip-";
    private static final String REVOKE = "revoke-";
    private static final String QUEUED_SHARING = "partnerScope";
    private static final int MAX_PENDING = 48;
    private static final int MAX_SAVED_PLACES_BYTES = 32 * 1024;
    private static final int MAX_CIPHERTEXT_BYTES = 120 * 1024;
    private static final int BASE64URL = Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP;
    private static Grant cachedGrant;
    private static boolean loaded;

    record OwnerKey(String value, String id) {
        static OwnerKey from(String value, String id) {
            if (value == null || !value.matches("[A-Za-z0-9_-]{43}") ||
                id == null || !id.matches("[A-Za-z0-9_-]{22}")) return null;
            return new OwnerKey(value, id);
        }
    }

    record TripSharing(DuoLocationSharing.Scope scope, String keyId) {
        static TripSharing decode(String uid, JSONObject input) {
            if (input == null || !validUid(uid) || !uid.equals(input.optString("senderUid")) ||
                !validKeyId(input.optString("keyId"))) return null;
            try {
                var scope = new DuoLocationSharing.Scope(uid, input.optString("pid"), input.optString("senderUid"),
                    input.optString("recipientUid"));
                return new TripSharing(scope, input.optString("keyId"));
            } catch (IllegalArgumentException invalidScope) {
                return null;
            }
        }

        JSONObject encode() throws JSONException {
            return new JSONObject().put("pid", scope.pid()).put("senderUid", scope.senderUid())
                .put("recipientUid", scope.recipientUid()).put("keyId", keyId);
        }
    }

    record Grant(String uid, String token, String endpoint, long expiresAt, String profile, String keyId, TripSharing tripSharing) {
        static Grant from(String uid, String token, String endpoint, Long expiresAt, String profile, String keyId) {
            return from(uid, token, endpoint, expiresAt, profile, keyId, null);
        }

        static Grant from(String uid, String token, String endpoint, Long expiresAt, String profile, String keyId, TripSharing tripSharing) {
            if (!validUid(uid) || token == null ||
                !token.matches("[A-Za-z0-9_-]{32,128}") || expiresAt == null || expiresAt <= System.currentTimeMillis() ||
                profile == null || !profile.matches("economy|balanced|precise") || endpoint == null) return null;
            URI url = URI.create(endpoint);
            if (!"https".equals(url.getScheme()) || url.getHost() == null || url.getUserInfo() != null ||
                url.getQuery() != null || url.getFragment() != null || !"/api/location/history/upload".equals(url.getPath())) return null;
            if (tripSharing != null && (!uid.equals(tripSharing.scope().uid()) || !uid.equals(tripSharing.scope().senderUid()))) {
                tripSharing = null;
            }
            return new Grant(uid, token, endpoint, expiresAt, profile, keyId, tripSharing);
        }

        static Grant decode(JSONObject obj, boolean revoke) throws JSONException {
            String keyId = revoke ? null : obj.getString("ownerKeyId");
            if (!revoke && !validKeyId(keyId)) return null;
            String uid = obj.getString("uid");
            TripSharing tripSharing = revoke ? null : TripSharing.decode(uid, obj.optJSONObject("tripSharing"));
            return from(uid, obj.getString("token"), obj.getString("endpoint"),
                obj.getLong("expiresAt"), obj.getString("profile"), keyId, tripSharing);
        }

        JSONObject encode(boolean revoke) throws JSONException {
            JSONObject result = new JSONObject().put("uid", uid).put("token", token).put("endpoint", endpoint)
                .put("expiresAt", expiresAt).put("profile", profile);
            if (!revoke) {
                result.put("ownerKeyId", keyId);
                if (tripSharing != null) result.put("tripSharing", tripSharing.encode());
            }
            return result;
        }

        boolean matches(Grant other) {
            return other != null && uid.equals(other.uid) && token.equals(other.token) && endpoint.equals(other.endpoint)
                && keyId != null && keyId.equals(other.keyId);
        }
    }

    private DuoHistoryStore() {}

    static synchronized Grant grant(Context context) {
        if (!loaded) {
            loaded = true;
            try {
                var stored = read(context, GRANT, DIR);
                cachedGrant = stored == null ? null : Grant.decode(stored, false);
            } catch (JSONException | RuntimeException ignored) {
                cachedGrant = null;
            }
        }
        if (cachedGrant == null || cachedGrant.expiresAt() <= System.currentTimeMillis() ||
            !allowedEndpoint(context, cachedGrant.endpoint())) {
            if (file(context, GRANT).exists() || cachedGrant != null) clear(context);
            return null;
        }
        return cachedGrant;
    }

    static synchronized void setGrant(Context context, Grant grant) throws IOException {
        if (!allowedEndpoint(context, grant.endpoint()) || !grant.keyId().equals(ownerKey(context, grant.uid(), false).id())) {
            throw new IOException("Invalid history configuration");
        }
        Grant old = grant(context);
        if (!grant.matches(old)) clear(context);
        try {
            write(context, GRANT, DIR, grant.encode(false));
            cachedGrant = grant;
            loaded = true;
        } catch (JSONException error) {
            throw new IOException(error);
        }
    }

    static synchronized Grant resumeGrant(Context context, String uid, Long expiresAt) {
        Grant current = grant(context);
        return current != null && expiresAt != null && current.expiresAt() == expiresAt &&
            current.uid().equals(uid) ? current : null;
    }

    static synchronized void stop(Context context, Grant expected, boolean revoke) {
        Grant current = grant(context);
        if (expected != null && !expected.matches(current)) return;
        clear(context);
        WorkManager.getInstance(context).cancelAllWorkByTag(DuoHistoryUpload.TRIP_TAG);
        if (!revoke || current == null) return;
        String id = UUID.randomUUID().toString();
        try {
            write(context, REVOKE + id, DIR, current.encode(true));
            DuoHistoryUpload.schedule(context, id, true);
        } catch (IOException | JSONException ignored) {
            // Local recording was already stopped.
        }
    }

    private static void clear(Context context) {
        cachedGrant = null;
        loaded = true;
        new AtomicFile(file(context, GRANT)).delete();
        new AtomicFile(file(context, ACTIVE_TRIP)).delete();
        for (File pending : pendingFiles(context, PENDING_TRIP)) new AtomicFile(pending).delete();
    }

    static synchronized OwnerKey ownerKey(Context context, String uid, boolean create) throws IOException {
        try {
            String name = accountFile("key-", uid);
            boolean exists = file(context, name).exists();
            JSONObject stored = read(context, name, uid, false);
            if (stored != null) {
                OwnerKey key = OwnerKey.from(stored.getString("value"), stored.getString("id"));
                if (key != null) return key;
            }
            if (exists || !create) throw new IOException("Unavailable history key");
            OwnerKey key = new OwnerKey(Base64.encodeToString(DuoHistoryCipher.random(32), BASE64URL),
                Base64.encodeToString(DuoHistoryCipher.random(16), BASE64URL));
            write(context, name, uid, new JSONObject().put("value", key.value()).put("id", key.id()));
            return key;
        } catch (JSONException error) {
            throw new IOException(error);
        }
    }

    static synchronized void restoreOwnerKey(Context context, String uid, OwnerKey key) throws IOException, JSONException {
        String name = accountFile("key-", uid);
        if (file(context, name).exists()) {
            if (ownerKey(context, uid, false).equals(key)) return;
            throw new IOException("Another history key is already installed");
        }
        write(context, name, uid, new JSONObject().put("value", key.value()).put("id", key.id()));
    }

    static synchronized String readSavedPlaces(Context context, String uid) throws IOException {
        String name = accountFile("places-", uid);
        if (!file(context, name).exists()) return "[]";
        JSONObject entry = read(context, name, uid, false);
        if (entry == null) throw new IOException("Unable to read saved places");
        try {
            return entry.getString("payload");
        } catch (JSONException error) {
            throw new IOException(error);
        }
    }

    static synchronized void writeSavedPlaces(Context context, String uid, String payload) throws IOException {
        String name = accountFile("places-", uid);
        if (payload == null || payload.length() >= MAX_SAVED_PLACES_BYTES ||
            payload.getBytes(StandardCharsets.UTF_8).length >= MAX_SAVED_PLACES_BYTES) {
            throw new IOException("Invalid saved places payload");
        }
        try {
            JSONTokener json = new JSONTokener(payload);
            if (!(json.nextValue() instanceof JSONArray) || json.nextClean() != 0) {
                throw new IOException("Invalid saved places payload");
            }
            write(context, name, uid, new JSONObject().put("payload", payload));
        } catch (JSONException error) {
            throw new IOException(error);
        }
    }

    private static String accountFile(String prefix, String uid) throws IOException {
        if (!validUid(uid)) throw new IOException("Invalid local history account");
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(uid.getBytes(StandardCharsets.UTF_8));
            return prefix + Base64.encodeToString(digest, BASE64URL);
        } catch (GeneralSecurityException error) {
            throw new IOException(error);
        }
    }

    static synchronized DuoHistoryTrip.Trip recover(Context context, Grant grant) {
        JSONObject data = read(context, ACTIVE_TRIP, grant.token());
        if (data == null) return null;
        try {
            String id = data.getString("tripId");
            if (!validId(id) || file(context, PENDING_TRIP + id).exists()) {
                new AtomicFile(file(context, ACTIVE_TRIP)).delete();
                return null;
            }
            JSONArray points = data.getJSONArray("points");
            List<DuoHistoryTrip.Point> result = new ArrayList<>();
            for (int i = 0; i < points.length(); i++) {
                JSONArray p = points.getJSONArray(i);
                result.add(new DuoHistoryTrip.Point(p.getLong(0), p.getDouble(1), p.getDouble(2),
                    p.getDouble(3), p.getString(4), p.getDouble(5)));
            }
            return new DuoHistoryTrip.Trip(id, result);
        } catch (JSONException ignored) {
            new AtomicFile(file(context, ACTIVE_TRIP)).delete();
            return null;
        }
    }

    static synchronized void checkpoint(Context context, Grant grant, DuoHistoryTrip.Trip trip) throws IOException {
        if (!grant.matches(grant(context))) return;
        if (trip == null) {
            new AtomicFile(file(context, ACTIVE_TRIP)).delete();
            return;
        }
        write(context, ACTIVE_TRIP, grant.token(), encodeTrip(trip));
    }

    static synchronized boolean complete(Context context, Grant grant, DuoHistoryTrip.Trip trip, DuoHistoryTrip.Trip active) throws IOException {
        Grant current = grant(context);
        if (!grant.matches(current)) return false;
        if (trip.points().size() < 3) {
            checkpoint(context, grant, active);
            return true;
        }
        File pending = file(context, PENDING_TRIP + trip.id());
        if (!pending.exists()) write(context, pending.getName(), grant.token(), sealTrip(context, trip, current));
        checkpoint(context, grant, active);
        File[] list = pendingFiles(context, PENDING_TRIP);
        if (list.length > MAX_PENDING) {
            Arrays.sort(list, Comparator.comparingLong(File::lastModified));
            for (int i = 0; i < list.length - MAX_PENDING; i++) new AtomicFile(list[i]).delete();
        }
        DuoHistoryUpload.schedule(context, trip.id(), false);
        return true;
    }

    static synchronized void resumePending(Context context) {
        for (File pending : pendingFiles(context, PENDING_TRIP)) {
            DuoHistoryUpload.schedule(context, pending.getName().substring(PENDING_TRIP.length()), false);
        }
        for (File pending : pendingFiles(context, REVOKE)) {
            DuoHistoryUpload.schedule(context, pending.getName().substring(REVOKE.length()), true);
        }
    }

    static synchronized JSONObject upload(Context context, String id, Grant grant) {
        Grant current = grant(context);
        if (!validId(id) || !grant.matches(current)) return null;
        JSONObject body = read(context, PENDING_TRIP + id, grant.token());
        if (body == null || body.optInt("version") != 2 || body.optJSONObject("owner") == null ||
            body.has("points") || !id.equals(body.optString("tripId"))) return null;
        TripSharing queued = TripSharing.decode(current.uid(), body.optJSONObject(QUEUED_SHARING));
        body.remove(QUEUED_SHARING);
        JSONObject partner = body.optJSONObject("partner");
        if (partner == null || queued == null || !queued.equals(current.tripSharing()) ||
            !queued.keyId().equals(partner.optString("keyId")) || !DuoLocationSharing.hasSenderKey(context, queued.scope(), queued.keyId())) {
            body.remove("partner");
        }
        return body;
    }

    static synchronized Grant revocation(Context context, String id) {
        if (!validId(id)) return null;
        try {
            JSONObject stored = read(context, REVOKE + id, DIR);
            Grant revoked = stored == null ? null : Grant.decode(stored, true);
            return revoked != null && allowedEndpoint(context, revoked.endpoint()) ? revoked : null;
        } catch (JSONException | RuntimeException ignored) {
            return null;
        }
    }

    static synchronized void deleteJob(Context context, String id, boolean revoke, Grant grant) {
        if (validId(id) && (revoke || grant.matches(grant(context)))) {
            new AtomicFile(file(context, (revoke ? REVOKE : PENDING_TRIP) + id)).delete();
        }
    }

    private static JSONObject encodeTrip(DuoHistoryTrip.Trip trip) throws IOException {
        try {
            JSONArray points = new JSONArray();
            for (DuoHistoryTrip.Point point : trip.points()) {
                points.put(new JSONArray().put(point.time()).put(Math.round(point.latitude() * 1e6) / 1e6)
                    .put(Math.round(point.longitude() * 1e6) / 1e6).put(Math.round(point.accuracy() * 10) / 10.0)
                    .put(point.activity()).put(point.confidence()));
            }
            return new JSONObject().put("version", 1).put("tripId", trip.id()).put("points", points);
        } catch (JSONException error) {
            throw new IOException(error);
        }
    }

    private static JSONObject sealTrip(Context context, DuoHistoryTrip.Trip trip, Grant grant) throws IOException {
        OwnerKey key = ownerKey(context, grant.uid(), false);
        if (!grant.keyId().equals(key.id())) throw new IOException("Unknown history key");
        byte[] plaintext = encodeTrip(trip).toString().getBytes(StandardCharsets.UTF_8);
        byte[] secret = Base64.decode(key.value(), BASE64URL);
        try {
            var sealed = DuoHistoryCipher.seal(plaintext, secret, grant.uid(), trip.id(), key.id());
            var owner = new JSONObject().put("keyId", key.id())
                .put("nonce", Base64.encodeToString(sealed.nonce(), BASE64URL))
                .put("ciphertext", Base64.encodeToString(sealed.ciphertext(), BASE64URL));
            var upload = new JSONObject().put("version", 2).put("tripId", trip.id()).put("owner", owner);
            TripSharing sharing = grant.tripSharing();
            if (sharing != null) {
                try {
                    var recipient = DuoLocationSharing.seal(context, sharing.scope(), "trip", trip.id(), sharing.keyId(), plaintext);
                    upload.put("partner", recipient.json()).put(QUEUED_SHARING, sharing.encode());
                } catch (IOException | GeneralSecurityException | JSONException | RuntimeException ignored) {
                    // Finish the owner's private history when the optional partner key is unavailable.
                }
            }
            return upload;
        } catch (JSONException | GeneralSecurityException error) {
            throw new IOException(error);
        } finally {
            Arrays.fill(secret, (byte) 0);
            Arrays.fill(plaintext, (byte) 0);
        }
    }

    static String openTrip(Context context, String uid, String tripId, JSONObject owner) throws IOException {
        if (!validId(tripId) || !validUid(uid) || owner == null) throw new IOException("Invalid history envelope");
        String keyId = owner.optString("keyId", "");
        String nonce = owner.optString("nonce", "");
        String ciphertext = owner.optString("ciphertext", "");
        if (!validKeyId(keyId) || !nonce.matches("[A-Za-z0-9_-]{16}") ||
            ciphertext.length() < 23 || ciphertext.length() > MAX_CIPHERTEXT_BYTES * 4 / 3 ||
            !ciphertext.matches("[A-Za-z0-9_-]+")) throw new IOException("Invalid history envelope");
        OwnerKey key = ownerKey(context, uid, false);
        if (!keyId.equals(key.id())) throw new IOException("History key unavailable");
        byte[] secret = Base64.decode(key.value(), BASE64URL);
        try {
            var sealed = new DuoHistoryCipher.Envelope(Base64.decode(nonce, BASE64URL), Base64.decode(ciphertext, BASE64URL));
            if (sealed.ciphertext().length > MAX_CIPHERTEXT_BYTES) throw new IOException("History envelope too large");
            byte[] plaintext = DuoHistoryCipher.open(sealed, secret, uid, tripId, keyId);
            try {
                return new String(plaintext, StandardCharsets.UTF_8);
            } finally {
                Arrays.fill(plaintext, (byte) 0);
            }
        } catch (IllegalArgumentException | GeneralSecurityException error) {
            throw new IOException(error);
        } finally {
            Arrays.fill(secret, (byte) 0);
        }
    }

    static boolean validKeyId(String id) {
        return id != null && id.matches("[A-Za-z0-9_-]{22}");
    }

    static boolean allowedEndpoint(Context context, String endpoint) {
        return HISTORY_UPLOAD.equals(endpoint) ||
            (context.getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    private static boolean validUid(String uid) {
        return uid != null && uid.matches("[A-Za-z0-9_-]{1,128}");
    }

    private static boolean validId(String id) {
        return id != null && id.matches("[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}");
    }

    private static File file(Context context, String name) {
        return new File(new File(context.getNoBackupFilesDir(), DIR), name);
    }

    private static File[] pendingFiles(Context context, String prefix) {
        File[] matches = file(context, GRANT).getParentFile().listFiles((dir, name) ->
            name.startsWith(prefix) && validId(name.substring(prefix.length())));
        return matches == null ? new File[0] : matches;
    }

    private static JSONObject read(Context context, String name, String binding) {
        return read(context, name, binding, true);
    }

    private static JSONObject read(Context context, String name, String binding, boolean deleteCorrupt) {
        File path = file(context, name);
        if (!path.exists()) return null;
        AtomicFile file = new AtomicFile(path);
        try {
            String sealed = new String(file.readFully(), StandardCharsets.US_ASCII);
            String cleartext = DuoLocationSecret.decrypt(DIR + "/" + name, binding, sealed);
            return cleartext == null ? null : new JSONObject(cleartext);
        } catch (IOException | GeneralSecurityException | JSONException | RuntimeException ignored) {
            if (deleteCorrupt) file.delete();
            return null;
        }
    }

    private static void write(Context context, String name, String binding, JSONObject body) throws IOException {
        AtomicFile file = new AtomicFile(file(context, name));
        FileOutputStream output = null;
        try {
            String sealed = DuoLocationSecret.encrypt(DIR + "/" + name, binding, body.toString());
            output = file.startWrite();
            output.write(sealed.getBytes(StandardCharsets.US_ASCII));
            file.finishWrite(output);
        } catch (GeneralSecurityException | RuntimeException error) {
            if (output != null) file.failWrite(output);
            throw new IOException(error);
        } catch (IOException error) {
            if (output != null) file.failWrite(output);
            throw error;
        }
    }
}
