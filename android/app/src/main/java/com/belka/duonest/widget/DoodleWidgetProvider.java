package com.belka.duonest.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;
import androidx.annotation.Nullable;
import com.belka.duonest.R;
import java.util.List;

/** Widgets showing the latest saved drawing from the other account. */
public class DoodleWidgetProvider extends AppWidgetProvider {

    private static final long MIN_RENDER_INTERVAL_MS = 120;
    private static final int PADDING_DP = 10;
    private static final int COMPACT_PADDING_DP = 3;

    private static final Object LOCK = new Object();
    private static Handler renderHandler;
    private static final List<PendingResult> broadcasts = new java.util.ArrayList<>();
    private static boolean renderPending;
    private static long lastRenderAt;

    private static final class DisplayedState {
        final boolean connected;
        final List<DoodleStroke> strokes;
        final String authorName;
        final int widthDp;
        final int heightDp;
        final boolean compact;
        final boolean headerVisible;
        @Nullable final Bitmap bitmap;

        DisplayedState(
            boolean connected,
            List<DoodleStroke> strokes,
            String authorName,
            int widthDp,
            int heightDp,
            boolean compact,
            boolean headerVisible,
            @Nullable Bitmap bitmap
        ) {
            this.connected = connected;
            this.strokes = strokes;
            this.authorName = authorName;
            this.widthDp = widthDp;
            this.heightDp = heightDp;
            this.compact = compact;
            this.headerVisible = headerVisible;
            this.bitmap = bitmap;
        }
    }

    private static final android.util.SparseArray<DisplayedState> displayed = new android.util.SparseArray<>();

    @Override
    public void onDeleted(Context context, int[] ids) {
        synchronized (DoodleWidgetProvider.class) {
            for (int id : ids) displayed.remove(id);
        }
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        DoodleRefreshWorker.enqueue(context);
        DoodleRefreshWorker.schedulePeriodic(context);
        restore(context, appWidgetIds);
    }

    static boolean hasWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        return homeIds(context, manager).length > 0 || lockIds(context, manager).length > 0;
    }

    @Override
    public void onDisabled(Context context) {
        if (!hasWidgets(context)) {
            DoodleRefreshWorker.cancelPeriodic(context);
        }
    }

    static void restore(Context context) {
        synchronized (DoodleWidgetProvider.class) {
            displayed.clear();
        }
        requestRender(context);
    }

    private void restore(Context context, int[] ids) {
        // The launcher may have discarded its RemoteViews after an update or restore.
        synchronized (DoodleWidgetProvider.class) {
            for (int id : ids) displayed.remove(id);
        }
        requestRender(context, goAsync());
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int appWidgetId, Bundle newOptions) {
        requestRender(context, goAsync());
    }

    /** Coalesces widget updates that arrive together. */
    static void requestRender(Context context) {
        requestRender(context, null);
    }

    private static void requestRender(Context context, @Nullable PendingResult broadcast) {
        Context app = context.getApplicationContext();
        synchronized (LOCK) {
            if (broadcast != null) broadcasts.add(broadcast);
            if (renderPending) return;
            renderPending = true;
            if (renderHandler == null) {
                HandlerThread thread = new HandlerThread("DuoWidgetRender");
                thread.start();
                renderHandler = new Handler(thread.getLooper());
            }
            long delay = Math.max(0, lastRenderAt + MIN_RENDER_INTERVAL_MS - SystemClock.uptimeMillis());
            renderHandler.postDelayed(() -> {
                List<PendingResult> pending;
                synchronized (LOCK) {
                    pending = new java.util.ArrayList<>(broadcasts);
                    broadcasts.clear();
                    renderPending = false;
                    lastRenderAt = SystemClock.uptimeMillis();
                }
                try { renderAll(app); }
                finally { pending.forEach(PendingResult::finish); }
            }, delay);
        }
    }

    static synchronized void renderAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] home = homeIds(context, manager);
        int[] lock = lockIds(context, manager);
        if (home.length == 0 && lock.length == 0) return;
        DoodleWidgetStore.Snapshot snapshot = DoodleWidgetStore.get(context).snapshot();
        renderWidgets(context, manager, snapshot, home, false);
        renderWidgets(context, manager, snapshot, lock, true);
    }

    private static void renderWidgets(Context context, AppWidgetManager manager, DoodleWidgetStore.Snapshot snapshot,
                                      int[] ids, boolean lockScreen) {
        for (int id : ids) {
            try {
                Bundle options = manager.getAppWidgetOptions(id);
                boolean landscape = context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
                WidgetSize size = WidgetSize.fromOptions(options, landscape);
                int widthDp = size.width();
                int heightDp = size.height();
                float fontScale = Math.max(1, context.getResources().getConfiguration().fontScale);
                boolean compact = lockScreen
                    ? isCompactLockScreen(size, fontScale)
                    : widthDp < 108 * fontScale || heightDp < 96 * fontScale;
                boolean hasContent = snapshot.connected && !snapshot.strokes.isEmpty();
                boolean headerVisible = !hasContent && !compact && widthDp >= 150 * fontScale && heightDp >= 132 * fontScale;
                String authorLabel = hasContent ? snapshot.authorName : "";

                DisplayedState previous = displayed.get(id);
                boolean sameBoard = previous != null &&
                    previous.connected == snapshot.connected &&
                    previous.widthDp == widthDp &&
                    previous.heightDp == heightDp &&
                    previous.compact == compact &&
                    previous.headerVisible == headerVisible &&
                    previous.strokes.equals(snapshot.strokes);
                boolean sameHeader = previous != null && previous.authorName.equals(authorLabel);

                if (sameBoard && sameHeader) continue;

                Bitmap bitmap = null;
                if (hasContent) {
                    if (sameBoard && previous.bitmap != null) {
                        bitmap = previous.bitmap;
                    } else {
                        bitmap = DoodleRenderer.render(snapshot.strokes, widthDp, heightDp,
                            context.getResources().getDisplayMetrics().density);
                    }
                }

                String empty = context.getString(snapshot.connected ? R.string.widget_doodle_empty : R.string.widget_doodle_signed_out);
                if (lockScreen) {
                    manager.updateAppWidget(id, buildLockScreenViews(context, size, bitmap, authorLabel, empty));
                } else {
                    RemoteViews views = buildViews(context, compact, headerVisible, authorLabel, bitmap, empty,
                        previous == null, !sameBoard, paddingDp(widthDp, heightDp));
                    if (previous == null) manager.updateAppWidget(id, views);
                    else manager.partiallyUpdateAppWidget(id, views);
                }
                displayed.put(id, new DisplayedState(
                    snapshot.connected, snapshot.strokes, authorLabel,
                    widthDp, heightDp, compact, headerVisible, bitmap
                ));
            } catch (RuntimeException e) {
                Log.w("DuoWidget", "Widget update failed", e);
            }
        }
    }

    private static RemoteViews buildViews(
        Context context,
        boolean compact,
        boolean headerVisible,
        String authorLabel,
        @Nullable Bitmap bitmap,
        String empty,
        boolean firstRender,
        boolean boardChanged,
        int paddingDp
    ) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_doodle);
        if (firstRender) {
            WidgetTap.bind(context, views, "doodle");
        }

        describeDrawing(context, views, authorLabel);
        int header = headerVisible ? View.VISIBLE : View.GONE;
        views.setViewVisibility(R.id.widget_header, header);
        views.setInt(R.id.widget_root, "setBackgroundResource", bitmap == null ? R.drawable.widget_card_bg : R.drawable.widget_doodle_bg);
        int padding = Math.round(paddingDp * context.getResources().getDisplayMetrics().density);
        views.setViewPadding(R.id.widget_root, padding, padding, padding, padding);

        if (!boardChanged) return views;
        setDrawing(views, bitmap, empty, compact);
        return views;
    }

    static RemoteViews buildLockScreenViews(Context context, WidgetSize size, @Nullable Bitmap bitmap,
                                            String authorLabel, String empty) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_doodle_lock);
        WidgetTap.bind(context, views, "doodle");
        describeDrawing(context, views, authorLabel);
        float fontScale = Math.max(1, context.getResources().getConfiguration().fontScale);
        setDrawing(views, bitmap, empty, isCompactLockScreen(size, fontScale));
        return views;
    }

    private static boolean isCompactLockScreen(WidgetSize size, float fontScale) {
        return size.width() < 144 * fontScale || size.height() < 52 * fontScale;
    }

    private static void describeDrawing(Context context, RemoteViews views, String authorLabel) {
        String title = context.getString(R.string.widget_doodle_title);
        views.setContentDescription(R.id.widget_doodle, authorLabel.isEmpty() ? title : title + " · " + authorLabel);
    }

    private static void setDrawing(RemoteViews views, @Nullable Bitmap bitmap, String empty, boolean compact) {
        views.setContentDescription(R.id.widget_tap_area, bitmap == null && compact ? empty : null);
        views.setViewVisibility(R.id.widget_empty_text, compact ? View.GONE : View.VISIBLE);
        views.setImageViewBitmap(R.id.widget_doodle, bitmap);
        views.setViewVisibility(R.id.widget_doodle, bitmap != null ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_empty, bitmap == null ? View.VISIBLE : View.GONE);
        if (bitmap == null) views.setTextViewText(R.id.widget_empty_text, empty);
    }

    private static int[] homeIds(Context context, AppWidgetManager manager) {
        return manager.getAppWidgetIds(new ComponentName(context, DoodleWidgetProvider.class));
    }

    private static int[] lockIds(Context context, AppWidgetManager manager) {
        return manager.getAppWidgetIds(new ComponentName(context, LockScreenDoodleWidgetProvider.class));
    }

    private static int paddingDp(int widthDp, int heightDp) {
        return Math.min(widthDp, heightDp) < 85 ? COMPACT_PADDING_DP : PADDING_DP;
    }

}
