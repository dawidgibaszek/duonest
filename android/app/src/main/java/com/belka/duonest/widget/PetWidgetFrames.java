package com.belka.duonest.widget;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.belka.duonest.R;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

final class PetWidgetFrames {
    static final int SIZE = 216;
    static final int SLEEP_ANIMATION = 20;
    private static final int COLUMNS = 8;
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private static final String SAVED_REVISION = "[0-9a-f-]{36}";

    // Bind pixels to RemoteViews so launcher restarts cannot invalidate file grants.
    // Sample 24 fps source loops at 12 fps (see widget_pet.xml) with a fixed memory ceiling.
    static List<Bitmap> load(Context context, JSONObject pet, boolean animate) {
        JSONArray saved = currentFrames(pet);
        if (!animate || (saved != null && saved.length() == 1) ||
            (saved == null && (readRemotePortrait(pet) != null || decodeFrame(fallbackFrame(pet)) != null ||
                !hasBundledPortrait(pet)))) return single(context, pet);

        int animation = animation(pet);
        int count = frameCount(animation) / 2;
        var metrics = context.getResources().getDisplayMetrics();
        int budget = Math.min(4_000_000, metrics.widthPixels * metrics.heightPixels * 2);
        // Before Android 12 we cannot explicitly move pixel data to shared memory.
        if (Build.VERSION.SDK_INT < 31) budget = Math.min(640_000, budget);
        int side = (int) Math.sqrt(budget / (4 * count));
        if (side < 48) return single(context, pet);
        List<Bitmap> images = new ArrayList<>(count);
        Bitmap atlas = saved == null ? BitmapFactory.decodeResource(context.getResources(), atlasResource(animation)) : null;
        try {
            for (int frame = 0; frame < count * 2; frame += 2) {
                Bitmap tile;
                if (saved != null) {
                    byte[] data = decodeFrame(saved.optString(frame));
                    if (data == null) return single(context, pet);
                    tile = BitmapFactory.decodeByteArray(data, 0, data.length);
                } else {
                    if (atlas == null) return single(context, pet);
                    tile = Bitmap.createBitmap(atlas, frame % COLUMNS * SIZE, frame / COLUMNS * SIZE, SIZE, SIZE);
                }
                if (tile == null) return single(context, pet);
                Bitmap scaled = Bitmap.createScaledBitmap(tile, side, side, true);
                if (tile != scaled) tile.recycle();
                Bitmap image = Build.VERSION.SDK_INT >= 31 ? scaled.asShared() : scaled;
                if (image != scaled) scaled.recycle();
                images.add(image);
            }
            return images;
        } finally {
            if (atlas != null) atlas.recycle();
        }
    }

    private static List<Bitmap> single(Context context, JSONObject pet) {
        Bitmap image = still(context, pet);
        return image == null ? java.util.Collections.emptyList() : java.util.Collections.singletonList(image);
    }

    // Only the default rabbit has a bundled animation atlas.
    private static boolean hasBundledPortrait(JSONObject pet) {
        return "rabbit".equals(pet.optString("species", "rabbit"));
    }

    static Bitmap still(Context context, JSONObject pet) {
        JSONArray saved = currentFrames(pet);
        byte[] data = saved == null ? readRemotePortrait(pet) : decodeFrame(saved.optString(0));
        if (saved == null && data == null) data = decodeFrame(fallbackFrame(pet));
        Bitmap portrait = data != null ? BitmapFactory.decodeByteArray(data, 0, data.length) : null;
        if (portrait == null) {
            if (!hasBundledPortrait(pet)) return null;
            Bitmap atlas = BitmapFactory.decodeResource(context.getResources(), atlasResource(animation(pet)));
            if (atlas == null) return null;
            portrait = Bitmap.createBitmap(atlas, 0, 0, SIZE, SIZE);
            atlas.recycle();
        }
        Bitmap result = Bitmap.createScaledBitmap(portrait, 112, 112, true);
        portrait.recycle();
        return result;
    }

    static void clearLegacyCache(Context context) {
        File[] versions = cache(context).listFiles();
        if (versions == null) return;
        for (File version : versions) {
            File[] files = version.listFiles();
            if (files != null) {
                for (File file : files) {
                    context.revokeUriPermission(FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file), READ);
                    file.delete();
                }
            }
            version.delete();
        }
        cache(context).delete();
    }

    private static File cache(Context context) {
        return new File(context.getCacheDir(), "pet_widget_frames");
    }

    private static JSONArray currentFrames(JSONObject pet) {
        JSONArray saved = pet.optJSONArray("frames");
        int animation = animation(pet);
        int capturedAnimation = pet.optInt("frameAnimation", animation);
        JSONArray key = motionKey(pet.optString("motionKey"));
        return saved != null && capturedAnimation == animation &&
            key != null && matchesAppearance(pet, key) &&
            pet.optInt("frameResolution") == SIZE && pet.optString("frameRevision").matches(SAVED_REVISION) &&
            (saved.length() == 1 || saved.length() == frameCount(capturedAnimation)) ? saved : null;
    }

    private static JSONArray motionKey(String value) {
        if (value.startsWith("motion:")) value = value.substring("motion:".length());
        if (value.startsWith("preview:")) value = value.substring("preview:".length());
        try {
            JSONArray key = new JSONArray(value);
            return switch (key.optString(0)) {
                case "rive-ios-v6", "rive-care-v3", "rive-care-v4", "rive-care-v5" -> key;
                default -> null;
            };
        } catch (org.json.JSONException error) { return null; }
    }

    private static boolean matchesAppearance(JSONObject pet, JSONArray key) {
        String species = pet.optString("species", pet.optString("remoteSpecies"));
        long revision = pet.optLong("revision", pet.optLong("remoteRevision", -1));
        return (species.isEmpty() || species.equals(key.optString(2))) &&
            (revision < 0 || revision == key.optLong(3, -1));
    }

    private static byte[] readRemotePortrait(JSONObject pet) {
        if (!pet.optString("remoteSpecies").equals(pet.optString("species")) ||
            pet.optLong("remoteRevision", -1) != pet.optLong("revision", -1)) return null;
        String encoded = pet.optString("remotePortrait");
        if (encoded.isEmpty() || encoded.length() > 512_000) return null;
        try {
            byte[] data = Base64.decode(encoded, Base64.DEFAULT);
            var bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, bounds);
            return bounds.outWidth == 384 && bounds.outHeight == 384 && "image/png".equals(bounds.outMimeType) ? data : null;
        } catch (IllegalArgumentException error) { return null; }
    }

    private static String fallbackFrame(JSONObject pet) {
        JSONArray previousLoop = pet.optJSONArray("frames");
        JSONArray key = motionKey(pet.optString("motionKey"));
        String species = key == null ? "" : key.optString(2);
        if (!species.isEmpty() && !species.equals(pet.optString("species", species))) return "";
        return previousLoop != null && pet.optInt("frameResolution") == SIZE ? previousLoop.optString(0) : "";
    }

    private static byte[] decodeFrame(String encoded) {
        if (encoded.isEmpty() || encoded.length() > 32_000) return null;
        try {
            byte[] bytes = Base64.decode(encoded, Base64.DEFAULT);
            BitmapFactory.Options bounds = new BitmapFactory.Options();
            bounds.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
            return bounds.outWidth == SIZE && bounds.outHeight == SIZE && "image/webp".equals(bounds.outMimeType) ? bytes : null;
        } catch (IllegalArgumentException error) {
            return null;
        }
    }

    private static int animation(JSONObject pet) {
        return pet.optInt("animation", pet.optBoolean("sleeping") ? SLEEP_ANIMATION : 0);
    }

    private static int frameCount(int animation) {
        return switch (animation) {
            case 120, 140, 180, 240, 260 -> 72;
            default -> 96;
        };
    }

    private static int atlasResource(int animation) {
        return switch (animation) {
            case SLEEP_ANIMATION -> R.drawable.widget_pet_motion_20;
            case 40 -> R.drawable.widget_pet_motion_40;
            case 60 -> R.drawable.widget_pet_motion_60;
            case 80 -> R.drawable.widget_pet_motion_80;
            case 120 -> R.drawable.widget_pet_motion_120;
            case 140 -> R.drawable.widget_pet_motion_140;
            case 160 -> R.drawable.widget_pet_motion_160;
            case 180 -> R.drawable.widget_pet_motion_180;
            case 200 -> R.drawable.widget_pet_motion_200;
            case 220 -> R.drawable.widget_pet_motion_220;
            case 240 -> R.drawable.widget_pet_motion_240;
            case 260 -> R.drawable.widget_pet_motion_260;
            default -> R.drawable.widget_pet_motion_0;
        };
    }
}
