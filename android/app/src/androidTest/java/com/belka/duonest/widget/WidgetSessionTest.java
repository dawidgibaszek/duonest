package com.belka.duonest.widget;

import static org.junit.Assert.*;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.util.UUID;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class WidgetSessionTest {
    private final String scope = "widget-test-" + UUID.randomUUID();
    private Context context;
    private File directory;
    private DoodleWidgetStore store;
    private final DoodleWidgetStore.Session initial =
        new DoodleWidgetStore.Session("viewer", "profile", "nest", "credential");

    @Before
    public void start() {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        directory = new File(target.getCacheDir(), scope);
        assertTrue(directory.mkdir());
        context = new ContextWrapper(target) {
            @Override public File getFilesDir() { return directory; }
            @Override public File getNoBackupFilesDir() { return directory; }
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return target.getSharedPreferences(scope, mode);
            }
        };
        store = new DoodleWidgetStore(context);
        store.setAppSession(initial, "Ada");
    }

    @After
    public void finish() {
        store.setSession(null);
        context.deleteSharedPreferences(scope);
        directory.delete();
    }

    @Test
    public void renewalSupersedesLateDenialButProfileEditsDoNot() throws Exception {
        store.setPet(initial, new JSONObject().put("name", "Figa"));
        store.setDoodle(initial, drawing());
        long now = System.currentTimeMillis();
        JSONObject fix = new JSONObject().put("latitude", 52).put("longitude", 21)
            .put("captured_at", now).put("expires_at", now + 60_000);
        store.setPartnerLocation(initial, new JSONObject().put("location", fix).put("readAt", 10));

        var renewed = DoodleWidgetStore.Session.fromJson(initial.toJson());
        store.setAppSession(renewed, "Ada");
        assertFalse(store.clearRevokedSession(initial));
        assertNotNull(store.pet());
        assertNotNull(store.partnerLocation());
        assertEquals(1, store.snapshot().strokes.size());

        store.setAppSession(new DoodleWidgetStore.Session("viewer", "profile", "nest", ""), "Jo");
        assertEquals("Jo", store.partnerName());
        assertTrue(store.clearRevokedSession(renewed));
        store = new DoodleWidgetStore(context);
        assertNull(store.session());
        assertNull(store.pet());
        assertNull(store.partnerLocation());
        assertTrue(store.snapshot().strokes.isEmpty());
        assertEquals("", store.partnerName());
    }

    @Test
    public void lateFetchCannotUndoLocalClearOrReplaceAnotherAccountsData() throws Exception {
        store.setDoodle(initial, drawing());
        long beforeClear = store.doodleRevision();
        store.setDoodle(initial, null);
        store.applyRefresh(initial, beforeClear, drawing());
        assertTrue(store.snapshot().strokes.isEmpty());

        var next = new DoodleWidgetStore.Session("other", "second", "other-nest", "new");
        store.setAppSession(next, "Jo");
        store.applyRefresh(initial, store.doodleRevision(), drawing());
        assertFalse(store.applyPetRefresh(initial, store.petVersion(), new JSONObject(), null));
        assertFalse(store.clearRevokedSession(initial));
        assertTrue(store.snapshot().strokes.isEmpty());
        assertSame(next, store.session());
    }

    private static JSONObject drawing() throws Exception {
        JSONObject line = new JSONObject().put("points", new JSONArray("[0,0,1,1]"))
            .put("color", "#000000").put("width", 2);
        return new JSONObject().put("id", "nest~2026-01-02~partner")
            .put("updated_at", "2026-01-02T10:00:00Z").put("strokes", new JSONArray().put(line));
    }
}
