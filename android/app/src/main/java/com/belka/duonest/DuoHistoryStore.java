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
import java.util.List;
import java.util.UUID;
import javax.crypto.AEADBadTagException;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

final class DuoHistoryStore {
    private static final String DIR = "duo-location-history";
    private static final String HISTORY_UPLOAD = "https://duonestapp.pl/api/location/history/upload";
    private static final String GRANT = "grant-v3";
    private static final String ACTIVE_TRIP = "active-trip-v3";
    private static final String PENDING_TRIP = "trip-v3-";
    private static final String REVOKE = "revoke-v3-";
    private static final int MAX_PENDING = 48;
    private static final int MAX_SAVED_PLACES_BYTES = 32 * 1024;
    private static final int BASE64URL = Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP;
    private static Grant cachedGrant;
    private static boolean loaded;

    record Grant(String uid, String token, String endpoint, long expiresAt, String profile) {
        static Grant from(String uid, String token, String endpoint, Long expiresAt, String profile) {
            if (!validUid(uid) || token == null ||
                !token.matches("[A-Za-z0-9_-]{32,128}") || expiresAt == null || expiresAt <= System.currentTimeMillis() ||
                profile == null || !profile.matches("economy|balanced|precise") || endpoint == null) return null;
            URI url = URI.create(endpoint);
            boolean localVideoEndpoint = "http".equals(url.getScheme()) && "127.0.0.1".equals(url.getHost()) && url.getPort() == 3035;
            if ((!localVideoEndpoint && !"https".equals(url.getScheme())) || url.getHost() == null || url.getUserInfo() != null ||
                url.getQuery() != null || url.getFragment() != null || !"/api/location/history/upload".equals(url.getPath())) return null;
            return new Grant(uid, token, endpoint, expiresAt, profile);
        }

        static Grant decode(JSONObject obj) throws JSONException {
            return from(obj.getString("uid"), obj.getString("token"), obj.getString("endpoint"),
                obj.getLong("expiresAt"), obj.getString("profile"));
        }

        JSONObject encode() throws JSONException {
            return new JSONObject().put("uid", uid).put("token", token).put("endpoint", endpoint)
                .put("expiresAt", expiresAt).put("profile", profile);
        }

        boolean matches(Grant other) {
            return other != null && uid.equals(other.uid) && token.equals(other.token) && endpoint.equals(other.endpoint);
        }
    }

    private DuoHistoryStore() {}

    static synchronized Grant grant(Context context) {
        try {
            return readGrant(context);
        } catch (IOException temporarilyUnavailable) {
            return null;
        }
    }

    static synchronized Grant readGrant(Context context) throws IOException {
        if (!loaded) {
            try {
                var stored = read(context, GRANT, DIR);
                cachedGrant = stored == null ? null : Grant.decode(stored);
            } catch (JSONException | RuntimeException ignored) {
                cachedGrant = null;
            }
            loaded = true;
        }
        if (cachedGrant == null || cachedGrant.expiresAt() <= System.currentTimeMillis() ||
            !allowedEndpoint(context, cachedGrant.endpoint())) {
            if (file(context, GRANT).exists() || cachedGrant != null) clear(context);
            return null;
        }
        return cachedGrant;
    }

    static synchronized void setGrant(Context context, Grant grant) throws IOException {
        if (!allowedEndpoint(context, grant.endpoint())) {
            throw new IOException("Invalid history configuration");
        }
        Grant old = readGrant(context);
        if (!grant.matches(old)) clear(context);
        try {
            write(context, GRANT, DIR, grant.encode());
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
            write(context, REVOKE + id, DIR, current.encode());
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

    static synchronized String readSavedPlaces(Context context, String uid) throws IOException {
        String name = accountFile("places-", uid);
        if (!hasAtomicFile(file(context, name))) return "[]";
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

    static synchronized DuoHistoryTrip.Trip recover(Context context, Grant grant) throws IOException {
        if (!grant.matches(readGrant(context))) return null;
        JSONObject data = read(context, ACTIVE_TRIP, grant.token());
        if (data == null) return null;
        try {
            DuoHistoryTrip.Trip trip = decodeTrip(data);
            if (data.optBoolean("completed")) {
                DuoHistoryTrip.Trip next = data.has("next") ? decodeTrip(data.getJSONObject("next")) : null;
                queueCompleted(context, grant, trip, next);
                return next;
            }
            // Older checkpoints used the presence of the queue entry as the completion marker.
            if (file(context, PENDING_TRIP + trip.id()).exists()) {
                new AtomicFile(file(context, ACTIVE_TRIP)).delete();
                return null;
            }
            return trip;
        } catch (JSONException ignored) {
            new AtomicFile(file(context, ACTIVE_TRIP)).delete();
            return null;
        }
    }

    private static DuoHistoryTrip.Trip decodeTrip(JSONObject data) throws JSONException {
        String id = data.getString("tripId");
        if (!validId(id)) throw new JSONException("Invalid trip ID");
        JSONArray points = data.getJSONArray("points");
        List<DuoHistoryTrip.Point> result = new ArrayList<>();
        for (int i = 0; i < points.length(); i++) {
            JSONArray p = points.getJSONArray(i);
            result.add(new DuoHistoryTrip.Point(p.getLong(0), p.getDouble(1), p.getDouble(2),
                p.getDouble(3), p.getString(4), p.getDouble(5)));
        }
        return new DuoHistoryTrip.Trip(id, result);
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
        if (!grant.matches(readGrant(context))) return false;
        if (trip.points().size() < 3) {
            checkpoint(context, grant, active);
            return true;
        }
        // Persist both sides of a rollover before publishing the finished trip to a worker.
        try {
            JSONObject closed = encodeTrip(trip).put("completed", true);
            if (active != null) closed.put("next", encodeTrip(active));
            write(context, ACTIVE_TRIP, grant.token(), closed);
        } catch (JSONException error) {
            throw new IOException(error);
        }
        queueCompleted(context, grant, trip, active);
        return true;
    }

    private static void queueCompleted(Context context, Grant grant, DuoHistoryTrip.Trip trip, DuoHistoryTrip.Trip active) throws IOException {
        File pending = file(context, PENDING_TRIP + trip.id());
        if (!pending.exists()) {
            if (pendingFiles(context, PENDING_TRIP).length >= MAX_PENDING) {
                throw new IOException("History queue is full");
            }
            write(context, pending.getName(), grant.token(), encodeUpload(trip));
        }
        checkpoint(context, grant, active);
        DuoHistoryUpload.schedule(context, trip.id(), false);
    }

    static synchronized void resumePending(Context context) {
        for (File pending : pendingFiles(context, PENDING_TRIP)) {
            DuoHistoryUpload.schedule(context, pending.getName().substring(PENDING_TRIP.length()), false);
        }
        for (File pending : pendingFiles(context, REVOKE)) {
            DuoHistoryUpload.schedule(context, pending.getName().substring(REVOKE.length()), true);
        }
    }

    static synchronized JSONObject upload(Context context, String id, Grant grant) throws IOException {
        if (!validId(id) || !grant.matches(readGrant(context))) return null;
        JSONObject body = read(context, PENDING_TRIP + id, grant.token());
        if (body == null) return null;
        JSONObject payload = body.optJSONObject("payload");
        if (body.optInt("version") == 3 && id.equals(body.optString("tripId")) &&
            payload != null && payload.optInt("version") == 1 && id.equals(payload.optString("tripId")) &&
            payload.optJSONArray("points") != null) return body;
        new AtomicFile(file(context, PENDING_TRIP + id)).delete();
        return null;
    }

    static synchronized Grant revocation(Context context, String id) throws IOException {
        if (!validId(id)) return null;
        try {
            JSONObject stored = read(context, REVOKE + id, DIR);
            Grant revoked = stored == null ? null : Grant.decode(stored);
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

    private static JSONObject encodeUpload(DuoHistoryTrip.Trip trip) throws IOException {
        try {
            return new JSONObject().put("version", 3).put("tripId", trip.id()).put("payload", encodeTrip(trip));
        } catch (JSONException error) {
            throw new IOException(error);
        }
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

    private static JSONObject read(Context context, String name, String binding) throws IOException {
        return read(context, name, binding, true);
    }

    private static boolean hasAtomicFile(File path) {
        // After an interrupted write on older Android versions, openRead restores the .bak file.
        return path.exists() || new File(path.getPath() + ".bak").exists();
    }

    private static JSONObject read(Context context, String name, String binding, boolean deleteCorrupt) throws IOException {
        File path = file(context, name);
        if (!hasAtomicFile(path)) return null;
        AtomicFile file = new AtomicFile(path);
        try {
            String sealed = new String(file.readFully(), StandardCharsets.US_ASCII);
            String cleartext = DuoLocationSecret.decrypt(DIR + "/" + name, binding, sealed);
            if (cleartext != null) return new JSONObject(cleartext);
            if (deleteCorrupt) file.delete();
            return null;
        } catch (AEADBadTagException | JSONException | IllegalArgumentException corrupt) {
            if (deleteCorrupt) file.delete();
            return null;
        } catch (GeneralSecurityException | RuntimeException unavailable) {
            throw new IOException(unavailable);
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
