package com.belka.duonest.widget;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PartnerLocationOrderTest {
    @Test
    public void aLateReadCannotRestoreARevokedPosition() throws Exception {
        DoodleWidgetStore store = new DoodleWidgetStore(InstrumentationRegistry.getInstrumentation().getContext());
        DoodleWidgetStore.Session session = new DoodleWidgetStore.Session("viewer", "profile", "nest", "credential");
        store.setSession(session);
        try {
            JSONObject fix = new JSONObject().put("latitude", 52).put("longitude", 21)
                .put("captured_at", System.currentTimeMillis());
            JSONObject located = new JSONObject().put("location", fix).put("readAt", 10);
            store.setPartnerLocation(session, located, false, null);
            assertNotNull(store.partnerLocation());
            store.setPartnerLocation(session, new JSONObject().put("readAt", 11), false, null);
            store.setPartnerLocation(session, located, false, null);
            assertNull(store.partnerLocation());
            store.setPartnerLocation(session, located.put("readAt", 12), false, null);
            assertNotNull(store.partnerLocation());
        } finally {
            store.setSession(null);
        }
    }
}
