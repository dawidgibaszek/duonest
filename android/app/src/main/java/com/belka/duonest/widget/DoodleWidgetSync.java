package com.belka.duonest.widget;

import android.content.Context;
import android.os.Looper;
import android.util.Log;
import androidx.annotation.Nullable;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.json.JSONException;
import org.json.JSONObject;

/** Loads the latest saved partner drawing with the scoped widget credential. */
final class DoodleWidgetSync {

    private static final String TAG = "DuoWidget";
    private static final int TIMEOUT_MS = 4000;
    private static final long PUSH_WAIT_MS = 6500;
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    private DoodleWidgetSync() {}

    static boolean canRefresh(Context context) {
        DoodleWidgetStore.Session session = DoodleWidgetStore.get(context).session();
        return session != null && !session.credential.isEmpty() && DoodleWidgetProvider.hasWidgets(context);
    }

    static void refreshAsync(Context context, @Nullable Runnable done) {
        if (!canRefresh(context)) {
            if (done != null) done.run();
            return;
        }
        enqueueRefresh(context.getApplicationContext(), done);
    }

    private static Future<?> enqueueRefresh(Context app, @Nullable Runnable done) {
        return EXECUTOR.submit(() -> {
            try {
                if (!refresh(app)) {
                    DoodleRefreshWorker.enqueue(app);
                }
            } finally {
                DoodleWidgetProvider.requestRender(app);
                if (done != null) done.run();
            }
        });
    }

    /** Data-only FCM message sent by pushCore.ts to the partner's Android devices. */
    static void handlePush(Context context, Map<String, String> data) {
        Context app = context.getApplicationContext();
        DoodleWidgetStore.Session session = DoodleWidgetStore.get(app).session();
        String recipient = data.get("recipientProfileId");
        if (session == null || !session.profileId.equals(recipient) || !canRefresh(app)) return;

        String action = data.get("action");
        if ("DOODLE_SAVE".equals(action) || "DOODLE_CLEAR".equals(action)) {
            // A day's ID is stable across revisions, so every save needs a fetch.
            Future<?> future = enqueueRefresh(app, null);
            if (Looper.myLooper() != Looper.getMainLooper()) {
                // Keep FCM's worker alive long enough for a cold-start HTTP fetch,
                // while staying safely below Android's 10 s BroadcastReceiver limit.
                try {
                    future.get(PUSH_WAIT_MS, TimeUnit.MILLISECONDS);
                } catch (TimeoutException e) {
                    DoodleRefreshWorker.enqueue(app);
                } catch (InterruptedException e) {
                    DoodleRefreshWorker.enqueue(app);
                    Thread.currentThread().interrupt();
                } catch (ExecutionException e) {
                    DoodleRefreshWorker.enqueue(app);
                    Log.w(TAG, "Widget push sync failed", e);
                }
            }
        }
    }

    static boolean refresh(Context context) {
        return refreshInternal(context.getApplicationContext());
    }

    private static synchronized boolean refreshInternal(Context context) {
        DoodleWidgetStore store = DoodleWidgetStore.get(context);
        DoodleWidgetStore.Session session = store.session();
        if (session == null || session.credential.isEmpty() || !DoodleWidgetProvider.hasWidgets(context)) {
            return true;
        }
        try {
            long previousRevision = store.doodleRevision();
            HttpURLConnection connection = (HttpURLConnection)
                new URL("https://duonestapp.pl/api/widget/doodle").openConnection();
            connection.setConnectTimeout(TIMEOUT_MS);
            connection.setReadTimeout(TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestProperty("Authorization", "Bearer " + session.credential);
            try {
                int status = connection.getResponseCode();
                if (DuoWidgetPlugin.handleAccessFailure(context, session, status)) return true;
                if (status != 200) throw new IOException("Doodle request failed");
                JSONObject response = new JSONObject(readAll(connection.getInputStream()));
                JSONObject doodle = response.optJSONObject("doodle");
                if (!response.has("doodle") || (doodle == null && !response.isNull("doodle")) ||
                    (doodle != null && (doodle.optJSONArray("strokes") == null ||
                        !DoodleWidgetStore.isPartnerDoodle(session, doodle)))) return false;
                store.applyRefresh(session, previousRevision, doodle);
            } finally {
                connection.disconnect();
            }
            return true;
        } catch (IOException | JSONException e) {
            Log.w(TAG, "Doodle widget refresh failed", e);
            return false;
        }
    }

    private static String readAll(InputStream stream) throws IOException {
        try (InputStream in = stream) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buffer = new byte[8192];
            int read;
            while ((read = in.read(buffer)) != -1) {
                if (out.size() + read > 4 * 1024 * 1024) throw new IOException("Doodle response too large");
                out.write(buffer, 0, read);
            }
            return out.toString("UTF-8");
        }
    }
}
