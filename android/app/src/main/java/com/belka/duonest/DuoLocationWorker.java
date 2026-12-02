package com.belka.duonest;

import android.Manifest;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.CancellationSignal;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.location.CurrentLocationRequest;
import com.google.android.gms.location.Granularity;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;
import com.google.android.gms.tasks.Tasks;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;

public final class DuoLocationWorker extends Worker {
    private static final String TAG = "DuoLocation";
    private static final String WORK = "duonest-location-request";
    private static final String GRANT = "grantId";
    private static final String EXPIRY = "expiresAt";
    private static final String CREDENTIAL = "credential";
    private static final String INITIAL = "initial";

    public DuoLocationWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("duonest-location", Context.MODE_PRIVATE);
    }

    static String grant(Context context) {
        return preferences(context).getString(GRANT, null);
    }

    private static PendingIntent movementIntent(Context context) {
        Intent intent = new Intent(context, DuoMovementReceiver.class).setAction(DuoMovementReceiver.MOVED);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
        return PendingIntent.getBroadcast(context, 0, intent, flags);
    }

    static boolean movementEnabled(Context context) {
        return preferences(context).contains("movementToken");
    }

    @SuppressWarnings("MissingPermission")
    static void syncMovement(Context context) {
        LocationManager manager = context.getSystemService(LocationManager.class);
        if (manager == null) return;
        PendingIntent intent = movementIntent(context);
        try {
            if (movementEnabled(context) && canLocateInBackground(context) && grant(context) != null) {
                manager.requestLocationUpdates(LocationManager.PASSIVE_PROVIDER, 15 * 60_000L, 500f, intent);
            } else {
                manager.removeUpdates(intent);
            }
        } catch (IllegalArgumentException | SecurityException ignored) {
            // Access can be revoked while the process is in the background.
        }
    }

    static synchronized void enableMovement(Context context, String credential) {
        preferences(context).edit().putString("movementToken", credential).apply();
        syncMovement(context);
    }

    private static synchronized void discardRevokedMovement(Context context, String credential) {
        if (credential.equals(preferences(context).getString("movementToken", null))) {
            preferences(context).edit().remove("movementToken").apply();
            syncMovement(context);
        }
    }

    static void enqueueMovement(Context context) {
        String grant = grant(context);
        if (grant == null || !movementEnabled(context) || !canLocateInBackground(context)) return;
        long last = preferences(context).getLong("lastMovement", 0);
        long now = System.currentTimeMillis();
        if (now >= last && now - last < 15 * 60_000L) return;
        OneTimeWorkRequest work = new OneTimeWorkRequest.Builder(DuoLocationWorker.class)
            .setInputData(new Data.Builder().putString(GRANT, grant).putBoolean("movement", true).build())
            .addTag(WORK + ":" + grant).build();
        WorkManager.getInstance(context).enqueueUniqueWork(WORK + ":movement:" + grant, ExistingWorkPolicy.KEEP, work);
    }

    static synchronized void setGrant(Context context, String grant) {
        String previous = grant(context);
        if (Objects.equals(previous, grant)) return;
        preferences(context).edit().putString(GRANT, grant).remove(EXPIRY).remove("movementToken").remove("lastMovement").apply();
        syncMovement(context);
        if (previous != null) WorkManager.getInstance(context).cancelAllWorkByTag(WORK + ":" + previous);
    }

    static boolean canLocateInBackground(Context context) {
        return Build.VERSION.SDK_INT < 29 || ContextCompat.checkSelfPermission(context,
            Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static void enqueue(Context context, Map<String, String> push, boolean highPriority) {
        String grant = push.get(GRANT);
        String expiry = push.get(EXPIRY);
        String credential = push.get(CREDENTIAL);
        if (grant == null || !grant.equals(grant(context)) || expiry == null || credential == null) return;
        long expires;
        try {
            expires = Long.parseLong(expiry);
        } catch (NumberFormatException ignored) {
            return;
        }
        if (expires <= System.currentTimeMillis() || expires <= preferences(context).getLong(EXPIRY, 0)) return;
        enqueue(context, grant, credential, expires, false, highPriority);
    }

    static void enqueueInitial(Context context, String grant, String credential, long expires) {
        if (expires > System.currentTimeMillis()) enqueue(context, grant, credential, expires, true, false);
    }

    private static void enqueue(Context context, String grant, String credential, long expires, boolean initial, boolean highPriority) {
        String tag = WORK + ":" + grant;
        String workId = initial ? tag + ":initial" : tag + ":" + expires;
        OneTimeWorkRequest.Builder work = new OneTimeWorkRequest.Builder(DuoLocationWorker.class)
            .setInputData(new Data.Builder()
                .putString(GRANT, grant).putLong(EXPIRY, expires).putString(CREDENTIAL, credential).putBoolean(INITIAL, initial).build())
            .addTag(tag);
        if (highPriority && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            work.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        }
        WorkManager.getInstance(context).enqueueUniqueWork(workId, ExistingWorkPolicy.KEEP, work.build());
    }

    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext();
        String grant = getInputData().getString(GRANT);
        String credential = getInputData().getString(CREDENTIAL);
        try {
            if (getInputData().getBoolean("movement", false)) {
                if (grant == null || !grant.equals(grant(context)) || !canLocateInBackground(context)) return Result.success();
                String movementToken = preferences(context).getString("movementToken", null);
                LocationManager manager = context.getSystemService(LocationManager.class);
                Location last = manager == null ? null : manager.getLastKnownLocation(LocationManager.PASSIVE_PROVIDER);
                if (movementToken != null && usable(last)) {
                    long deadline = System.currentTimeMillis() + 15_000;
                    preferences(context).edit().putLong("lastMovement", System.currentTimeMillis()).apply();
                    JSONObject body = payload(context, last, deadline);
                    if (!isStopped() && grant.equals(grant(context))) send(movementToken, body, deadline);
                }
                return Result.success();
            }
            long expires = getInputData().getLong(EXPIRY, 0);
            if (grant == null || credential == null || !grant.equals(grant(context)) ||
                expires <= System.currentTimeMillis()) return Result.success();
            if (!getInputData().getBoolean(INITIAL, false)) {
                if (expires <= preferences(context).getLong(EXPIRY, 0)) return Result.success();
                preferences(context).edit().putLong(EXPIRY, expires).apply();
            }

            LocationManager manager = context.getSystemService(LocationManager.class);
            boolean precise = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
            if (manager == null || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) return Result.success();
            long lookupUntil = Math.min(expires - 5_000, System.currentTimeMillis() + 30_000);
            Location fix = locateFused(context, lookupUntil, false);
            boolean mapRequest = !getInputData().getBoolean(INITIAL, false);
            if (mapRequest && precise && (!usable(fix) || fix.getAccuracy() > 200)) {
                Location accurate = locateFused(context, lookupUntil, true);
                if (usable(accurate) && (!usable(fix) || accurate.getAccuracy() < fix.getAccuracy())) fix = accurate;
            }
            if (!usable(fix) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                fix = locate(manager, LocationManager.FUSED_PROVIDER, lookupUntil, 5_000);
            }
            if (!usable(fix)) fix = locate(manager, LocationManager.NETWORK_PROVIDER, lookupUntil, 5_000);
            if (!usable(fix) && mapRequest && precise) fix = locate(manager, LocationManager.GPS_PROVIDER, lookupUntil, 10_000);
            if (usable(fix) && !isStopped() && expires > System.currentTimeMillis() && grant.equals(grant(context))) {
                JSONObject body = payload(context, fix, expires);
                if (!isStopped() && expires > System.currentTimeMillis() && grant.equals(grant(context))) send(credential, body, expires);
            } else if (!usable(fix)) {
                Log.d(TAG, "No current location from Android providers");
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (IllegalArgumentException | SecurityException ignored) {
            // Expired payloads and revoked location permission need no retry.
        }
        return Result.success();
    }

    private static boolean usable(Location fix) {
        return fix != null && fix.hasAccuracy() && Math.abs(System.currentTimeMillis() - fix.getTime()) < 60_000;
    }

    @SuppressWarnings("MissingPermission")
    private Location locateFused(Context context, long expires, boolean precise) throws InterruptedException {
        long duration = Math.min(15_000, expires - System.currentTimeMillis());
        if (isStopped() || duration <= 0) return null;
        CancellationTokenSource cancellation = new CancellationTokenSource();
        try {
            CurrentLocationRequest request = new CurrentLocationRequest.Builder()
                .setPriority(precise ? Priority.PRIORITY_HIGH_ACCURACY : Priority.PRIORITY_BALANCED_POWER_ACCURACY)
                .setGranularity(Granularity.GRANULARITY_PERMISSION_LEVEL)
                .setMaxUpdateAgeMillis(30_000)
                .setDurationMillis(duration)
                .build();
            return Tasks.await(LocationServices.getFusedLocationProviderClient(context)
                .getCurrentLocation(request, cancellation.getToken()), duration, TimeUnit.MILLISECONDS);
        } catch (ExecutionException | TimeoutException | SecurityException ignored) {
            return null;
        } finally {
            cancellation.cancel();
        }
    }

    private Location locate(LocationManager manager, String provider, long expires, long timeout) throws InterruptedException {
        long remaining = expires - System.currentTimeMillis();
        if (isStopped() || remaining <= 0 || !manager.isProviderEnabled(provider)) return null;
        CancellationSignal cancellation = new CancellationSignal();
        CountDownLatch ready = new CountDownLatch(1);
        AtomicReference<Location> result = new AtomicReference<>();
        try {
            LocationManagerCompat.getCurrentLocation(manager, provider, cancellation, Runnable::run, fix -> {
                result.set(fix);
                ready.countDown();
            });
            ready.await(Math.min(remaining, timeout), TimeUnit.MILLISECONDS);
            return result.get();
        } finally {
            cancellation.cancel();
        }
    }

    private static JSONObject payload(Context context, Location fix, long expires) throws InterruptedException {
        JSONObject result = new JSONObject();
        JSONObject address = new JSONObject();
        try {
            result.put("latitude", fix.getLatitude());
            result.put("longitude", fix.getLongitude());
            result.put("accuracy", fix.hasAccuracy() ? fix.getAccuracy() : 0);
            result.put("captured_at", fix.getTime());
            result.put("address", address);
            if (Geocoder.isPresent()) {
                FutureTask<List<Address>> lookup = new FutureTask<>(() ->
                    new Geocoder(context, Locale.forLanguageTag("pl-PL")).getFromLocation(fix.getLatitude(), fix.getLongitude(), 1));
                new Thread(lookup).start();
                List<Address> places;
                try {
                    places = lookup.get(Math.max(0, Math.min(3_000, expires - System.currentTimeMillis())), TimeUnit.MILLISECONDS);
                } finally {
                    lookup.cancel(true);
                }
                if (places != null && !places.isEmpty()) {
                    Address place = places.get(0);
                    address.putOpt("street", place.getThoroughfare());
                    address.putOpt("number", place.getSubThoroughfare());
                    address.putOpt("city", place.getLocality() != null ? place.getLocality() : place.getSubAdminArea());
                    address.putOpt("country", place.getCountryName());
                }
            }
        } catch (InterruptedException interrupted) {
            throw interrupted;
        } catch (Exception ignored) {
            // Coordinates can still be used when the geocoder has no network or address.
        }
        return result;
    }

    private void send(String credential, JSONObject body, long expires) {
        HttpURLConnection connection = null;
        try {
            long remaining = expires - System.currentTimeMillis();
            if (remaining <= 0) return;
            connection = (HttpURLConnection) new URL("https://duonestapp.pl/api/location/update").openConnection();
            connection.setConnectTimeout((int) Math.min(remaining, 10_000));
            connection.setReadTimeout((int) Math.min(remaining, 10_000));
            connection.setRequestMethod("POST");
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + credential);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            try (java.io.OutputStream stream = connection.getOutputStream()) {
                stream.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            int status = connection.getResponseCode();
            if (status == 401) discardRevokedMovement(getApplicationContext(), credential);
            if (status != 200) Log.w(TAG, "Location upload rejected (HTTP " + status + ")");
        } catch (Exception ignored) {
            Log.d(TAG, "Location upload failed");
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

}
