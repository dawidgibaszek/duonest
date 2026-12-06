package com.belka.duonest.widget;

import android.content.Context;
import android.graphics.Bitmap;
import android.os.SystemClock;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONException;
import org.json.JSONObject;

public final class PartnerLocationRefreshWorker extends Worker {
    private static final String WORK_NAME = "duonest_partner_location_widget_refresh";
    private static final String HEARTBEAT_WORK_NAME = "duonest_partner_location_widget_heartbeat";
    private static final String PERIODIC_WORK_NAME = "duonest_partner_location_widget_periodic";
    private static final String REMOVE_WORK_NAME = "duonest_partner_location_widget_remove";
    private static final String READ_ONLY = "readOnly";
    private static final String REMOVED_UID = "removedUid";
    private static final String REMOVED_PARTNERSHIP = "removedPartnership";
    private static final Object SUBSCRIPTION_LOCK = new Object();
    private static final String ENDPOINT = "https://duonestapp.pl/api/widget/location";
    private static final long HEARTBEAT_INTERVAL_MINUTES = 15;
    private static final Constraints NETWORK = new Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED).build();
    private static final int TIMEOUT_MS = 4_000;
    private static final AtomicBoolean CAPTURING_MAP = new AtomicBoolean();
    private static final long MAP_RETRY_INTERVAL_MS = TimeUnit.MINUTES.toMillis(5);
    private static long mapRetryAt;

    public PartnerLocationRefreshWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void enqueue(Context context) {
        enqueue(context, false, ExistingWorkPolicy.KEEP);
    }

    static void invalidate(Context context) {
        enqueue(context, false, ExistingWorkPolicy.REPLACE);
    }

    static void heartbeat(Context context) {
        enqueue(context, true, ExistingWorkPolicy.KEEP);
    }

    private static void enqueue(Context context, boolean heartbeat, ExistingWorkPolicy policy) {
        if (!PartnerLocationWidgetProvider.hasWidgets(context)) return;
        DoodleWidgetStore.Session session = DoodleWidgetStore.get(context).session();
        if (session == null || session.credential.isEmpty()) return;
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(PartnerLocationRefreshWorker.class)
            .setConstraints(NETWORK)
            .setInputData(new Data.Builder().putBoolean(READ_ONLY, !heartbeat).build())
            .build();
        WorkManager.getInstance(context).enqueueUniqueWork(heartbeat ? HEARTBEAT_WORK_NAME : WORK_NAME, policy, request);
    }

    static void schedulePeriodic(Context context) {
        DoodleWidgetStore.Session session = DoodleWidgetStore.get(context).session();
        if (session == null || session.credential.isEmpty() || !PartnerLocationWidgetProvider.hasWidgets(context)) return;
        PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
            PartnerLocationRefreshWorker.class, HEARTBEAT_INTERVAL_MINUTES, TimeUnit.MINUTES)
            .setConstraints(NETWORK)
            .setInitialDelay(HEARTBEAT_INTERVAL_MINUTES, TimeUnit.MINUTES)
            .build();
        WorkManager.getInstance(context).enqueueUniquePeriodicWork(PERIODIC_WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, request);
    }

    static void cancel(Context context) {
        WorkManager work = WorkManager.getInstance(context);
        work.cancelUniqueWork(WORK_NAME);
        work.cancelUniqueWork(HEARTBEAT_WORK_NAME);
        work.cancelUniqueWork(PERIODIC_WORK_NAME);
    }

    static void deactivate(Context context, DoodleWidgetStore.Session session) {
        if (session.credential.isEmpty()) return;
        OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(PartnerLocationRefreshWorker.class)
            .setConstraints(NETWORK)
            .setInputData(new Data.Builder().putString(REMOVED_UID, session.uid)
                .putString(REMOVED_PARTNERSHIP, session.partnershipId).build())
            .build();
        WorkManager.getInstance(context).enqueueUniqueWork(REMOVE_WORK_NAME, ExistingWorkPolicy.REPLACE, request);
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        DoodleWidgetStore store = DoodleWidgetStore.get(context);
        DoodleWidgetStore.Session session = store.session();
        String removedUid = getInputData().getString(REMOVED_UID);
        if (removedUid != null) {
            if (session == null || session.credential.isEmpty() || !removedUid.equals(session.uid) ||
                    !session.partnershipId.equals(getInputData().getString(REMOVED_PARTNERSHIP))) return Result.success();
            return removeSubscription(context, store, session);
        }
        if (session == null || session.credential.isEmpty() || !PartnerLocationWidgetProvider.hasWidgets(context)) {
            return Result.success();
        }

        try {
            // Existing periodic work has no input and can start sending heartbeats after an upgrade.
            boolean heartbeat = !getInputData().getBoolean(READ_ONLY, false);
            HttpURLConnection connection = open(heartbeat ? "?refresh=1" : "", session);
            JSONObject response;
            try {
                int status;
                if (heartbeat) {
                    synchronized (SUBSCRIPTION_LOCK) {
                        if (isStopped() || !store.sameLocationSession(session) ||
                                !PartnerLocationWidgetProvider.hasWidgets(context)) return Result.success();
                        status = connection.getResponseCode();
                    }
                } else {
                    status = connection.getResponseCode();
                }
                if (isStopped()) return Result.success();
                if (status == 401 || status == 403) {
                    store.clearRevokedSession(session);
                    if (store.session() == null) cancel(context);
                    return Result.success();
                }
                if (status == 426) {
                    store.setPartnerLocation(session, null);
                    return Result.success();
                }
                if (status != 200) {
                    Log.w("DuoWidget", "Location widget endpoint returned HTTP " + status);
                    return status == 408 || status == 429 || status >= 500 ? retryRead() : Result.failure();
                }
                long readUntil = SystemClock.elapsedRealtime() + TIMEOUT_MS;
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
                    char[] chunk = new char[1024];
                    StringBuilder contents = new StringBuilder();
                    for (int read; (read = reader.read(chunk)) != -1;) {
                        if (isStopped()) return Result.success();
                        contents.append(chunk, 0, read);
                        if (contents.length() > 16_384 || SystemClock.elapsedRealtime() > readUntil) {
                            throw new IOException("Invalid or slow location response");
                        }
                    }
                    response = new JSONObject(contents.toString());
                }
            } finally {
                connection.disconnect();
            }
            if (isStopped() || !PartnerLocationWidgetProvider.hasWidgets(context) ||
                !store.setPartnerLocation(session, response)) return Result.success();
            PartnerLocationWidgetProvider.render(context);
            PartnerLocation location = store.partnerLocation();
            if (location != null && PartnerLocationWidgetProvider.hasHomeWidgets(context)) {
                captureMap(context, store, session, location);
            }
            return Result.success();
        } catch (IOException error) {
            return retryRead();
        } catch (JSONException error) {
            Log.w("DuoWidget", "Invalid location widget response");
            return Result.failure();
        } finally {
            PartnerLocationWidgetProvider.render(context);
        }
    }

    private Result removeSubscription(Context context, DoodleWidgetStore store, DoodleWidgetStore.Session session) {
        synchronized (SUBSCRIPTION_LOCK) {
            if (isStopped() || !store.sameLocationSession(session) ||
                    PartnerLocationWidgetProvider.hasWidgets(context)) return Result.success();
            try {
                HttpURLConnection connection = open("/subscription", session);
                try {
                    connection.setRequestMethod("POST");
                    int status = connection.getResponseCode();
                    return status == 408 || status == 429 || status >= 500 ? retryRead() : Result.success();
                } finally {
                    connection.disconnect();
                }
            } catch (IOException ignored) {
                return retryRead();
            }
        }
    }

    private static HttpURLConnection open(String path, DoodleWidgetStore.Session session) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(ENDPOINT + path).openConnection();
        connection.setConnectTimeout(TIMEOUT_MS);
        connection.setReadTimeout(TIMEOUT_MS);
        connection.setInstanceFollowRedirects(false);
        connection.setUseCaches(false);
        connection.setRequestProperty("Cache-Control", "no-cache");
        connection.setRequestProperty("Authorization", "Bearer " + session.credential);
        return connection;
    }

    private Result retryRead() {
        return !isStopped() && getRunAttemptCount() < 2 ? Result.retry() : Result.failure();
    }

    private void captureMap(Context context, DoodleWidgetStore store, DoodleWidgetStore.Session session, PartnerLocation location) {
        if (!CAPTURING_MAP.compareAndSet(false, true)) return;
        try {
            if (isStopped() || !PartnerLocationWidgetProvider.hasHomeWidgets(context) ||
                SystemClock.elapsedRealtime() < mapRetryAt || !store.sameLocationSession(session) ||
                !location.sameMapArea(store.partnerLocation()) || store.mapForLocation(session, location) != null) return;
            Bitmap map = PartnerLocationMap.snapshot(context, location);
            if (map != null && !isStopped()) store.restoreLocationMap(session, location, map);
            else if (!isStopped()) mapRetryAt = SystemClock.elapsedRealtime() + MAP_RETRY_INTERVAL_MS;
        } finally {
            CAPTURING_MAP.set(false);
        }
    }
}
