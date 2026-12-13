package com.belka.duonest.widget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.util.Log;
import android.util.SparseArray;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;
import com.belka.duonest.R;
import java.text.NumberFormat;
import java.util.Date;

public class PartnerLocationWidgetProvider extends AppWidgetProvider {
    private static final String ACTION_EXPIRE = "com.belka.duonest.widget.LOCATION_EXPIRE";
    private static final int EXPIRE_LOCATION = 502;
    private static final SparseArray<Display> displayed = new SparseArray<>();
    private static long scheduledExpiry = -1;

    private record Display(WidgetSize.Layouts sizes, float fontScale, String name, String address, String time,
                           String distance, boolean located, boolean textOnly, Bitmap map) {}

    @Override
    public void onEnabled(Context context) {
        PartnerLocationRefreshWorker.heartbeat(context);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] appWidgetIds) {
        restore(context, appWidgetIds);
        // A completed one-shot WorkManager job can change package components and trigger onUpdate again.
        PartnerLocationRefreshWorker.schedulePeriodic(context);
    }

    static synchronized void restore(Context context) {
        displayed.clear();
        render(context);
    }

    private static synchronized void restore(Context context, int[] ids) {
        for (int id : ids) displayed.remove(id);
        render(context);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (ACTION_EXPIRE.equals(action)) {
            synchronized (PartnerLocationWidgetProvider.class) {
                scheduledExpiry = -1;
                render(context);
            }
            // A fix or revocation push may have been missed while the device slept.
            PartnerLocationRefreshWorker.enqueue(context);
            return;
        }
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            restore(context);
            PartnerLocationRefreshWorker.schedulePeriodic(context);
            PartnerLocationRefreshWorker.heartbeat(context);
            return;
        }
        super.onReceive(context, intent);
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        render(context);
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        synchronized (PartnerLocationWidgetProvider.class) {
            for (int id : ids) displayed.remove(id);
        }
    }

    @Override
    public void onDisabled(Context context) {
        if (hasWidgets(context)) return;
        PartnerLocationRefreshWorker.cancel(context);
        scheduleExpiry(context, 0);
        DoodleWidgetStore store = DoodleWidgetStore.get(context);
        DoodleWidgetStore.Session session = store.session();
        if (session != null) {
            store.setPartnerLocation(session, null);
            PartnerLocationRefreshWorker.deactivate(context, session);
        }
    }

    static boolean hasWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        return homeIds(context, manager).length > 0 || lockIds(context, manager).length > 0;
    }

    static boolean hasHomeWidgets(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        for (int id : homeIds(context, manager)) {
            if (!isLockScreenHost(manager.getAppWidgetOptions(id))) return true;
        }
        return false;
    }

    static boolean isLockScreenHost(Bundle options) {
        return options.getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY) == AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD;
    }

    static synchronized void render(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] home = homeIds(context, manager);
        int[] lock = lockIds(context, manager);
        if (home.length == 0 && lock.length == 0) return;

        DoodleWidgetStore store = DoodleWidgetStore.get(context);
        PartnerLocation location;
        PartnerLocation.Request request;
        Bitmap map;
        String name;
        boolean connected;
        synchronized (store) {
            DoodleWidgetStore.Session session = store.session();
            connected = session != null && !session.credential.isEmpty();
            location = connected ? store.partnerLocation() : null;
            request = connected ? store.locationRequest() : null;
            map = location == null || home.length == 0 ? null : store.partnerLocationMap();
            name = store.partnerName();
        }
        String title = connected && !name.isEmpty() ? name : context.getString(R.string.widget_location_title);
        long now = System.currentTimeMillis();
        String address;
        String timeLabel = "";
        String distanceLabel = "";
        long expiresAt = 0;
        if (location != null) {
            address = location.address.isEmpty() ? context.getString(R.string.widget_location_no_address) : location.address;
            Date time = new Date(location.capturedAt);
            String readAt = DateFormat.format("dd.MM", time) + " · " + DateFormat.getTimeFormat(context).format(time);
            timeLabel = context.getString(R.string.widget_location_read_at, readAt);
            expiresAt = location.expiresAt;
            if (location.distanceExpiresAt > now) {
                distanceLabel = formatDistance(context, location.distanceMeters);
                expiresAt = Math.min(expiresAt, location.distanceExpiresAt);
            }
        } else {
            address = context.getString(connected ? R.string.widget_location_unavailable : R.string.widget_location_signed_out);
        }
        if (request != null) {
            int label = request.label(now);
            address = context.getString(label);
            if (label == R.string.widget_location_pending) {
                expiresAt = expiresAt == 0 ? request.expiresAt() : Math.min(expiresAt, request.expiresAt());
            }
        }
        renderWidgets(context, manager, home, false, title, address, timeLabel, distanceLabel, location != null, map);
        renderWidgets(context, manager, lock, true, title, address, timeLabel, distanceLabel, location != null, null);
        scheduleExpiry(context, expiresAt);
    }

    private static void renderWidgets(Context context, AppWidgetManager manager, int[] ids, boolean lockScreen,
                                      String title, String address, String time, String distance, boolean located, Bitmap map) {
        float fontScale = Math.max(1, context.getResources().getConfiguration().fontScale);
        for (int id : ids) {
            Bundle options = manager.getAppWidgetOptions(id);
            boolean textOnly = lockScreen || isLockScreenHost(options);
            Display next = new Display(WidgetSize.layouts(options), fontScale, title, address, time, distance, located,
                textOnly, textOnly ? null : map);
            if (next.equals(displayed.get(id))) continue;
            try {
                manager.updateAppWidget(id, next.sizes.build(size -> next.textOnly
                    ? buildLockScreenViews(context, size, title, address, time, distanceLabel(context, distance))
                    : buildViews(context, size, next)));
                displayed.put(id, next);
            } catch (RuntimeException error) {
                Log.w("DuoWidget", "Location widget update failed", error);
            }
        }
    }

    private static String distanceLabel(Context context, String distance) {
        return distance.isEmpty() ? "" : context.getString(R.string.widget_location_distance, distance);
    }

    private static String formatDistance(Context context, double meters) {
        NumberFormat number = NumberFormat.getNumberInstance();
        if (meters < 1000) {
            return context.getString(R.string.widget_location_distance_meters, number.format(Math.round(meters)));
        }
        number.setMaximumFractionDigits(1);
        return context.getString(R.string.widget_location_distance_kilometers, number.format(meters / 1000));
    }

    static int layoutForSize(WidgetSize size, float fontScale) {
        float width = size.width() / fontScale;
        float height = size.height() / fontScale;
        if (width >= 132 && height >= 52 && width >= 1.4f * height) return R.layout.widget_partner_location_wide;
        if (width >= 88 && height >= 104) return R.layout.widget_partner_location;
        return R.layout.widget_partner_location_compact;
    }

    private static RemoteViews buildViews(Context context, WidgetSize size, Display display) {
        int layout = layoutForSize(size, display.fontScale);
        RemoteViews views = new RemoteViews(context.getPackageName(), layout);
        views.setImageViewBitmap(R.id.widget_location_map_image, display.map);
        WidgetTap.bind(context, views, "location");
        boolean compact = layout == R.layout.widget_partner_location_compact;
        boolean summary = compact && display.located && display.map == null &&
            size.width() >= 58 * display.fontScale && size.height() >= 56 * display.fontScale;
        boolean showMap = display.map != null || (compact && display.located && !summary);
        views.setViewVisibility(R.id.widget_location_map_panel, showMap ? View.VISIBLE : View.GONE);
        if (compact) {
            views.setViewVisibility(R.id.widget_location_compact_empty, display.located ? View.GONE : View.VISIBLE);
            views.setViewVisibility(R.id.widget_location_summary, summary ? View.VISIBLE : View.GONE);
            views.setTextViewText(R.id.widget_location_summary, display.distance.isEmpty() ? display.name : display.distance);
            views.setContentDescription(R.id.widget_tap_area, display.name + " · " + display.address + " " + display.time + " " + display.distance);
            return views;
        }

        float height = size.height() / display.fontScale;
        boolean wide = layout == R.layout.widget_partner_location_wide;
        boolean shallow = height < 90;
        boolean showTime = display.located && height >= (showMap && !wide ? 142 : 86);
        boolean showDistance = showTime && height >= (showMap && !wide ? 166 : 114);
        boolean singleLine = shallow || height < (showMap && !wide ? 180 : 136);
        setLocationText(views, display.name, display.address, showTime ? display.time : "",
            showDistance ? distanceLabel(context, display.distance) : "");
        views.setInt(R.id.widget_location_address, "setMaxLines", singleLine ? 1 : 2);
        if (!showMap && !shallow && wide) {
            views.setViewVisibility(R.id.widget_location_badge, View.VISIBLE);
            views.setTextViewCompoundDrawablesRelative(R.id.widget_location_name, 0, 0, 0, 0);
        } else {
            if (wide) views.setViewVisibility(R.id.widget_location_badge, View.GONE);
            views.setTextViewCompoundDrawablesRelative(R.id.widget_location_name, R.drawable.ic_widget_location, 0, 0, 0);
        }
        if (shallow) {
            int padding = Math.round(6 * context.getResources().getDisplayMetrics().density);
            views.setViewPadding(R.id.widget_location_root, padding, padding, padding, padding);
            views.setTextViewTextSize(R.id.widget_location_name, TypedValue.COMPLEX_UNIT_SP, 13);
            views.setTextViewTextSize(R.id.widget_location_address, TypedValue.COMPLEX_UNIT_SP, 11);
        }
        return views;
    }

    static RemoteViews buildLockScreenViews(Context context, WidgetSize size, String name, String address,
                                           String time, String distance) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_location_lock);
        WidgetTap.bind(context, views, "location");
        float height = size.height() / Math.max(1, context.getResources().getConfiguration().fontScale);
        setLocationText(views, name, address, height >= 74 ? time : "", height >= 94 ? distance : "");
        views.setInt(R.id.widget_location_address, "setMaxLines", height < 116 ? 1 : 2);
        if (height < 74) {
            float density = context.getResources().getDisplayMetrics().density;
            int horizontal = Math.round(density * 12);
            int vertical = Math.round(density * 4);
            views.setViewPadding(R.id.widget_tap_area, horizontal, vertical, horizontal, vertical);
            views.setTextViewTextSize(R.id.widget_location_address, TypedValue.COMPLEX_UNIT_SP, 14);
        }
        return views;
    }

    private static void setLocationText(RemoteViews views, String name, String address, String time, String distance) {
        views.setTextViewText(R.id.widget_location_name, name);
        views.setTextViewText(R.id.widget_location_address, address);
        views.setTextViewText(R.id.widget_location_time, time);
        views.setTextViewText(R.id.widget_location_distance, distance);
        views.setViewVisibility(R.id.widget_location_time, time.isEmpty() ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_location_distance, distance.isEmpty() ? View.GONE : View.VISIBLE);
    }

    private static synchronized void scheduleExpiry(Context context, long expiresAt) {
        if (scheduledExpiry == expiresAt) return;
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        if (alarms == null) return;
        PendingIntent pending = PendingIntent.getBroadcast(context, EXPIRE_LOCATION,
            new Intent(context, PartnerLocationWidgetProvider.class).setAction(ACTION_EXPIRE), PendingIntent.FLAG_IMMUTABLE);
        if (expiresAt == 0) {
            alarms.cancel(pending);
        } else {
            try {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarms.canScheduleExactAlarms()) {
                    alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, expiresAt, pending);
                } else {
                    alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, expiresAt, pending);
                }
            } catch (SecurityException ignored) {
                alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, expiresAt, pending);
            }
        }
        scheduledExpiry = expiresAt;
    }

    private static int[] homeIds(Context context, AppWidgetManager manager) {
        return manager.getAppWidgetIds(new ComponentName(context, PartnerLocationWidgetProvider.class));
    }

    private static int[] lockIds(Context context, AppWidgetManager manager) {
        return manager.getAppWidgetIds(new ComponentName(context, LockScreenLocationWidgetProvider.class));
    }
}
