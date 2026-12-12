package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.ContextWrapper;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;
import java.util.UUID;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DuoHistoryStoreTest {
    @Test public void removesQueueEntriesOnlyAfterConfirmedServerResponse() throws IOException {
        assertEquals(DuoHistoryUpload.Outcome.COMPLETE, response(200, "{\"accepted\":true}"));
        assertEquals(DuoHistoryUpload.Outcome.RETRY, response(200, "{\"accepted\":\"true\"}"));
        assertEquals(DuoHistoryUpload.Outcome.RETRY, response(200, "<html>Sign in</html>"));
        assertEquals(DuoHistoryUpload.Outcome.RETRY, response(302, ""));
        assertEquals(DuoHistoryUpload.Outcome.RETRY, response(404, "Not Found"));
        assertEquals(DuoHistoryUpload.Outcome.RETRY, response(413, ""));
        assertEquals(DuoHistoryUpload.Outcome.RETRY, response(429, ""));
        assertEquals(DuoHistoryUpload.Outcome.RETRY, response(401, "Access denied"));
        assertEquals(DuoHistoryUpload.Outcome.UNAUTHORIZED, response(401, "{\"error\":\"location_history_session_invalid\"}"));
        assertEquals(DuoHistoryUpload.Outcome.UNAUTHORIZED, response(403, "{\"error\":\"location_history_unavailable\"}"));
        assertEquals(DuoHistoryUpload.Outcome.COMPLETE, response(400, "{\"error\":\"location_history_request_invalid\"}"));
        assertEquals(DuoHistoryUpload.Outcome.COMPLETE, DuoHistoryUpload.classify(204, true, null));
    }

    private static DuoHistoryUpload.Outcome response(int status, String body) throws IOException {
        return DuoHistoryUpload.classify(status, false, new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }

    private static void deleteFixture(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteFixture(child);
        }
        file.delete();
    }

    @Test public void savesPrivatePlacesPerAccountAndBoundsPayloadBytes() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String owner = UUID.randomUUID().toString();
        String other = UUID.randomUUID().toString();
        String places = "[{\"name\":\"Łąka\",\"latitude\":52,\"longitude\":21}]";
        assertEquals("[]", DuoHistoryStore.readSavedPlaces(context, owner));
        DuoHistoryStore.writeSavedPlaces(context, owner, places);
        assertEquals(places, DuoHistoryStore.readSavedPlaces(context, owner));
        assertEquals("[]", DuoHistoryStore.readSavedPlaces(context, other));
        assertThrows(IOException.class, () -> DuoHistoryStore.writeSavedPlaces(context, owner, "[\"" + "ą".repeat(17_000) + "\"]"));
        assertThrows(IOException.class, () -> DuoHistoryStore.writeSavedPlaces(context, owner, "{}"));
        assertThrows(IOException.class, () -> DuoHistoryStore.readSavedPlaces(context, "owner|invalid"));
        assertEquals(places, DuoHistoryStore.readSavedPlaces(context, owner));
        DuoHistoryStore.writeSavedPlaces(context, owner, "[]");
        assertEquals("[]", DuoHistoryStore.readSavedPlaces(context, owner));
    }

    @Test public void queuesVersionThreeWithPlatformProtectionAndSkipsLegacyTrip() throws Exception {
        synchronized (DuoHistoryStore.class) {
            checkQueue();
        }
    }

    private void checkQueue() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File scope = new File(app.getNoBackupFilesDir(), "synthetic-history-" + UUID.randomUUID());
        Context isolated = new ContextWrapper(app) {
            @Override public File getNoBackupFilesDir() {
                return scope;
            }
        };
        String uid = "synthetic-owner";
        long start = System.currentTimeMillis() - 120_000;
        var grant = DuoHistoryStore.Grant.from(uid, "a".repeat(43), "https://history.invalid/api/location/history/upload",
            start + 300_000);
        assertNotNull(grant);
        try {
            DuoHistoryStore.setGrant(isolated, grant);
            assertEquals(grant, DuoHistoryStore.resumeGrant(isolated, uid, grant.expiresAt()));
            assertNull(DuoHistoryStore.resumeGrant(isolated, uid, grant.expiresAt() + 1));
            assertNull(DuoHistoryStore.resumeGrant(isolated, "synthetic-other-owner", grant.expiresAt()));
            JSONObject legacyGrant = grant.encode().put("profile", "legacy").put("ownerKeyId", "obsolete-key").put("tripSharing", new JSONObject());
            assertEquals(grant, DuoHistoryStore.Grant.decode(legacyGrant));
            assertEquals(grant, DuoHistoryStore.Grant.decode(grant.encode()));
            assertFalse(grant.encode().has("profile"));

            String id = UUID.randomUUID().toString();
            var trip = new DuoHistoryTrip.Trip(id, List.of(
                new DuoHistoryTrip.Point(start, 52.111111, 21, 6, "walking", 0.7),
                new DuoHistoryTrip.Point(start + 15_000, 52.111401, 21, 6, "walking", 0.7),
                new DuoHistoryTrip.Point(start + 30_000, 52.111701, 21, 6, "walking", 0.7)));
            DuoHistoryStore.checkpoint(isolated, grant, trip);
            assertEquals(id, DuoHistoryStore.recover(isolated, grant).id());
            File queue = new File(scope, "duo-location-history");
            File active = new File(queue, "active-trip-v3");
            assertTrue(active.renameTo(new File(queue, "active-trip-v3.bak")));
            assertEquals(trip, DuoHistoryStore.recover(isolated, grant));
            File saved = new File(queue, "saved-checkpoint");
            assertTrue(active.renameTo(saved));
            assertTrue(active.mkdir());
            assertThrows(IOException.class, () -> DuoHistoryStore.recover(isolated, grant));
            assertTrue(active.isDirectory());
            assertTrue(active.delete());
            assertTrue(saved.renameTo(active));
            assertEquals(id, DuoHistoryStore.recover(isolated, grant).id());
            DuoHistoryStore.complete(isolated, grant, trip, null);
            var upload = DuoHistoryStore.upload(isolated, id, grant);
            assertNotNull(upload);
            assertEquals(3, upload.getInt("version"));
            assertEquals(3, upload.length());
            assertEquals(id, upload.getString("tripId"));
            JSONObject payload = upload.getJSONObject("payload");
            assertEquals(1, payload.getInt("version"));
            assertEquals(3, payload.length());
            assertEquals(id, payload.getString("tripId"));
            assertEquals(3, payload.getJSONArray("points").length());
            assertEquals(start, payload.getJSONArray("points").getJSONArray(0).getLong(0));
            DuoHistoryStore.complete(isolated, grant, trip, null);
            assertEquals(upload.toString(), DuoHistoryStore.upload(isolated, id, grant).toString());

            byte[] stored = Files.readAllBytes(new File(queue, "trip-v3-" + id).toPath());
            String onDisk = new String(stored, StandardCharsets.US_ASCII);
            assertFalse(onDisk.contains("52.111111"));
            assertEquals(upload.toString(), DuoLocationSecret.decrypt("duo-location-history/trip-v3-" + id, grant.token(), onDisk));
            assertNull(DuoHistoryStore.recover(isolated, grant));

            var nextTrip = new DuoHistoryTrip.Trip(UUID.randomUUID().toString(), trip.points());
            File last = null;
            for (int i = 1; i < 48; i++) {
                last = new File(queue, "trip-v3-" + UUID.randomUUID());
                assertTrue(last.createNewFile());
            }
            var continuation = new DuoHistoryTrip.Trip(UUID.randomUUID().toString(), List.of(trip.points().get(2)));
            assertThrows(IOException.class, () -> DuoHistoryStore.complete(isolated, grant, nextTrip, continuation));
            assertThrows(IOException.class, () -> DuoHistoryStore.recover(isolated, grant));
            assertNotNull(DuoHistoryStore.upload(isolated, id, grant));
            // A truncated local envelope is terminal. Reading it releases its slot.
            assertNull(DuoHistoryStore.upload(isolated, last.getName().substring("trip-v3-".length()), grant));
            assertFalse(last.exists());
            assertEquals(continuation, DuoHistoryStore.recover(isolated, grant));
            assertNotNull(DuoHistoryStore.upload(isolated, nextTrip.id(), grant));
            assertEquals(continuation, DuoHistoryStore.recover(isolated, grant));
            DuoHistoryStore.checkpoint(isolated, grant, null);

            String legacyId = UUID.randomUUID().toString();
            String legacyName = "trip-" + legacyId;
            var legacyBody = new JSONObject().put("version", 2).put("tripId", legacyId).put("owner", new JSONObject());
            Files.write(new File(queue, legacyName).toPath(), DuoLocationSecret.encrypt(
                "duo-location-history/" + legacyName, grant.token(), legacyBody.toString()).getBytes(StandardCharsets.US_ASCII));
            assertNull(DuoHistoryStore.upload(isolated, legacyId, grant));
            assertNull(DuoHistoryStore.recover(isolated, grant));
            DuoHistoryStore.stop(isolated, grant, false);
            assertNull(DuoHistoryStore.grant(isolated));
            assertNull(DuoHistoryStore.upload(isolated, id, grant));
            assertTrue(new File(queue, legacyName).exists());
        } finally {
            DuoHistoryStore.stop(isolated, grant, false);
            deleteFixture(scope);
        }
    }
}
