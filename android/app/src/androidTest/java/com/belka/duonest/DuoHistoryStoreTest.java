package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertThrows;

import android.content.Context;
import android.content.ContextWrapper;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.IOException;
import java.util.List;
import java.util.UUID;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DuoHistoryStoreTest {
    @Test public void restoresOriginalOwnerKeyWithoutOverwritingAnotherInstallKey() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File scope = new File(app.getNoBackupFilesDir(), "synthetic-recovery-" + UUID.randomUUID());
        Context replacement = new ContextWrapper(app) {
            @Override public File getNoBackupFilesDir() { return scope; }
        };
        var original = DuoHistoryStore.OwnerKey.from("A".repeat(43), "B".repeat(21) + "A");
        try {
            assertNotNull(original);
            assertThrows(IOException.class, () -> DuoHistoryStore.ownerKey(replacement, "owner", false));
            DuoHistoryStore.restoreOwnerKey(replacement, "owner", original);
            DuoHistoryStore.restoreOwnerKey(replacement, "owner", original);
            assertEquals(original, DuoHistoryStore.ownerKey(replacement, "owner", false));
            var other = DuoHistoryStore.ownerKey(replacement, "other", true);
            assertThrows(IOException.class, () -> DuoHistoryStore.restoreOwnerKey(replacement, "owner", other));
            assertEquals(original, DuoHistoryStore.ownerKey(replacement, "owner", false));
        } finally {
            deleteFixture(scope);
        }
    }

    private static void deleteFixture(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteFixture(child);
        }
        file.delete();
    }

    @Test public void sealsPartnerEnvelopeOnceAndKeepsOwnerHistoryWhenKeyIsRemoved() throws Exception {
        // Inspect the fixture queue before WorkManager can process it with the application context.
        synchronized (DuoHistoryStore.class) {
            checkPartnerEnvelope();
        }
    }

    private void checkPartnerEnvelope() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File scope = new File(app.getNoBackupFilesDir(), "synthetic-shared-history-" + UUID.randomUUID());
        Context isolated = new ContextWrapper(app) {
            @Override public File getNoBackupFilesDir() {
                return scope;
            }
        };
        String uid = "synthetic-sender";
        String partnerUid = "synthetic-recipient";
        String pid = UUID.randomUUID().toString();
        var sender = new DuoLocationSharing.Scope(uid, pid, uid, partnerUid);
        var recipient = new DuoLocationSharing.Scope(partnerUid, pid, uid, partnerUid);
        var transfer = DuoLocationSharing.create(isolated, sender);
        DuoLocationSharing.importKey(isolated, recipient, transfer.keyId(), transfer.transferCode());
        var key = DuoHistoryStore.ownerKey(isolated, uid, true);
        long start = System.currentTimeMillis() - 120_000;
        var grant = DuoHistoryStore.Grant.from(uid, "b".repeat(43), "https://history.invalid/api/location/history/upload",
            start + 300_000, "balanced", key.id(), new DuoHistoryStore.TripSharing(sender, transfer.keyId()));
        try {
            assertNotNull(grant);
            DuoHistoryStore.setGrant(isolated, grant);
            assertEquals(grant.tripSharing(), DuoHistoryStore.resumeGrant(isolated, uid, grant.expiresAt()).tripSharing());
            assertEquals(grant.tripSharing(), DuoHistoryStore.Grant.decode(grant.encode(false), false).tripSharing());
            assertNull(DuoHistoryStore.Grant.decode(grant.encode(true), true).tripSharing());
            assertFalse(grant.encode(false).toString().contains(transfer.transferCode()));

            var points = List.of(
                new DuoHistoryTrip.Point(start, 52.111111, 21, 6, "walking", 0.7),
                new DuoHistoryTrip.Point(start + 15_000, 52.111401, 21, 6, "walking", 0.7),
                new DuoHistoryTrip.Point(start + 30_000, 52.111701, 21, 6, "walking", 0.7));
            String id = UUID.randomUUID().toString();
            var trip = new DuoHistoryTrip.Trip(id, points);
            DuoHistoryStore.complete(isolated, grant, trip, null);
            JSONObject stored = DuoHistoryStore.upload(isolated, id, grant);
            String ownerPayload = DuoHistoryStore.openTrip(isolated, uid, id, stored.getJSONObject("owner"));
            assertEquals(ownerPayload, DuoLocationSharing.open(isolated, recipient, "trip", id, stored.getJSONObject("partner")));
            assertFalse(stored.toString().contains("points"));
            assertFalse(stored.has("partnerScope"));
            DuoHistoryStore.complete(isolated, grant, trip, null);
            assertEquals(stored.toString(), DuoHistoryStore.upload(isolated, id, grant).toString());

            var changed = DuoHistoryStore.Grant.from(uid, grant.token(), grant.endpoint(), grant.expiresAt(), grant.profile(), grant.keyId());
            DuoHistoryStore.setGrant(isolated, changed);
            assertFalse(DuoHistoryStore.upload(isolated, id, changed).has("partner"));
            DuoHistoryStore.setGrant(isolated, grant);
            assertEquals(stored.toString(), DuoHistoryStore.upload(isolated, id, grant).toString());

            DuoLocationSharing.removeKey(isolated, sender, transfer.keyId());
            var revoked = DuoHistoryStore.upload(isolated, id, grant);
            assertFalse(revoked.has("partner"));
            assertEquals(stored.getJSONObject("owner").toString(), revoked.getJSONObject("owner").toString());
            assertEquals(id, revoked.getString("tripId"));
            String ownerOnlyId = UUID.randomUUID().toString();
            DuoHistoryStore.complete(isolated, grant, new DuoHistoryTrip.Trip(ownerOnlyId, points), null);
            var ownerOnly = DuoHistoryStore.upload(isolated, ownerOnlyId, grant);
            assertFalse(ownerOnly.has("partner"));
            assertNotNull(ownerOnly.getJSONObject("owner"));
        } finally {
            DuoHistoryStore.stop(isolated, grant, false);
            DuoLocationSharing.remove(isolated, uid, pid);
            DuoLocationSharing.remove(isolated, partnerUid, pid);
        }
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

    @Test public void protectsQueueAndRetainsOwnerKeyAfterStopping() throws Exception {
        synchronized (DuoHistoryStore.class) {
            checkQueueAndOwnerKey();
        }
    }

    private void checkQueueAndOwnerKey() throws Exception {
        Context app = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File scope = new File(app.getNoBackupFilesDir(), "synthetic-history-" + UUID.randomUUID());
        Context isolated = new ContextWrapper(app) {
            @Override public File getNoBackupFilesDir() {
                return scope;
            }
        };
        String uid = "synthetic-owner";
        long start = System.currentTimeMillis() - 120_000;
        var key = DuoHistoryStore.ownerKey(isolated, uid, true);
        assertNotEquals(key.id(), DuoHistoryStore.ownerKey(isolated, "synthetic-other-owner", true).id());
        var grant = DuoHistoryStore.Grant.from(uid, "a".repeat(43), "https://history.invalid/api/location/history/upload",
            start + 300_000, "balanced", key.id());
        assertNotNull(grant);
        try {
            DuoHistoryStore.setGrant(isolated, grant);
            assertEquals(grant, DuoHistoryStore.resumeGrant(isolated, uid, grant.expiresAt()));
            assertNull(DuoHistoryStore.resumeGrant(isolated, uid, grant.expiresAt() + 1));
            assertNull(DuoHistoryStore.resumeGrant(isolated, "synthetic-other-owner", grant.expiresAt()));
            String id = UUID.randomUUID().toString();
            var trip = new DuoHistoryTrip.Trip(id, List.of(
                new DuoHistoryTrip.Point(start, 52.111111, 21, 6, "walking", 0.7),
                new DuoHistoryTrip.Point(start + 15_000, 52.111401, 21, 6, "walking", 0.7),
                new DuoHistoryTrip.Point(start + 30_000, 52.111701, 21, 6, "walking", 0.7)));
            DuoHistoryStore.checkpoint(isolated, grant, trip);
            assertEquals(id, DuoHistoryStore.recover(isolated, grant).id());
            DuoHistoryStore.complete(isolated, grant, trip, null);
            var upload = DuoHistoryStore.upload(isolated, id, grant);
            assertNotNull(upload);
            assertEquals(2, upload.getInt("version"));
            assertFalse(upload.toString().contains("points"));
            assertFalse(upload.toString().contains("52.111111"));
            JSONObject owner = upload.getJSONObject("owner");
            JSONObject original = new JSONObject(DuoHistoryStore.openTrip(isolated, uid, id, owner));
            assertEquals(3, original.getJSONArray("points").length());
            assertEquals(start, original.getJSONArray("points").getJSONArray(0).getLong(0));
            assertNull(DuoHistoryStore.recover(isolated, grant));
            DuoHistoryStore.stop(isolated, grant, false);
            assertNull(DuoHistoryStore.grant(isolated));
            assertNull(DuoHistoryStore.upload(isolated, id, grant));
            assertEquals(key.id(), DuoHistoryStore.ownerKey(isolated, uid, false).id());
        } finally {
            DuoHistoryStore.stop(isolated, grant, false);
        }
    }
}
