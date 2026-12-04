package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.location.Location;
import android.os.SystemClock;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DuoLocationConsentTest {
    @Test
    public void continuousConsentKeepsTheDeviceCredentialBoundToItsGrant() {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String scope = "test-android-location-device-" + UUID.randomUUID();
        Context context = isolatedPreferences(target, scope);
        String grant = scope + "-continuous";
        String uid = "synthetic+viewer@example.test";
        String secret = "synthetic-device-secret";
        long sessionExpiresAt = 253402300799000L;
        try {
            assertFalse(DuoLocationWorker.setGrant(context, grant, sessionExpiresAt, null, secret));
            assertTrue(DuoLocationWorker.setGrant(context, grant, sessionExpiresAt, uid, secret));
            assertEquals(sessionExpiresAt, DuoLocationWorker.workDeadline(context, grant, Long.MAX_VALUE));
            assertNull(DuoLocationWorker.deviceAccess(context, "another-grant"));
            SharedPreferences prefs = context.getSharedPreferences("duonest-location", Context.MODE_PRIVATE);
            assertNotNull(prefs.getString("sealedDeviceSecret", null));
            assertFalse(prefs.getAll().containsValue(secret));
            assertTrue(DuoLocationWorker.setGrant(context, grant, sessionExpiresAt, uid, null));
            var stored = DuoLocationWorker.deviceAccess(context, grant);
            assertNotNull(stored);
            assertEquals(uid, stored.uid());
            assertEquals(secret, stored.secret());
            assertFalse(DuoLocationWorker.setGrant(context, grant, sessionExpiresAt, "other-account", null));
            assertTrue(DuoLocationWorker.setGrant(context, "new-grant", sessionExpiresAt, uid, null));
            assertNull(DuoLocationWorker.deviceAccess(context, "new-grant"));
            assertNull(prefs.getString("sealedDeviceSecret", null));
            assertTrue(DuoLocationWorker.setGrant(context, "new-grant", sessionExpiresAt, uid, secret));
            assertTrue(DuoLocationWorker.setGrant(context, null, 0, null, null));
            assertNull(DuoLocationWorker.deviceAccess(context, "new-grant"));
            assertNull(prefs.getString("sealedDeviceSecret", null));
            assertNull(prefs.getString("userId", null));
        } finally {
            DuoLocationWorker.setGrant(context, null, 0, null, null);
            target.deleteSharedPreferences(scope);
        }
    }

    @Test
    public void rejectsAFixCapturedBeforeTheClaimedRequestStarted() {
        long started = SystemClock.elapsedRealtimeNanos();
        Location fix = new Location("test");
        fix.setAccuracy(10);
        fix.setElapsedRealtimeNanos(started - 1);
        assertTrue(DuoLocationWorker.usable(fix, 0));
        assertFalse(DuoLocationWorker.usable(fix, started));
        fix.setElapsedRealtimeNanos(started);
        assertTrue(DuoLocationWorker.usable(fix, started));
    }

    @Test
    public void schedulesAClaimWithoutALegacyCredentialOnlyWhileTheGrantIsActive() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String grant = "test-android-location-request-" + UUID.randomUUID();
        Context context = isolatedPreferences(target, grant);
        WorkManager manager = WorkManager.getInstance(target);
        String name = "duonest-location-request:" + grant + ":claim:";
        long now = System.currentTimeMillis();
        String expired = "a".repeat(32);
        String current = "b".repeat(32);
        try {
            assertTrue(DuoLocationWorker.setGrant(context, grant, now + 60_000, "synthetic-uid", "synthetic-device-secret"));
            DuoLocationWorker.enqueue(context, Map.of("requestId", expired, "expiresAt", Long.toString(now - 1)));
            assertTrue(manager.getWorkInfosForUniqueWork(name + expired).get(10, TimeUnit.SECONDS).isEmpty());
            DuoLocationWorker.enqueue(context, Map.of("requestId", current, "expiresAt", Long.toString(now + 30_000)));
            assertEquals(1, manager.getWorkInfosForUniqueWork(name + current).get(10, TimeUnit.SECONDS).size());
        } finally {
            DuoLocationWorker.setGrant(context, null, 0, null, null);
            target.deleteSharedPreferences(grant);
        }
    }

    @Test
    public void stopCancelsWorkAndTheSavedConsentCapsCredentialDeadlines() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String grant = "test-android-location-consent-" + UUID.randomUUID();
        Context context = isolatedPreferences(target, grant);
        long sessionExpiresAt = System.currentTimeMillis() + 60_000;
        try {
            assertTrue(DuoLocationWorker.setGrant(context, grant, sessionExpiresAt, null, null));
            assertTrue(DuoLocationWorker.setGrant(context, grant, sessionExpiresAt + 30_000, null, null));
            assertEquals(sessionExpiresAt, DuoLocationWorker.workDeadline(context, grant, sessionExpiresAt + 30_000));
            assertEquals(sessionExpiresAt - 10_000, DuoLocationWorker.workDeadline(context, grant, sessionExpiresAt - 10_000));
            assertEquals(0, DuoLocationWorker.workDeadline(context, "old-grant", sessionExpiresAt));
            assertEquals(sessionExpiresAt, context.getSharedPreferences("duonest-location", Context.MODE_PRIVATE)
                .getLong("sessionExpiresAt", 0));

            WorkManager manager = WorkManager.getInstance(context);
            OneTimeWorkRequest queued = new OneTimeWorkRequest.Builder(DuoLocationWorker.class)
                .addTag("duonest-location-request:" + grant)
                .setInitialDelay(1, TimeUnit.HOURS)
                .build();
            manager.enqueue(queued).getResult().get(10, TimeUnit.SECONDS);
            assertTrue(DuoLocationWorker.setGrant(context, null, 0, null, null));
            assertNull(DuoLocationWorker.grant(context));
            assertEquals(0, DuoLocationWorker.workDeadline(context, grant, sessionExpiresAt));
            assertEquals(WorkInfo.State.CANCELLED, manager.getWorkInfoById(queued.getId()).get(10, TimeUnit.SECONDS).getState());
        } finally {
            DuoLocationWorker.setGrant(context, null, 0, null, null);
            target.deleteSharedPreferences(grant);
        }
    }

    private static Context isolatedPreferences(Context target, String scope) {
        return new ContextWrapper(target) {
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences(scope, mode);
            }
        };
    }
}
