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

        Session withCredential(String token) {
            return new Session(uid, profileId, partnershipId, token);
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
    @Nullable private PartnerLocation partnerLocation;
    @Nullable private Bitmap partnerLocationMap;
    private String doodleKey = "";
    private String authorName = "";
    private List<DoodleStroke> strokes = Collections.emptyList();
    private long doodleRevision;

    private DoodleWidgetStore(Context context) {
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
            session.uid.equals(cached.optString("uid")) && session.partnershipId.equals(cached.optString("partnershipId"))) {
            partnerLocation = PartnerLocation.fromJson(cached.optJSONObject("location"));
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
        if (next != null && next.sameAccount(session) && next.credential.isEmpty()) {
            next = next.withCredential(session.credential);
        }
        setSession(next);
        if (next != null) setPartnerName(name);
    }

    synchronized boolean hasLocationAccess(String uid, String partnershipId) {
        return session != null && uid.equals(session.uid) && partnershipId.equals(session.partnershipId) &&
            !session.credential.isEmpty();
    }

    @Nullable
    synchronized PartnerLocation partnerLocation() {
        if (partnerLocation != null && partnerLocation.expiresAt <= System.currentTimeMillis()) clearPartnerLocation();
        return partnerLocation;
    }

    @Nullable
    synchronized Bitmap partnerLocationMap() {
        return partnerLocationMap;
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

    synchronized void setPartnerLocation(Session expected, @Nullable JSONObject response, boolean revokeAccess, @Nullable Bitmap map) {
        if (!sameLocationSession(expected)) return;
        if (revokeAccess) {
            setSession(null);
            return;
        }
        JSONObject rawLocation = response == null ? null : response.optJSONObject("location");
        if (response != null && response.has("partnerName")) setPartnerName(response.optString("partnerName"));
        PartnerLocation nextLocation = PartnerLocation.fromJson(rawLocation);
        if (nextLocation == null) {
            clearPartnerLocation();
        } else {
            if (!nextLocation.sameMapArea(partnerLocation) || (map != null && map != partnerLocationMap)) {
                partnerLocationMap = map;
            }
            partnerLocation = nextLocation;
            writeJson(locationFile(), () -> new JSONObject().put("uid", expected.uid)
                .put("partnershipId", expected.partnershipId).put("location", rawLocation));
        }
    }

    synchronized String partnerName() {
        return prefs.getString(PREF_PARTNER_NAME, "");
    }

    private void clearPartnerLocation() {
        partnerLocation = null;
        partnerLocationMap = null;
        new AtomicFile(locationFile()).delete();
    }

    synchronized void clearRevokedSession(Session expected) {
        if (sameLocationSession(expected)) setSession(null);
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

    private static void writeJson(File file, JsonSupplier supplier) {
        AtomicFile atomic = new AtomicFile(file);
        FileOutputStream out = null;
        try {
            byte[] bytes = supplier.get().toString().getBytes(StandardCharsets.UTF_8);
            out = atomic.startWrite();
            out.write(bytes);
            atomic.finishWrite(out);
        } catch (IOException | JSONException e) {
            if (out != null) atomic.failWrite(out);
            Log.w(TAG, "Could not persist widget state", e);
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
