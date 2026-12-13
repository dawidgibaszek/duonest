package com.belka.duonest.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.util.Base64;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.lang.reflect.Constructor;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PetWidgetOutfitTest {
    @Test
    public void missingCatPortraitDoesNotShowRabbitAtlas() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        JSONObject cat = new JSONObject().put("species", "cat").put("animation", 0);
        assertTrue(PetWidgetFrames.load(target, cat, true).isEmpty());
        assertNull(PetWidgetFrames.still(target, cat));
    }

    @Test
    public void keepsDressedPortraitUntilTheNewLoopIsReady() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File directory = File.createTempFile("pet-outfit-", ".test", target.getCacheDir());
        assertTrue(directory.delete() && directory.mkdir());
        Context storage = new ContextWrapper(target) {
            @Override public File getFilesDir() { return directory; }
            @Override public File getNoBackupFilesDir() { return directory; }
            @Override public SharedPreferences getSharedPreferences(String name, int mode) {
                return target.getSharedPreferences(directory.getName(), mode);
            }
        };
        Constructor<DoodleWidgetStore> constructor = DoodleWidgetStore.class.getDeclaredConstructor(Context.class);
        constructor.setAccessible(true);
        DoodleWidgetStore store = constructor.newInstance(storage);
        DoodleWidgetStore.Session account = new DoodleWidgetStore.Session("user", "profile", "pair", "");
        try {
            store.setSession(account);
            assertTrue(store.setPet(account, new JSONObject().put("animation", 0).put("species", "rabbit").put("revision", 2)));
            String frame = portrait(Color.MAGENTA);
            String calmKey = "motion:[\"rive-ios-v6\",\"pair:0\",\"rabbit\",2,[],0]";
            String[] chunk = new String[12];
            Arrays.fill(chunk, frame);
            long fetchVersion = store.petVersion();
            for (int offset = 0; offset < 96; offset += chunk.length) {
                assertEquals(offset == 84 ? 1 : 0,
                    store.setPetPortrait(account, new JSONArray(Arrays.asList(chunk)), 0, calmKey, offset, 96));
            }
            // A portrait rendered while a network read was in flight must survive
            // the merge without suppressing the latest status from the server.
            JSONObject fresh = new JSONObject().put("animation", 0).put("species", "rabbit")
                .put("revision", 2).put("name", "Figa");
            assertTrue(store.applyPetRefresh(account, fetchVersion, fresh, null));
            assertEquals("Figa", store.pet().getString("name"));
            assertEquals(calmKey, store.pet().getString("motionKey"));
            var calmLoop = PetWidgetFrames.load(target, store.pet(), true);
            assertTrue(calmLoop.stream().mapToInt(Bitmap::getByteCount).sum() <= 4_000_000);
            assertEquals(1, PetWidgetFrames.load(target, store.pet(), false).size());
            assertEquals(48, calmLoop.size());
            assertTrue(store.setPet(account, new JSONObject().put("animation", 60).put("mood", "Głodny")));
            JSONObject hungry = store.pet();
            assertEquals("Głodny", hungry.getString("mood"));
            var stillHungry = PetWidgetFrames.load(target, hungry, true);
            assertNotNull(stillHungry);
            assertEquals(1, stillHungry.size());
            assertTrue(store.setPet(account, new JSONObject().put("animation", 20).put("sleeping", true)));
            JSONObject retained = store.pet();
            assertNotNull(retained);
            assertEquals(0, retained.getInt("frameAnimation"));
            var fallback = PetWidgetFrames.load(target, retained, true);
            assertNotNull(fallback);
            assertEquals(1, fallback.size());
            assertPortraitColor(target, retained, Color.MAGENTA);

            String previewKey = "preview:[\"rive-care-v4\",20]";
            assertEquals(1, store.setPetPortrait(account, new JSONArray().put(portrait(Color.CYAN)), 20, previewKey, 0, 1));
            JSONObject preview = store.pet();
            assertNotNull(preview);
            assertEquals(previewKey, preview.getString("motionKey"));
            assertPortraitColor(target, preview, Color.CYAN);
            var previewMotion = PetWidgetFrames.load(target, preview, true);
            assertNotNull(previewMotion);
            assertEquals(1, previewMotion.size());
            var reducedMotion = PetWidgetFrames.load(target, preview, false);
            assertNotNull(reducedMotion);
            assertEquals(1, reducedMotion.size());

            assertTrue(store.setPet(account, new JSONObject().put("animation", 0)));
            assertEquals(1, store.setPetPortrait(account, new JSONArray().put(frame), 0, "preview:" + calmKey, 0, 1));
            String sleepKey = "motion:[\"rive-ios-v6\",\"pair:0\",\"rabbit\",2,[],20]";
            Arrays.fill(chunk, portrait(Color.CYAN));
            for (int offset = 0; offset < 96; offset += chunk.length) {
                assertEquals(offset == 84 ? 1 : 0,
                    store.setPetPortrait(account, new JSONArray(Arrays.asList(chunk)), 20, sleepKey, offset, 96));
            }
            assertEquals(sleepKey, store.sleepMotionKey());
            assertPortraitColor(target, store.pet(), Color.MAGENTA);
            assertTrue(store.setPet(account, new JSONObject().put("animation", 20).put("sleeping", true)));
            JSONObject asleep = store.pet();
            var sleepLoop = PetWidgetFrames.load(target, asleep, true);
            assertNotNull(sleepLoop);
            assertEquals(48, sleepLoop.size());
            assertPortraitColor(target, asleep, Color.CYAN);
            assertTrue(store.setPet(account, new JSONObject().put("animation", 0)));
            assertPortraitColor(target, store.pet(), Color.MAGENTA);
            JSONObject changed = new JSONObject().put("animation", 20).put("sleeping", true)
                .put("species", "rabbit").put("revision", 3);
            JSONObject remote = new JSONObject().put("key", "remote:rabbit:3:asleep")
                .put("image", portrait(Color.GREEN, 384, Bitmap.CompressFormat.PNG));
            long version = store.petVersion();
            assertFalse(store.applyPetRefresh(account, version - 1, changed, remote));
            assertTrue(store.applyPetRefresh(account, version, changed, remote));
            assertPortraitColor(target, store.pet(), Color.GREEN);
            var remoteMotion = PetWidgetFrames.load(target, store.pet(), true);
            assertNotNull(remoteMotion);
            assertEquals(1, remoteMotion.size());

            String nextSleepKey = "motion:[\"rive-ios-v6\",\"pair:0\",\"rabbit\",3,[],20]";
            assertEquals(1, store.setPetPortrait(account, new JSONArray().put(portrait(Color.CYAN)), 20, nextSleepKey, 0, 1));
            assertPortraitColor(target, store.pet(), Color.CYAN);
            store.setSession(null);
            assertNull(store.pet());
            assertEquals("", store.sleepMotionKey());
        } finally {
            for (File file : directory.listFiles()) file.delete();
            directory.delete();
            target.deleteSharedPreferences(directory.getName());
        }
    }

    private static String portrait(int color) {
        return portrait(color, PetWidgetFrames.SIZE, Bitmap.CompressFormat.WEBP);
    }

    private static String portrait(int color, int size, Bitmap.CompressFormat format) {
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Paint paint = new Paint();
        paint.setColor(color);
        new Canvas(bitmap).drawRect(size / 9f, size / 9f, size * 8 / 9f, size * 8 / 9f, paint);
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        assertTrue(bitmap.compress(format, 100, out));
        bitmap.recycle();
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
    }

    private static void assertPortraitColor(Context context, JSONObject pet, int color) {
        Bitmap bitmap = PetWidgetFrames.still(context, pet);
        assertNotNull(bitmap);
        int pixel = bitmap.getPixel(56, 56);
        bitmap.recycle();
        assertTrue(Math.abs(Color.red(color) - Color.red(pixel)) < 8);
        assertTrue(Math.abs(Color.green(color) - Color.green(pixel)) < 8);
        assertTrue(Math.abs(Color.blue(color) - Color.blue(pixel)) < 8);
    }
}
