package com.belka.duonest.widget;

import android.animation.ValueAnimator;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.RemoteViews;
import com.belka.duonest.R;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

public final class PetWidgetProvider extends AppWidgetProvider {
    private static final ExecutorService WIDGET_UPDATES = Executors.newSingleThreadExecutor();
    private static final Map<Integer, Presentation> PRESENTED = new HashMap<>();
    private record Appearance(String room, String mood, String name, boolean sleeping, int animation,
                              String frameRevision, String remoteFrameRevision, String species, long revision) {}
    private record Presentation(Appearance appearance, WidgetSize.Layouts sizes, float fontScale, boolean allowMotion) {}
    private static ComponentName component(Context context) {
        return new ComponentName(context, PetWidgetProvider.class);
    }

    static boolean hasWidgets(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(component(context)).length > 0;
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        updateAsync(context);
        PetWidgetRefreshWorker.enqueue(context);
    }

    @Override
    public void onDisabled(Context context) {
        updateAsync(context);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        updateAsync(context);
    }

    private void updateAsync(Context context) {
        PendingResult pending = goAsync();
        WIDGET_UPDATES.execute(() -> {
            try { render(context.getApplicationContext()); }
            finally { pending.finish(); }
        });
    }

    static synchronized void render(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(component(context));
        PRESENTED.keySet().removeIf(id -> java.util.Arrays.stream(ids).noneMatch(installed -> installed == id));
        if (ids.length == 0) {
            PetWidgetFrames.retain(context, null);
            return;
        }

        JSONObject pet = DoodleWidgetStore.get(context).pet();
        boolean allowMotion = Build.VERSION.SDK_INT < 26 || ValueAnimator.areAnimatorsEnabled();
        float fontScale = Math.max(1, context.getResources().getConfiguration().fontScale);
        Appearance appearance = pet == null ? null : new Appearance(
            pet.optString("room"), pet.optString("mood"), pet.optString("name"), pet.optBoolean("sleeping"),
            pet.optInt("animation", -1), pet.optString("frameRevision"), pet.optString("remoteFrameRevision"),
            pet.optString("species"), pet.optLong("revision", -1));
        Map<Integer, Presentation> changes = new HashMap<>();
        for (int id : ids) {
            var presentation = new Presentation(appearance, WidgetSize.layouts(manager.getAppWidgetOptions(id)), fontScale, allowMotion);
            if (!presentation.equals(PRESENTED.get(id))) changes.put(id, presentation);
        }
        if (changes.isEmpty()) return;

        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_pet);
        String status = pet == null ? context.getString(R.string.widget_pet_empty)
            : pet.optString("mood", context.getString(R.string.widget_pet_empty));
        String name = pet == null ? context.getString(R.string.widget_pet_title)
            : pet.optString("name", context.getString(R.string.widget_pet_title));
        String label = name.isEmpty() ? status : name + " · " + status;
        views.setTextViewText(R.id.widget_pet_status, status);
        views.setContentDescription(R.id.widget_pet_status, label);
        String retained = null;
        if (pet != null) {
            boolean sleeping = pet.optBoolean("sleeping");
            views.setImageViewResource(R.id.widget_pet_room, roomImage(sleeping ? "bedroom" : pet.optString("room")));
            views.setViewVisibility(R.id.widget_pet_sleep_shade, sleeping ? android.view.View.VISIBLE : android.view.View.GONE);
            views.setTextViewCompoundDrawablesRelative(R.id.widget_pet_status,
                sleeping ? R.drawable.ic_widget_pet_moon : R.drawable.ic_widget_pet_leaf, 0, 0, 0);
            retained = setFrames(context, views, pet, allowMotion);
        } else {
            views.removeAllViews(R.id.widget_pet_frames);
            showMotion(views, false);
            views.setImageViewResource(R.id.widget_pet_still, R.drawable.widget_pet_awake);
            views.setImageViewResource(R.id.widget_pet_room, R.drawable.widget_pet_dining_room);
            views.setViewVisibility(R.id.widget_pet_sleep_shade, View.GONE);
            views.setTextViewCompoundDrawablesRelative(R.id.widget_pet_status, R.drawable.ic_widget_pet_leaf, 0, 0, 0);
        }
        WidgetTap.bind(context, views, "pet");
        float density = context.getResources().getDisplayMetrics().density;
        for (var change : changes.entrySet()) {
            int id = change.getKey();
            var presentation = change.getValue();
            RemoteViews sized = presentation.sizes().build(size -> {
                RemoteViews variant = views.clone();
                boolean showStatus = showStatus(size, fontScale);
                variant.setViewVisibility(R.id.widget_pet_status, showStatus ? View.VISIBLE : View.GONE);
                variant.setContentDescription(R.id.widget_tap_area, showStatus ? null : label);
                variant.setViewPadding(R.id.widget_pet_stage, 0,
                    showStatus ? Math.round((20 + 15 * fontScale) * density) : 0, 0, 0);
                return variant;
            });
            manager.updateAppWidget(id, sized);
            PRESENTED.put(id, presentation);
        }
        PetWidgetFrames.retain(context, retained);
    }

    static boolean showStatus(WidgetSize size, float fontScale) {
        return size.width() >= 96 * fontScale && size.height() >= 82 * fontScale;
    }

    private static String setFrames(Context context, RemoteViews views, JSONObject pet, boolean allowMotion) {
        views.removeAllViews(R.id.widget_pet_frames);
        Intent home = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
        ResolveInfo launcher = context.getPackageManager().resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY);
        if (launcher != null && launcher.activityInfo != null &&
            !"android".equals(launcher.activityInfo.packageName)) {
            PetWidgetFrames.Sequence sequence = PetWidgetFrames.load(context, pet, launcher.activityInfo.packageName, allowMotion);
            if (sequence != null) {
                if (sequence.images().size() == 1) {
                    showMotion(views, false);
                    views.setImageViewUri(R.id.widget_pet_still, sequence.images().get(0));
                    return sequence.revision();
                }
                for (Uri image : sequence.images()) {
                    RemoteViews frame = new RemoteViews(context.getPackageName(), R.layout.widget_pet_frame);
                    frame.setImageViewUri(R.id.widget_pet_portrait, image);
                    views.addView(R.id.widget_pet_frames, frame);
                }
                showMotion(views, true);
                return sequence.revision();
            }
        }
        showMotion(views, false);
        Bitmap still = PetWidgetFrames.still(context, pet);
        if (still != null) views.setImageViewBitmap(R.id.widget_pet_still, still);
        return null;
    }

    private static void showMotion(RemoteViews views, boolean animate) {
        views.setViewVisibility(R.id.widget_pet_still, animate ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_pet_frames, animate ? View.VISIBLE : View.GONE);
    }

    private static int roomImage(String room) {
        return switch (room) {
            case "bathroom" -> R.drawable.widget_pet_bathroom;
            case "bedroom" -> R.drawable.widget_pet_bedroom;
            case "game-room" -> R.drawable.widget_pet_game_room;
            default -> R.drawable.widget_pet_dining_room;
        };
    }
}
