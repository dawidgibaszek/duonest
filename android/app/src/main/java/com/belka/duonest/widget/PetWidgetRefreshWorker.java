package com.belka.duonest.widget;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONException;
import org.json.JSONObject;

public final class PetWidgetRefreshWorker extends Worker {
    private static final String WORK_NAME = "duonest_pet_widget_refresh";

    public PetWidgetRefreshWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void enqueue(Context context) {
        enqueue(context, ExistingWorkPolicy.KEEP);
    }

    static void invalidate(Context context) {
        enqueue(context, ExistingWorkPolicy.REPLACE);
    }

    static void cancel(Context context) {
        WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME);
    }

    private static void enqueue(Context context, ExistingWorkPolicy policy) {
        if (!PetWidgetProvider.hasWidgets(context)) return;
        DoodleWidgetStore.Session session = DoodleWidgetStore.get(context).session();
        if (session == null || session.credential.isEmpty()) return;
        var request = new OneTimeWorkRequest.Builder(PetWidgetRefreshWorker.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build());
        if (android.os.Build.VERSION.SDK_INT >= 31) {
            request.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        }
        WorkManager.getInstance(context).enqueueUniqueWork(WORK_NAME, policy, request.build());
    }

    @NonNull
    @Override
    public Result doWork() {
        Context context = getApplicationContext();
        DoodleWidgetStore store = DoodleWidgetStore.get(context);
        DoodleWidgetStore.Session session = store.session();
        if (session == null || session.credential.isEmpty() || !PetWidgetProvider.hasWidgets(context)) return Result.success();
        long version = store.petVersion();
        try {
            var connection = (HttpURLConnection) new URL("https://duonestapp.pl/api/widget/pet").openConnection();
            connection.setConnectTimeout(5000);
            connection.setReadTimeout(8000);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestProperty("Authorization", "Bearer " + session.credential);
            try {
                int status = connection.getResponseCode();
                if (isStopped() || DuoWidgetPlugin.handleAccessFailure(context, session, status)) return Result.success();
                if (status != 200) throw new IOException("Pet widget request failed");
                JSONObject body;
                try (InputStream input = connection.getInputStream(); var output = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[8192];
                    for (int count; (count = input.read(buffer)) != -1;) {
                        if (isStopped()) return Result.success();
                        if (output.size() + count > 550_000) throw new IOException("Pet widget response too large");
                        output.write(buffer, 0, count);
                    }
                    body = new JSONObject(output.toString("UTF-8"));
                }
                JSONObject pet = body.optJSONObject("pet");
                if (!body.has("pet") || (pet == null && !body.isNull("pet"))) {
                    throw new IOException("Incomplete pet response");
                }
                if (isStopped()) return Result.success();
                if (store.applyPetRefresh(session, version, pet, body.optJSONObject("portrait"))) PetWidgetProvider.render(context);
                return Result.success();
            } finally {
                connection.disconnect();
            }
        } catch (IOException | JSONException error) {
            return getRunAttemptCount() < 4 ? Result.retry() : Result.failure();
        }
    }
}
