package com.belka.duonest.widget;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Build;
import android.util.AtomicFile;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.belka.duonest.R;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

final class PetWidgetFrames {
    static final int SIZE = 216;
    static final int SLEEP_ANIMATION = 20;
    private static final int COLUMNS = 8;
    private static final int READ = Intent.FLAG_GRANT_READ_URI_PERMISSION;
    private static final String RIG_REVISION = "rig-care-v3-";
    private static final String PORTRAIT_REVISION = "portrait-still-v2-";
    private static final String SAVED_REVISION = "[0-9a-f-]{36}";

    record Sequence(String revision, List<Uri> images) {}

    static Sequence load(Context context, JSONObject pet, String launcher, boolean animate) {
        JSONArray saved = currentFrames(pet);
        byte[] remote = saved == null ? readRemotePortrait(pet) : null;
        byte[] portrait = saved == null ? remote != null ? remote : decodeFrame(fallbackFrame(pet)) : null;
        int animation = animation(pet);
        int count = !animate || portrait != null ? 1 : saved != null ? saved.length() : frameCount(animation);
        String revision;
        if (saved != null || portrait != null) {
            String savedRevision = pet.optString(remote == null ? "frameRevision" : "remoteFrameRevision");
            if (!savedRevision.matches(SAVED_REVISION)) return null;
            revision = portrait != null ? PORTRAIT_REVISION + savedRevision : savedRevision;
        } else {
            revision = RIG_REVISION + animation;
        }
        File directory = new File(cache(context), revision);
        if (!directory.isDirectory() && !directory.mkdirs()) return null;

        List<Uri> images = new ArrayList<>(count);
        Bitmap source = null;
        try {
            for (int frame = 0; frame < count; frame++) {
                File file = new File(directory, frame + ".webp");
                if (!file.isFile()) {
                    byte[] data = saved != null ? decodeFrame(saved.optString(frame)) : remote == null ? portrait : null;
                    if (saved != null && data == null) return null;
                    if (data == null && source == null) {
                        source = portrait != null ? BitmapFactory.decodeByteArray(portrait, 0, portrait.length)
                            : BitmapFactory.decodeResource(context.getResources(), atlasResource(animation));
                    }
                    writeFrame(file, data, source, frame, portrait != null);
                }
                Uri uri = contentUri(context, file);
                context.grantUriPermission(launcher, uri, READ);
                images.add(uri);
            }
            return new Sequence(revision, images);
        } catch (IOException | IllegalArgumentException | SecurityException error) {
            return null;
        } finally {
            if (source != null) source.recycle();
        }
    }

    static Bitmap still(Context context, JSONObject pet) {
        JSONArray saved = currentFrames(pet);
        byte[] data = saved == null ? readRemotePortrait(pet) : decodeFrame(saved.optString(0));
        if (saved == null && data == null) data = decodeFrame(fallbackFrame(pet));
        Bitmap portrait = data != null ? BitmapFactory.decodeByteArray(data, 0, data.length) : null;
        if (portrait == null) {
            Bitmap atlas = BitmapFactory.decodeResource(context.getResources(), atlasResource(animation(pet)));
            if (atlas == null) return null;
            portrait = Bitmap.createBitmap(atlas, 0, 0, SIZE, SIZE);
            atlas.recycle();
        }
        Bitmap result = Bitmap.createScaledBitmap(portrait, 112, 112, true);
        portrait.recycle();
        return result;
    }

    static void retain(Context context, String active) {
        File[] versions = cache(context).listFiles();
        if (versions == null) return;
        for (File version : versions) {
            if (version.getName().equals(active)) continue;
            File[] files = version.listFiles();
            if (files != null) {
                for (File file : files) {
                    context.revokeUriPermission(contentUri(context, file), READ);
                    file.delete();
                }
            }
            version.delete();
        }
    }

    private static File cache(Context context) {
        return new File(context.getCacheDir(), "pet_widget_frames");
    }

    private static Uri contentUri(Context context, File file) {
        return FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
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

    private static void writeFrame(File file, byte[] data, Bitmap source, int frame, boolean portrait) throws IOException {
        AtomicFile atomic = new AtomicFile(file);
        FileOutputStream out = atomic.startWrite();
        try {
            if (data != null) out.write(data);
            else {
                if (source == null) throw new IOException("Missing pet animation");
                Bitmap tile = portrait ? Bitmap.createScaledBitmap(source, SIZE, SIZE, true)
                    : Bitmap.createBitmap(source, frame % COLUMNS * SIZE, frame / COLUMNS * SIZE, SIZE, SIZE);
                try {
                    Bitmap.CompressFormat format = Build.VERSION.SDK_INT >= 30
                        ? Bitmap.CompressFormat.WEBP_LOSSY : Bitmap.CompressFormat.WEBP;
                    if (!tile.compress(format, 90, out)) throw new IOException("Could not encode pet frame");
                } finally {
                    if (tile != source) tile.recycle();
                }
            }
            atomic.finishWrite(out);
        } catch (IOException | RuntimeException error) {
            atomic.failWrite(out);
            throw error;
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
