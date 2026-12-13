package com.belka.duonest.widget;

import android.animation.ValueAnimator;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.Bitmap;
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
        synchronized (PetWidgetProvider.class) {
            for (int id : ids) PRESENTED.remove(id);
        }
        updateAsync(context);
        PetWidgetRefreshWorker.enqueue(context);
    }

    @Override
    public void onDisabled(Context context) {
        PetWidgetRefreshWorker.cancel(context);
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
        PetWidgetFrames.clearLegacyCache(context);
        if (ids.length == 0) return;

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
        views.setViewVisibility(R.id.widget_empty, pet == null ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_pet_room, pet == null ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_pet_stage, pet == null ? View.GONE : View.VISIBLE);
        if (pet != null) {
            boolean sleeping = pet.optBoolean("sleeping");
            views.setImageViewResource(R.id.widget_pet_room, roomImage(sleeping ? "bedroom" : pet.optString("room")));
            views.setViewVisibility(R.id.widget_pet_sleep_shade, sleeping ? android.view.View.VISIBLE : android.view.View.GONE);
            views.setTextViewCompoundDrawablesRelative(R.id.widget_pet_status,
                sleeping ? R.drawable.ic_widget_pet_moon : R.drawable.ic_widget_pet_leaf, 0, 0, 0);
            setFrames(context, views, pet, allowMotion);
        } else {
            views.removeAllViews(R.id.widget_pet_frames);
            showMotion(views, false);
            views.setViewVisibility(R.id.widget_pet_sleep_shade, View.GONE);
            views.setImageViewResource(R.id.widget_empty_icon, R.drawable.widget_pet_awake);
            views.setTextViewText(R.id.widget_header, name);
            views.setTextViewText(R.id.widget_empty_text, status);
        }
        WidgetTap.bind(context, views, "pet");
        float density = context.getResources().getDisplayMetrics().density;
        for (var change : changes.entrySet()) {
            int id = change.getKey();
            var presentation = change.getValue();
            RemoteViews sized = presentation.sizes().build(size -> {
                RemoteViews variant = views.clone();
                boolean showStatus = pet != null && showStatus(size, fontScale);
                boolean roomy = size.width() >= 150 * fontScale && size.height() >= 132 * fontScale;
                if (pet == null) {
                    variant.setViewVisibility(R.id.widget_header, roomy ? View.VISIBLE : View.GONE);
                    variant.setViewVisibility(R.id.widget_empty_text, showStatus(size, fontScale) ? View.VISIBLE : View.GONE);
                    int inset = Math.round(2 * density);
                    variant.setViewPadding(R.id.widget_empty_icon, inset, inset, inset, inset);
                } else if (roomy && label.length() <= 20) {
                    variant.setTextViewText(R.id.widget_pet_status, label);
                }
                variant.setViewVisibility(R.id.widget_pet_status, showStatus ? View.VISIBLE : View.GONE);
                variant.setContentDescription(R.id.widget_tap_area, showStatus ? null : label);
                variant.setViewPadding(R.id.widget_pet_stage, 0,
                    showStatus ? Math.round((20 + 15 * fontScale) * density) : 0, 0, 0);
                return variant;
            });
            manager.updateAppWidget(id, sized);
            PRESENTED.put(id, presentation);
        }
    }

    static boolean showStatus(WidgetSize size, float fontScale) {
        return size.width() >= 96 * fontScale && size.height() >= 82 * fontScale;
    }

    private static void setFrames(Context context, RemoteViews views, JSONObject pet, boolean allowMotion) {
        views.removeAllViews(R.id.widget_pet_frames);
        var images = PetWidgetFrames.load(context, pet, allowMotion);
        showMotion(views, images.size() > 1);
        if (images.isEmpty()) {
            views.setImageViewResource(R.id.widget_pet_still, R.drawable.ic_widget_paw);
        } else if (images.size() == 1) {
            views.setImageViewBitmap(R.id.widget_pet_still, images.get(0));
        } else {
            for (Bitmap image : images) {
                RemoteViews frame = new RemoteViews(context.getPackageName(), R.layout.widget_pet_frame);
                frame.setImageViewBitmap(R.id.widget_pet_portrait, image);
                views.addView(R.id.widget_pet_frames, frame);
            }
        }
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
