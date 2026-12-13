package com.belka.duonest.widget;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.util.AtomicFile;
import android.util.Log;
import androidx.annotation.Nullable;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Widget state shared by the web bridge, FCM and the widget provider. */
final class DoodleWidgetStore {

    private static final String TAG = "DuoWidget";
    private static final String PREFS = "duonest_doodle_widget";
    private static final String PREF_PARTNER_NAME = "partner_name";
    private static final String DOODLE_FILE = "partner_doodle_widget.json";
    // Holds the scoped widget credential, so it stays out of Auto Backup.
    private static final String SESSION_FILE = "doodle_widget_session.json";
    private static final String LOCATION_FILE = "partner_location_widget.json";
    private static final String PET_FILE = "pet_widget.json";
    private static final String PET_SLEEP_FILE = "pet_widget_sleep.json";

    static final class Session {
        final String uid;
        final String profileId;
        final String partnershipId;
        final String credential;

        Session(String uid, String profileId, String partnershipId, String credential) {
            this.uid = uid;
            this.profileId = profileId;
            this.partnershipId = partnershipId;
            this.credential = credential;
        }

        boolean sameAccount(@Nullable Session other) {
            return other != null && uid.equals(other.uid) && profileId.equals(other.profileId) && partnershipId.equals(other.partnershipId);
        }

        @Nullable
        static Session fromJson(@Nullable JSONObject json) {
            if (json == null) return null;
            String uid = json.optString("uid");
            String profileId = json.optString("profileId");
            String partnershipId = json.optString("partnershipId");
            if (uid.isEmpty() || profileId.isEmpty() || partnershipId.isEmpty()) return null;
            return new Session(uid, profileId, partnershipId, json.optString("credential"));
        }

        JSONObject toJson() throws JSONException {
            return new JSONObject()
                .put("uid", uid)
                .put("profileId", profileId)
                .put("partnershipId", partnershipId)
                .put("credential", credential);
        }
    }

    /** What the widget shows at one moment. */
    static final class Snapshot {
        final boolean connected;
        final String authorName;
        final List<DoodleStroke> strokes;

        Snapshot(boolean connected, String authorName, List<DoodleStroke> strokes) {
            this.connected = connected;
            this.authorName = authorName;
            this.strokes = strokes;
        }
    }

    private static DoodleWidgetStore instance;

    static synchronized DoodleWidgetStore get(Context context) {
        if (instance == null) instance = new DoodleWidgetStore(context.getApplicationContext());
        return instance;
    }

    private final Context context;
    private final SharedPreferences prefs;
    @Nullable
    private Session session;
    private long locationReadAt;
    @Nullable private PartnerLocation partnerLocation;
    @Nullable private PartnerLocation.Request locationRequest;
    @Nullable private Bitmap partnerLocationMap;
    private String doodleKey = "";
    private String authorName = "";
    private List<DoodleStroke> strokes = Collections.emptyList();
    private long doodleRevision;
    private record PendingPetMotion(Session owner, String key, int animation, int total, JSONArray frames) {}
    private PendingPetMotion pendingPetMotion;

    DoodleWidgetStore(Context context) {
        this.context = context;
        this.prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        new AtomicFile(new File(context.getFilesDir(), "doodle_widget.json")).delete();
        JSONObject savedSession = readJson(sessionFile());
        this.session = Session.fromJson(savedSession);
        if (savedSession != null && savedSession.has("refreshToken")) {
            if (session == null) new AtomicFile(sessionFile()).delete();
            else writeJson(sessionFile(), session::toJson);
        }
        JSONObject cached = readJson(locationFile());
        if (session != null && !session.credential.isEmpty() && cached != null &&
            session.uid.equals(cached.optString("uid")) && session.profileId.equals(cached.optString("profileId", session.profileId)) &&
            session.partnershipId.equals(cached.optString("partnershipId"))) {
            locationReadAt = cached.optLong("readAt");
            partnerLocation = PartnerLocation.fromJson(cached.optJSONObject("location"), cached.optDouble("distanceMeters"),
                cached.optLong("distanceExpiresAt"));
            locationRequest = PartnerLocation.Request.fromJson(cached.optJSONObject("request"));
            if (partnerLocation == null && cached.has("location")) savePartnerLocation(session, null);
        } else {
            new AtomicFile(locationFile()).delete();
        }
        JSONObject cachedDoodle = readJson(doodleFile());
        if (session != null && !session.credential.isEmpty() && cachedDoodle != null &&
            session.uid.equals(cachedDoodle.optString("uid")) && isPartnerDoodle(session, cachedDoodle)) {
            applyDoodle(cachedDoodle);
        } else {
            new AtomicFile(doodleFile()).delete();
        }
    }

    @Nullable
    synchronized Session session() {
        return session;
    }

    /** {@code null} signs the widget out and forgets the cached doodle. */
    synchronized void setSession(@Nullable Session next) {
        if (next == null || !next.sameAccount(session)) {
            clearPet();
        }
        if (next == null) {
            session = null;
            clearPartnerLocation();
            applyDoodle(null);
            new AtomicFile(sessionFile()).delete();
            new AtomicFile(doodleFile()).delete();
            prefs.edit().clear().apply();
            return;
        }
        boolean sameAccount = next.sameAccount(session);
        if (!sameAccount || !next.credential.equals(session.credential)) clearPartnerLocation();
        if (!sameAccount) {
            applyDoodle(null);
            new AtomicFile(doodleFile()).delete();
        }
        session = next;
        writeJson(sessionFile(), next::toJson);
    }

    synchronized void setAppSession(@Nullable Session next, String name) {
        if (next != null && next.sameAccount(session)) {
            // Profile updates carry no credential. An explicit renewal can reuse the
            // same token, but must supersede pending authorization failures.
            if (next.credential.isEmpty() || next.credential.equals(session.credential)) {
                if (!next.credential.isEmpty()) session = next;
                setPartnerName(name);
                return;
            }
        }
        setSession(next);
        if (next != null) setPartnerName(name);
    }

    private File petFile() {
        return new File(context.getNoBackupFilesDir(), PET_FILE);
    }

    private File petSleepFile() {
        return new File(context.getNoBackupFilesDir(), PET_SLEEP_FILE);
    }

    private long petVersion;

    synchronized long petVersion() { return petVersion; }

    private void clearPet() {
        petVersion++;
        pendingPetMotion = null;
        new AtomicFile(petFile()).delete();
        new AtomicFile(petSleepFile()).delete();
    }

    @Nullable
    synchronized JSONObject pet() {
        JSONObject pet = readPet(petFile());
        if (pet != null && pet.optBoolean("sleeping")) {
            JSONObject sleep = readPet(petSleepFile());
            try {
                if (sleep != null) copyPetFrames(sleep, pet);
            } catch (JSONException ignored) { }
        }
        return pet;
    }

    synchronized String sleepMotionKey() {
        JSONObject sleep = readPet(petSleepFile());
        return sleep == null ? "" : sleep.optString("motionKey");
    }

    @Nullable
    private JSONObject readPet(File file) {
        JSONObject saved = readJson(file);
        Session owner = Session.fromJson(saved);
        return owner != null && owner.sameAccount(session) ? saved.optJSONObject("pet") : null;
    }

    synchronized boolean setPet(Session expected, @Nullable JSONObject pet) {
        if (!expected.sameAccount(session)) return false;
        JSONObject previous = readPet(petFile());
        if (pet == null) {
            clearPet();
            return previous != null;
        }
        if (previous != null) {
            try {
                if (!pet.has("room") && previous.has("room")) pet.put("room", previous.optString("room"));
                if (!pet.has("species") && previous.has("species")) pet.put("species", previous.optString("species"));
                if (!pet.has("revision") && previous.has("revision")) pet.put("revision", previous.optLong("revision"));
                if (previous.optString("room").equals(pet.optString("room")) &&
                    previous.optInt("animation", -1) == pet.optInt("animation") &&
                    previous.optBoolean("sleeping") == pet.optBoolean("sleeping") &&
                    previous.optString("species").equals(pet.optString("species")) &&
                    previous.optLong("revision", -1) == pet.optLong("revision", -1) &&
                    previous.optString("mood").equals(pet.optString("mood")) &&
                    previous.optString("name").equals(pet.optString("name"))) return false;
                if (previous.has("frames")) copyPetFrames(previous, pet);
                if (previous.optBoolean("sleeping") == pet.optBoolean("sleeping") && previous.has("remotePortrait") &&
                    previous.optString("remoteSpecies").equals(pet.optString("species")) &&
                    previous.optLong("remoteRevision", -1) == pet.optLong("revision", -2)) {
                    copyRemotePetPortrait(previous, pet);
                }
            } catch (JSONException ignored) { }
        }
        petVersion++;
        writePet(petFile(), expected, pet);
        return true;
    }

    private static void copyPetFrames(JSONObject source, JSONObject target) throws JSONException {
        target.put("frames", source.optJSONArray("frames"));
        target.put("frameAnimation", source.optInt("frameAnimation", source.optInt("animation", -1)));
        target.put("frameRevision", source.optString("frameRevision"));
        target.put("frameResolution", source.optInt("frameResolution"));
        target.put("motionKey", source.optString("motionKey"));
    }

    private static void copyRemotePetPortrait(JSONObject source, JSONObject target) throws JSONException {
        for (String field : new String[] { "remotePortrait", "remoteKey", "remoteFrameRevision", "remoteSpecies", "remoteRevision" }) {
            target.put(field, source.opt(field));
        }
    }

    synchronized boolean applyPetRefresh(Session expected, long version, @Nullable JSONObject pet, @Nullable JSONObject portrait)
        throws JSONException {
        if (!expected.sameAccount(session) || !expected.credential.equals(session.credential) || version != petVersion) return false;
        if (pet == null) return setPet(expected, null);
        JSONObject previous = readPet(petFile());
        if (previous != null) {
            if (previous.has("room")) pet.put("room", previous.optString("room"));
            if (previous.has("frames")) copyPetFrames(previous, pet);
        }
        String image = portrait == null ? "" : portrait.optString("image");
        String key = portrait == null ? "" : portrait.optString("key");
        if (!key.isEmpty() && !image.isEmpty()) {
            if (previous != null && key.equals(previous.optString("remoteKey"))) {
                copyRemotePetPortrait(previous, pet);
            } else {
                pet.put("remotePortrait", image);
                pet.put("remoteKey", key);
                pet.put("remoteFrameRevision", java.util.UUID.randomUUID().toString());
                pet.put("remoteSpecies", pet.optString("species"));
                pet.put("remoteRevision", pet.optLong("revision"));
            }
        }
        if (previous != null && previous.toString().equals(pet.toString())) return false;
        petVersion++;
        writePet(petFile(), expected, pet);
        return true;
    }

    // A negative result rejects a chunk, zero accepts it, and one publishes the complete loop.
    synchronized int setPetPortrait(Session expected, JSONArray frames, int animation, String key, int offset, int total) {
        if (!expected.sameAccount(session) || key.isEmpty() || key.length() > 4096 || frames == null ||
            frames.length() < 1 || frames.length() > 12 || offset < 0 || offset + frames.length() > total ||
            (total != 1 && total != 72 && total != 96)) return -1;
        boolean prepareSleep = animation == PetWidgetFrames.SLEEP_ANIMATION && !key.startsWith("preview:");
        if (prepareSleep && total != 1 && total != 96) return -1;
        JSONObject pet = prepareSleep ? new JSONObject() : readPet(petFile());
        if (pet == null || (!prepareSleep && pet.optInt("animation", -1) != animation)) return -1;
        if (offset == 0) pendingPetMotion = new PendingPetMotion(expected, key, animation, total, new JSONArray());
        PendingPetMotion pending = pendingPetMotion;
        if (pending == null || !expected.sameAccount(pending.owner()) || !key.equals(pending.key()) ||
            total != pending.total() || animation != pending.animation() || pending.frames().length() != offset) return -1;
        for (int i = 0; i < frames.length(); i++) {
            String frame = frames.optString(i);
            if (frame.isEmpty() || frame.length() > 32_000) {
                pendingPetMotion = null;
                return -1;
            }
            pending.frames().put(frame);
        }
        if (pending.frames().length() < total) return 0;
        pendingPetMotion = null;
        try {
            pet.put("frames", pending.frames());
            pet.put("frameAnimation", animation);
            pet.put("frameRevision", java.util.UUID.randomUUID().toString());
            pet.put("frameResolution", PetWidgetFrames.SIZE);
            pet.put("motionKey", key);
            pet.remove("fallbackFrame");
        } catch (JSONException error) { return -1; }
        writePet(prepareSleep ? petSleepFile() : petFile(), expected, pet);
        return 1;
    }

    private void writePet(File file, Session expected, JSONObject pet) {
        // Portrait-only writes must not invalidate an in-flight metadata read.
        // applyPetRefresh merges frames from the latest file under the same lock.
        writeJson(file, () -> new JSONObject()
            .put("uid", expected.uid).put("profileId", expected.profileId)
            .put("partnershipId", expected.partnershipId).put("pet", pet));
    }

    synchronized boolean hasLocationAccess(String uid, String partnershipId) {
        return session != null && uid.equals(session.uid) && partnershipId.equals(session.partnershipId) &&
            !session.credential.isEmpty();
    }

    @Nullable
    synchronized PartnerLocation partnerLocation() {
        if (partnerLocation != null && partnerLocation.expiresAt <= System.currentTimeMillis()) {
            partnerLocation = null;
            partnerLocationMap = null;
            if (session != null) savePartnerLocation(session, null);
        }
        return partnerLocation;
    }

    @Nullable
    synchronized Bitmap partnerLocationMap() {
        return partnerLocationMap;
    }

    @Nullable
    synchronized PartnerLocation.Request locationRequest() {
        return locationRequest;
    }

    @Nullable
    synchronized Bitmap mapForLocation(Session expected, PartnerLocation location) {
        return sameLocationSession(expected) && location.sameMapArea(partnerLocation()) ? partnerLocationMap : null;
    }

    synchronized void restoreLocationMap(Session expected, PartnerLocation location, Bitmap map) {
        if (sameLocationSession(expected) && location.sameMapArea(partnerLocation()) && partnerLocationMap == null) {
            partnerLocationMap = map;
        }
    }

    synchronized boolean sameLocationSession(Session expected) {
        return expected.sameAccount(session) && expected.credential.equals(session.credential);
    }

    synchronized boolean setPartnerLocation(Session expected, @Nullable JSONObject response) {
        if (!sameLocationSession(expected)) return false;
        JSONObject rawLocation = response == null ? null : response.optJSONObject("location");
        long readAt = response == null ? 0 : response.optLong("readAt");
        if (response != null) {
            if (locationReadAt > 0 && readAt <= locationReadAt) return false;
            locationReadAt = readAt;
        }
        if (response != null && response.has("partnerName")) setPartnerName(response.optString("partnerName"));
        PartnerLocation nextLocation = PartnerLocation.fromJson(rawLocation,
            response == null ? Double.NaN : response.optDouble("distanceMeters"), response == null ? 0 : response.optLong("distanceExpiresAt"));
        if (nextLocation == null || !nextLocation.sameMapArea(partnerLocation)) {
            partnerLocationMap = null;
        }
        partnerLocation = nextLocation;
        locationRequest = PartnerLocation.Request.fromJson(response == null ? null : response.optJSONObject("request"));
        savePartnerLocation(expected, nextLocation == null ? null : rawLocation);
        return true;
    }

    private void savePartnerLocation(Session owner, @Nullable JSONObject location) {
        if (location == null && locationRequest == null && locationReadAt == 0) {
            new AtomicFile(locationFile()).delete();
            return;
        }
        File file = locationFile();
        boolean saved = writeJson(file, () -> {
            JSONObject data = new JSONObject().put("uid", owner.uid)
                .put("profileId", owner.profileId).put("partnershipId", owner.partnershipId)
                .put("readAt", locationReadAt).put("location", location);
            if (locationRequest != null) data.put("request", new JSONObject().put("requestId", locationRequest.id())
                .put("status", locationRequest.status()).put("expiresAt", locationRequest.expiresAt()));
            if (partnerLocation != null && partnerLocation.distanceExpiresAt > System.currentTimeMillis()) {
                data.put("distanceMeters", partnerLocation.distanceMeters).put("distanceExpiresAt", partnerLocation.distanceExpiresAt);
            }
            return data;
        });
        if (!saved) new AtomicFile(file).delete();
    }

    synchronized String partnerName() {
        return prefs.getString(PREF_PARTNER_NAME, "");
    }

    private void clearPartnerLocation() {
        locationReadAt = 0;
        partnerLocation = null;
        locationRequest = null;
        partnerLocationMap = null;
        new AtomicFile(locationFile()).delete();
    }

    synchronized boolean clearRevokedSession(Session expected) {
        if (session != expected) return false;
        setSession(null);
        return true;
    }

    synchronized long doodleRevision() {
        return doodleRevision;
    }

    synchronized void applyRefresh(Session account, long previousRevision, @Nullable JSONObject doodle) {
        // A newer app update may have saved or cleared the drawing while the request was in flight.
        if (sameLocationSession(account) && previousRevision == doodleRevision) setDoodle(account, doodle);
    }

    synchronized void setPartnerName(String name) {
        prefs.edit().putString(PREF_PARTNER_NAME, name).apply();
    }

    synchronized void setDoodle(Session account, @Nullable JSONObject doodle) {
        if (!account.sameAccount(session) || (doodle != null && !isPartnerDoodle(account, doodle)) || !applyDoodle(doodle)) return;
        if (doodle == null) {
            new AtomicFile(doodleFile()).delete();
        } else {
            writeJson(doodleFile(), () -> serializeDoodle(doodle).put("uid", account.uid));
        }
    }

    static boolean isPartnerDoodle(Session account, JSONObject doodle) {
        // Daily IDs carry the nest and author even in the compact widget response.
        String[] parts = doodle.optString("id").split("~", -1);
        return parts.length == 3 && parts[0].equals(account.partnershipId) &&
            parts[1].matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") &&
            !parts[2].isEmpty() && !parts[2].equals(account.profileId);
    }

    synchronized Snapshot snapshot() {
        return new Snapshot(session != null, authorName, strokes);
    }

    private boolean applyDoodle(@Nullable JSONObject doodle) {
        String nextKey = doodle == null ? "" : doodle.optString("id") + "@" + doodle.optString("updated_at");
        String nextAuthor = doodle == null ? "" : doodle.optString("author_name");
        if (nextKey.equals(doodleKey) && nextAuthor.equals(authorName)) return false;
        doodleKey = nextKey;
        authorName = nextAuthor;
        doodleRevision++;

        List<DoodleStroke> parsed = new ArrayList<>();
        JSONArray rawStrokes = doodle == null ? null : doodle.optJSONArray("strokes");
        if (rawStrokes != null) {
            for (int i = 0; i < rawStrokes.length(); i++) {
                DoodleStroke stroke = DoodleStroke.fromJson(rawStrokes.optJSONObject(i));
                if (stroke != null) parsed.add(stroke);
            }
        }
        strokes = parsed;

        return true;
    }

    private JSONObject serializeDoodle(JSONObject doodle) throws JSONException {
        JSONArray jsonStrokes = new JSONArray();
        for (DoodleStroke stroke : strokes) jsonStrokes.put(stroke.toJson());
        return new JSONObject()
            .put("id", doodle.optString("id"))
            .put("updated_at", doodle.optString("updated_at"))
            .put("author_name", authorName)
            .put("strokes", jsonStrokes);
    }

    private File doodleFile() {
        return new File(context.getNoBackupFilesDir(), DOODLE_FILE);
    }

    private File sessionFile() {
        return new File(context.getNoBackupFilesDir(), SESSION_FILE);
    }

    private File locationFile() {
        return new File(context.getNoBackupFilesDir(), LOCATION_FILE);
    }

    private interface JsonSupplier {
        JSONObject get() throws JSONException;
    }

    private static boolean writeJson(File file, JsonSupplier supplier) {
        AtomicFile atomic = new AtomicFile(file);
        FileOutputStream out = null;
        try {
            byte[] bytes = supplier.get().toString().getBytes(StandardCharsets.UTF_8);
            out = atomic.startWrite();
            out.write(bytes);
            atomic.finishWrite(out);
            return true;
        } catch (IOException | JSONException e) {
            if (out != null) atomic.failWrite(out);
            Log.w(TAG, "Could not persist widget state", e);
            return false;
        }
    }

    @Nullable
    private static JSONObject readJson(File file) {
        if (!file.exists()) return null;
        try {
            return new JSONObject(new String(new AtomicFile(file).readFully(), StandardCharsets.UTF_8));
        } catch (IOException | JSONException e) {
            Log.w(TAG, "Could not read widget state", e);
            return null;
        }
    }
}
