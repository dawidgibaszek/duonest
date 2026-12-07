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
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

public final class DuoHistoryUpload extends Worker {
    static final String TRIP_TAG = "duonest-history-upload";
    private static final String REVOKE_TAG = "duonest-history-revoke";
    private volatile HttpURLConnection sending;

    enum Outcome { COMPLETE, UNAUTHORIZED, RETRY, SKIP }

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
        DuoHistoryStore.Grant grant;
        try {
            grant = revoke ? DuoHistoryStore.revocation(context, id) : DuoHistoryStore.readGrant(context);
        } catch (IOException unavailable) {
            return Result.retry();
        }
        if (grant == null) {
            if (revoke) DuoHistoryStore.deleteJob(context, id, true, null);
            return Result.success();
        }
        if (!revoke && !DuoHistoryService.hasPrecisePermission(context)) {
            DuoHistoryService.stop(context, grant, true);
            return Result.success();
        }
        try {
            Outcome outcome = send(grant, revoke, id);
            if (outcome == Outcome.SKIP) return Result.success();
            if (outcome == Outcome.RETRY) return Result.retry();
            if (!revoke && outcome == Outcome.UNAUTHORIZED) {
                DuoHistoryService.stop(context, grant, false);
                return Result.success();
            }
            DuoHistoryStore.deleteJob(context, id, revoke, grant);
            return Result.success();
        } catch (IOException error) {
            return isStopped() ? Result.success() : Result.retry();
        }
    }

    private Outcome send(DuoHistoryStore.Grant grant, boolean revoke, String id) throws IOException {
        String endpoint = grant.endpoint();
        if (revoke) endpoint = endpoint.substring(0, endpoint.lastIndexOf('/') + 1) + "revoke";
        HttpURLConnection connection = (HttpURLConnection) new URL(endpoint).openConnection();
        sending = connection;
        try {
            if (isStopped() || System.currentTimeMillis() >= grant.expiresAt() ||
                (!revoke && !grant.matches(DuoHistoryStore.grant(getApplicationContext())))) return Outcome.SKIP;
            JSONObject body = revoke ? new JSONObject() : DuoHistoryStore.upload(getApplicationContext(), id, grant);
            if (body == null) return Outcome.SKIP;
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
                if (isStopped() || (!revoke && !grant.matches(DuoHistoryStore.grant(getApplicationContext())))) return Outcome.SKIP;
                output.write(data);
            }
            int status = connection.getResponseCode();
            try (InputStream stream = status >= 400 ? connection.getErrorStream() : connection.getInputStream()) {
                return classify(status, revoke, stream);
            }
        } finally {
            connection.disconnect();
            sending = null;
        }
    }

    static Outcome classify(int status, boolean revoke, InputStream stream) throws IOException {
        if (revoke && status == 204) return Outcome.COMPLETE;
        if (stream == null || (status != 200 && status != 400 && status != 401 && status != 403)) return Outcome.RETRY;
        byte[] buffer = new byte[4096];
        int size = 0;
        while (size < buffer.length) {
            int count = stream.read(buffer, size, buffer.length - size);
            if (count < 0) break;
            size += count;
        }
        if (size == buffer.length) return Outcome.RETRY;
        try {
            JSONObject reply = new JSONObject(new String(buffer, 0, size, StandardCharsets.UTF_8));
            if (!revoke && status == 200 && Boolean.TRUE.equals(reply.opt("accepted"))) return Outcome.COMPLETE;
            String code = reply.optString("error");
            if (status == 401 && "location_history_session_invalid".equals(code) ||
                status == 403 && "location_history_unavailable".equals(code)) return Outcome.UNAUTHORIZED;
            if (!revoke && status == 400 && "location_history_request_invalid".equals(code)) return Outcome.COMPLETE;
        } catch (JSONException ignored) {
            // A proxy or hosting fallback can answer without processing the trip.
        }
        return Outcome.RETRY;
    }

    @Override public void onStopped() {
        HttpURLConnection connection = sending;
        if (connection != null) connection.disconnect();
    }
}
