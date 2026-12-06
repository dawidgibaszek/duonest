package com.belka.duonest;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

public final class DuoHistoryUpload extends Worker {
    static final String TRIP_TAG = "duonest-history-upload";
    private static final String REVOKE_TAG = "duonest-history-revoke";
    private volatile HttpURLConnection sending;

    public DuoHistoryUpload(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    static void schedule(Context context, String id, boolean revoke) {
        String tag = revoke ? REVOKE_TAG : TRIP_TAG;
        var request = new OneTimeWorkRequest.Builder(DuoHistoryUpload.class)
            .setInputData(new Data.Builder().putString("id", id).putBoolean("revoke", revoke).build())
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .addTag(tag).build();
        WorkManager.getInstance(context).enqueueUniqueWork(tag + ":" + id, ExistingWorkPolicy.KEEP, request);
    }

    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext();
        String id = getInputData().getString("id");
        boolean revoke = getInputData().getBoolean("revoke", false);
        DuoHistoryStore.Grant grant = revoke ? DuoHistoryStore.revocation(context, id) : DuoHistoryStore.grant(context);
        if (grant == null) {
            if (revoke) DuoHistoryStore.deleteJob(context, id, true, null);
            return Result.success();
        }
        if (!revoke && !DuoHistoryService.hasPrecisePermission(context)) {
            DuoHistoryService.stop(context, grant, true);
            return Result.success();
        }
        try {
            int status = send(grant, revoke, id);
            if (status == 0) return Result.success();
            if (!revoke && (status == 401 || status == 403)) {
                DuoHistoryService.stop(context, grant, false);
                return Result.success();
            }
            if (status >= 500 || status == 429 || status == 408) return Result.retry();
            DuoHistoryStore.deleteJob(context, id, revoke, grant);
            return Result.success();
        } catch (IOException error) {
            return isStopped() ? Result.success() : Result.retry();
        }
    }

    private int send(DuoHistoryStore.Grant grant, boolean revoke, String id) throws IOException {
        String endpoint = grant.endpoint();
        if (revoke) endpoint = endpoint.substring(0, endpoint.lastIndexOf('/') + 1) + "revoke";
        HttpURLConnection connection = (HttpURLConnection) new URL(endpoint).openConnection();
        sending = connection;
        try {
            if (isStopped() || System.currentTimeMillis() >= grant.expiresAt() ||
                (!revoke && !grant.matches(DuoHistoryStore.grant(getApplicationContext())))) return 0;
            JSONObject body = revoke ? new JSONObject() : DuoHistoryStore.upload(getApplicationContext(), id, grant);
            if (body == null) return 0;
            byte[] data = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setConnectTimeout(12_000);
            connection.setReadTimeout(12_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Authorization", "Bearer " + grant.uid() + ":" + grant.token());
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(data.length);
            try (OutputStream output = connection.getOutputStream()) {
                if (isStopped() || (!revoke && !grant.matches(DuoHistoryStore.grant(getApplicationContext())))) return 0;
                output.write(data);
            }
            return connection.getResponseCode();
        } finally {
            connection.disconnect();
            sending = null;
        }
    }

    @Override public void onStopped() {
        HttpURLConnection connection = sending;
        if (connection != null) connection.disconnect();
    }
}
