package com.belka.duonest.widget;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.util.Log;
import android.util.SparseArray;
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

    private record Display(int squareSide, String name, String address, String time, String distance, boolean located, Bitmap map) {}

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

    static void restore(Context context) {
        restore(context, AppWidgetManager.getInstance(context).getAppWidgetIds(component(context)));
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
        return AppWidgetManager.getInstance(context).getAppWidgetIds(component(context)).length > 0;
    }

    static synchronized void render(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        int[] ids = manager.getAppWidgetIds(component(context));
        if (ids.length == 0) return;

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
            map = location == null ? null : store.partnerLocationMap();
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
            String readAt = DateFormat.getDateFormat(context).format(time) + " · " + DateFormat.getTimeFormat(context).format(time);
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
        for (int id : ids) {
            Bundle options = manager.getAppWidgetOptions(id);
            Display next = new Display(WidgetSquare.side(options), title, address, timeLabel, distanceLabel, location != null, map);
            Display previous = displayed.get(id);
            if (next.equals(previous)) continue;
            try {
                update(context, manager, id, previous, next);
                displayed.put(id, next);
            } catch (RuntimeException error) {
                Log.w("DuoWidget", "Location widget update failed", error);
            }
        }
        scheduleExpiry(context, expiresAt);
    }

    private static String formatDistance(Context context, double meters) {
        NumberFormat number = NumberFormat.getNumberInstance();
        if (meters < 1000) {
            return context.getString(R.string.widget_location_distance_meters, number.format(Math.round(meters)));
        }
        number.setMaximumFractionDigits(1);
        return context.getString(R.string.widget_location_distance_kilometers, number.format(meters / 1000));
    }

    private static void update(Context context, AppWidgetManager manager, int id, Display previous, Display next) {
        boolean full = previous == null;
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_partner_location);
        if (full || next.squareSide != previous.squareSide) {
            WidgetSquare.apply(views, R.id.widget_location_root, next.squareSide);
        }
        boolean located = next.located;
        if (full || !next.name.equals(previous.name)) views.setTextViewText(R.id.widget_location_name, next.name);
        if (full || !next.address.equals(previous.address)) views.setTextViewText(R.id.widget_location_address, next.address);
        if (full || !next.time.equals(previous.time)) {
            views.setTextViewText(R.id.widget_location_time, next.time);
            views.setViewVisibility(R.id.widget_location_time, located ? View.VISIBLE : View.GONE);
        }
        if (full || !next.distance.equals(previous.distance)) {
            views.setTextViewText(R.id.widget_location_distance, next.distance);
            views.setViewVisibility(R.id.widget_location_distance, next.distance.isEmpty() ? View.GONE : View.VISIBLE);
        }
        if (full || next.map != previous.map) {
            views.setImageViewBitmap(R.id.widget_location_map_image, next.map);
        }
        if (full || located != previous.located) {
            views.setViewVisibility(R.id.widget_location_map_panel, located ? View.VISIBLE : View.GONE);
        }
        if (full) {
            WidgetTap.bind(context, views, "location");
        }
        if (full) manager.updateAppWidget(id, views);
        else manager.partiallyUpdateAppWidget(id, views);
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

    private static ComponentName component(Context context) {
        return new ComponentName(context, PartnerLocationWidgetProvider.class);
    }
}
