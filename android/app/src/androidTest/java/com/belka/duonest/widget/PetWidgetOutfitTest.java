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
        String revision = null;
        String previewRevision = null;
        String sleepRevision = null;
        String remoteRevision = null;
        try {
            store.setSession(account);
            assertTrue(store.setPet(account, new JSONObject().put("animation", 0).put("species", "rabbit").put("revision", 2)));
            String frame = portrait(Color.MAGENTA);
            String calmKey = "motion:[\"rive-ios-v6\",\"pair:0\",\"rabbit\",2,[],0]";
            String[] chunk = new String[12];
            Arrays.fill(chunk, frame);
            for (int offset = 0; offset < 96; offset += chunk.length) {
                assertEquals(offset == 84 ? 1 : 0,
                    store.setPetPortrait(account, new JSONArray(Arrays.asList(chunk)), 0, calmKey, offset, 96));
            }
            PetWidgetFrames.Sequence calmLoop = PetWidgetFrames.load(target, store.pet(), target.getPackageName(), true);
            assertNotNull(calmLoop);
            assertEquals(96, calmLoop.images().size());
            String calmRevision = calmLoop.revision();
            try {
                assertTrue(store.setPet(account, new JSONObject().put("animation", 60).put("mood", "Głodny")));
                JSONObject hungry = store.pet();
                assertEquals("Głodny", hungry.getString("mood"));
                PetWidgetFrames.Sequence stillHungry = PetWidgetFrames.load(target, hungry, target.getPackageName(), true);
                assertNotNull(stillHungry);
                assertEquals(1, stillHungry.images().size());
                revision = stillHungry.revision();
            } finally {
                deleteFrameCache(target, calmRevision);
            }
            assertTrue(store.setPet(account, new JSONObject().put("animation", 20).put("sleeping", true)));
            JSONObject retained = store.pet();
            assertNotNull(retained);
            assertEquals(0, retained.getInt("frameAnimation"));
            PetWidgetFrames.Sequence fallback = PetWidgetFrames.load(target, retained, target.getPackageName(), true);
            assertNotNull(fallback);
            revision = fallback.revision();
            assertEquals(1, fallback.images().size());
            assertTrue(new File(target.getCacheDir(), "pet_widget_frames/" + revision + "/0.webp").isFile());
            assertPortraitColor(target, retained, Color.MAGENTA);

            String previewKey = "preview:[\"rive-care-v4\",20]";
            assertEquals(1, store.setPetPortrait(account, new JSONArray().put(portrait(Color.CYAN)), 20, previewKey, 0, 1));
            JSONObject preview = store.pet();
            assertNotNull(preview);
            assertEquals(previewKey, preview.getString("motionKey"));
            assertPortraitColor(target, preview, Color.CYAN);
            PetWidgetFrames.Sequence previewMotion = PetWidgetFrames.load(target, preview, target.getPackageName(), true);
            assertNotNull(previewMotion);
            previewRevision = previewMotion.revision();
            assertEquals(1, previewMotion.images().size());
            PetWidgetFrames.Sequence reducedMotion = PetWidgetFrames.load(target, preview, target.getPackageName(), false);
            assertNotNull(reducedMotion);
            assertEquals(1, reducedMotion.images().size());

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
            sleepRevision = asleep.getString("frameRevision");
            PetWidgetFrames.Sequence sleepLoop = PetWidgetFrames.load(target, asleep, target.getPackageName(), true);
            assertNotNull(sleepLoop);
            assertEquals(96, sleepLoop.images().size());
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
            PetWidgetFrames.Sequence remoteMotion = PetWidgetFrames.load(target, store.pet(), target.getPackageName(), true);
            assertNotNull(remoteMotion);
            remoteRevision = remoteMotion.revision();
            assertEquals(1, remoteMotion.images().size());

            String nextSleepKey = "motion:[\"rive-ios-v6\",\"pair:0\",\"rabbit\",3,[],20]";
            assertEquals(1, store.setPetPortrait(account, new JSONArray().put(portrait(Color.CYAN)), 20, nextSleepKey, 0, 1));
            assertPortraitColor(target, store.pet(), Color.CYAN);
            store.setSession(null);
            assertNull(store.pet());
            assertEquals("", store.sleepMotionKey());
        } finally {
            deleteFrameCache(target, revision);
            deleteFrameCache(target, previewRevision);
            deleteFrameCache(target, sleepRevision);
            deleteFrameCache(target, remoteRevision);
            for (File file : directory.listFiles()) file.delete();
            directory.delete();
            target.deleteSharedPreferences(directory.getName());
        }
    }

    private static void deleteFrameCache(Context context, String revision) {
        if (revision == null) return;
        File directory = new File(context.getCacheDir(), "pet_widget_frames/" + revision);
        File[] images = directory.listFiles();
        if (images != null) for (File image : images) image.delete();
        directory.delete();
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
