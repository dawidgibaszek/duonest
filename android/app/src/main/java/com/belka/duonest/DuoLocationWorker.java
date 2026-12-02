package com.belka.duonest;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationManager;
import android.os.Build;
import android.os.CancellationSignal;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.json.JSONObject;

public final class DuoLocationWorker extends Worker {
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

    static void setGrant(Context context, String grant) {
        String previous = grant(context);
        if (Objects.equals(previous, grant)) return;
        preferences(context).edit().putString(GRANT, grant).remove(EXPIRY).apply();
        if (previous != null) WorkManager.getInstance(context).cancelAllWorkByTag(WORK + ":" + previous);
    }

    static boolean canLocateInBackground(Context context) {
        return Build.VERSION.SDK_INT < 29 || ContextCompat.checkSelfPermission(context,
            Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static void enqueue(Context context, Map<String, String> push) {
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
        enqueue(context, grant, credential, expires, false);
    }

    static void enqueueInitial(Context context, String grant, String credential, long expires) {
        if (expires > System.currentTimeMillis()) enqueue(context, grant, credential, expires, true);
    }

    private static void enqueue(Context context, String grant, String credential, long expires, boolean initial) {
        String tag = WORK + ":" + grant;
        String workId = initial ? tag + ":initial" : tag + ":" + expires;
        WorkManager.getInstance(context).enqueueUniqueWork(workId, ExistingWorkPolicy.KEEP,
            new OneTimeWorkRequest.Builder(DuoLocationWorker.class).setInputData(new Data.Builder()
                .putString(GRANT, grant).putLong(EXPIRY, expires).putString(CREDENTIAL, credential).putBoolean(INITIAL, initial).build())
                .addTag(tag).build());
    }

    @NonNull @Override public Result doWork() {
        Context context = getApplicationContext();
        String grant = getInputData().getString(GRANT);
        String credential = getInputData().getString(CREDENTIAL);
        try {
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
            Location fix = locate(manager, LocationManager.NETWORK_PROVIDER, expires, 5_000);
            if (fix == null && precise) fix = locate(manager, LocationManager.GPS_PROVIDER, expires, 12_000);
            if (fix != null && fix.hasAccuracy() && Math.abs(System.currentTimeMillis() - fix.getTime()) < 60_000
                && !isStopped() && expires > System.currentTimeMillis() && grant.equals(grant(context))) {
                JSONObject body = payload(context, fix, expires);
                if (!isStopped() && expires > System.currentTimeMillis() && grant.equals(grant(context))) send(credential, body);
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (IllegalArgumentException | SecurityException ignored) {
            // Expired payloads and revoked location permission need no retry.
        }
        return Result.success();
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

    private void send(String credential, JSONObject body) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL("https://duonestapp.pl/api/location/update").openConnection();
            connection.setConnectTimeout(10_000);
            connection.setReadTimeout(10_000);
            connection.setRequestMethod("POST");
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + credential);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            try (java.io.OutputStream stream = connection.getOutputStream()) {
                stream.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            connection.getResponseCode();
        } catch (Exception ignored) {
            // The short-lived request ends if the upload fails.
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

}
