package com.belka.duonest.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.ContextWrapper;
import android.content.SharedPreferences;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.belka.duonest.R;
import java.io.File;
import java.util.UUID;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PartnerLocationOrderTest {
    @Test
    public void aLateReadCannotRestoreARevokedPosition() throws Exception {
        var target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        String scope = "partner-location-test-" + UUID.randomUUID();
        File directory = new File(target.getCacheDir(), scope);
        assertTrue(directory.mkdir());
        var context = new ContextWrapper(target) {
            @Override public File getNoBackupFilesDir() {
                return directory;
            }

            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return super.getSharedPreferences(scope, mode);
            }
        };
        DoodleWidgetStore store = new DoodleWidgetStore(context);
        DoodleWidgetStore.Session session = new DoodleWidgetStore.Session("viewer", "profile", "nest", "credential");
        store.setSession(session);
        try {
            long now = System.currentTimeMillis();
            JSONObject fix = fix().put("expires_at", now + 60_000);
            JSONObject pending = new JSONObject().put("requestId", "test-request").put("status", "pending")
                .put("expiresAt", now + 10_000);
            JSONObject located = new JSONObject().put("location", fix).put("readAt", 10)
                .put("request", pending).put("distanceMeters", 1234).put("distanceExpiresAt", now + 30_000);
            store.setPartnerLocation(session, located);
            store = new DoodleWidgetStore(context);
            assertNotNull(store.partnerLocation());
            assertEquals(fix.getLong("captured_at"), store.partnerLocation().capturedAt);
            assertEquals(1234, store.partnerLocation().distanceMeters, 0);
            assertEquals(now + 30_000, store.partnerLocation().distanceExpiresAt);
            assertEquals(R.string.widget_location_pending, store.locationRequest().label(now));
            assertEquals(R.string.widget_location_no_answer, store.locationRequest().label(now + 10_000));
            store.setPartnerLocation(session, new JSONObject().put("readAt", 11));
            store = new DoodleWidgetStore(context);
            store.setPartnerLocation(session, located);
            store.setPartnerLocation(session, located.put("readAt", 11));
            assertNull(store.partnerLocation());
            assertNull(store.locationRequest());
            store.setPartnerLocation(session, located.put("readAt", 12));
            assertNotNull(store.partnerLocation());
            JSONObject completed = new JSONObject().put("requestId", "test-request").put("status", "completed")
                .put("expiresAt", now + 10_000);
            store.setPartnerLocation(session, new JSONObject().put("location", fix).put("readAt", 13).put("request", completed));
            assertNull(store.locationRequest());
            assertEquals(0, store.partnerLocation().distanceExpiresAt);
        } finally {
            store.setSession(null);
            target.deleteSharedPreferences(scope);
            directory.delete();
        }
    }

    @Test
    public void oldFixRequiresAnExplicitUnexpiredWidgetCacheDeadline() throws Exception {
        JSONObject fix = fix();
        long now = System.currentTimeMillis();
        assertNull(PartnerLocation.fromJson(fix));
        assertNull(PartnerLocation.fromJson(fix.put("expires_at", now - 1)));
        assertNull(PartnerLocation.fromJson(fix.put("expires_at", now + 24 * 60 * 60_000L)));
        long capturedAt = now - 2 * 60 * 60_000L;
        PartnerLocation previous = PartnerLocation.fromJson(fix.put("captured_at", capturedAt)
            .put("expires_at", now + 60 * 60_000L), 1234, now + 30_000);
        assertNotNull(previous);
        assertEquals(capturedAt, previous.capturedAt);
        assertEquals(now + 60 * 60_000L, previous.expiresAt);
        assertTrue(previous.distanceExpiresAt <= now);
    }

    private static JSONObject fix() throws Exception {
        return new JSONObject().put("latitude", 52).put("longitude", 21)
            .put("captured_at", System.currentTimeMillis());
    }
}
