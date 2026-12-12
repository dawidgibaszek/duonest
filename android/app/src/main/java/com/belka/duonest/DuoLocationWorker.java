package com.belka.duonest;

import android.Manifest;
import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.location.Address;
import android.location.Geocoder;
import android.location.Location;
import android.location.LocationManager;
import android.net.Uri;
import android.os.BatteryManager;
import android.os.Build;
import android.os.CancellationSignal;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationListenerCompat;
import androidx.core.location.LocationManagerCompat;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.WorkRequest;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.common.ConnectionResult;
import com.google.android.gms.common.GoogleApiAvailability;
import com.google.android.gms.location.CurrentLocationRequest;
import com.google.android.gms.location.Granularity;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;
import com.google.android.gms.tasks.Tasks;
import java.io.IOException;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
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
import org.json.JSONException;
import org.json.JSONObject;

public final class DuoLocationWorker extends Worker {
    private static final String TAG = "DuoLocation";
    private static final String WORK = "duonest-location-request";
    private static final String GRANT = "grantId";
    private static final String EXPIRY = "expiresAt";
    private static final String SESSION_EXPIRY = "sessionExpiresAt";
    private static final String CREDENTIAL = "credential";
    private static final String INITIAL = "initial";
    private static final String REQUEST = "requestId";
    private static final String USER_ID = "userId";
    private static final String SEALED_SECRET = "sealedDeviceSecret";
    private static final long RETRY_DELAY_MS = WorkRequest.MIN_BACKOFF_MILLIS;
    private static final long MIN_RETRY_BUDGET_MS = RETRY_DELAY_MS + 5_000;
    private static final long MAX_FIX_AGE_MS = 60_000;
    private static final long WIDGET_LOOKUP_MS = 8_000;
    private static final long BALANCED_LOOKUP_MS = 6_000;
    private static final int NO_RESPONSE = 0;
    private static final int EXPIRED = -1;
    private static final Constraints NETWORK = new Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED).build();
    private volatile Runnable cancelLookup;
    private volatile HttpURLConnection connectionInFlight;

    record DeviceAccess(String uid, String secret) {}
    private record Response(int status, JSONObject body) {}

    public DuoLocationWorker(@NonNull Context context, @NonNull WorkerParameters parameters) {
        super(context, parameters);
    }

    private static SharedPreferences preferences(Context context) {
        return context.getSharedPreferences("duonest-location", Context.MODE_PRIVATE);
    }

    static synchronized String grant(Context context) {
        return sessionDeadline(context) > System.currentTimeMillis()
            ? preferences(context).getString(GRANT, null) : null;
    }

    private static long sessionDeadline(Context context) {
        return preferences(context).getLong(SESSION_EXPIRY, 0);
    }

    static long acceptedSessionDeadline(boolean sameGrant, long stored, long incoming) {
        return sameGrant ? Math.min(stored, incoming) : incoming;
    }

    static synchronized DeviceAccess deviceAccess(Context context, String grant) {
        if (grant == null || !grant.equals(grant(context))) return null;
        SharedPreferences store = preferences(context);
        String uid = store.getString(USER_ID, null);
        String sealed = store.getString(SEALED_SECRET, null);
        if (uid == null || sealed == null) return null;
        try {
            String secret = DuoLocationSecret.decrypt(grant, uid, sealed);
            return secret != null ? new DeviceAccess(uid, secret) : null;
        } catch (GeneralSecurityException | IOException | RuntimeException ignored) {
            return null;
        }
    }

    static synchronized boolean setGrant(Context context, String grant, long sessionExpiresAt, String uid, String secret) {
        SharedPreferences store = preferences(context);
        String previous = store.getString(GRANT, null);
        long stored = sessionDeadline(context);
        boolean sameGrant = Objects.equals(previous, grant);
        long deadline = acceptedSessionDeadline(sameGrant && store.contains(SESSION_EXPIRY), stored, sessionExpiresAt);
        if (grant != null && deadline <= System.currentTimeMillis()) return false;
        String previousUid = store.getString(USER_ID, null);
        if (secret != null && (grant == null || secret.isEmpty() || uid == null || uid.isEmpty())) return false;
        if (sameGrant && grant != null && uid != null && previousUid != null && !uid.equals(previousUid)) return false;
        if (sameGrant && deadline == stored && secret == null && (uid == null || uid.equals(previousUid))) return true;
        SharedPreferences.Editor edit = store.edit().putString(GRANT, grant).putLong(SESSION_EXPIRY, deadline);
        if (!sameGrant || grant == null) edit.remove(EXPIRY).remove(USER_ID).remove(SEALED_SECRET);
        if (grant != null && uid != null && !uid.isEmpty()) edit.putString(USER_ID, uid);
        if (secret != null) {
            try {
                edit.putString(SEALED_SECRET, DuoLocationSecret.encrypt(grant, uid, secret));
            } catch (GeneralSecurityException | IOException | RuntimeException ignored) {
                return false;
            }
        }
        boolean saved = edit.commit();
        if (previous != null && (!sameGrant || stored != deadline)) {
            WorkManager.getInstance(context).cancelAllWorkByTag(WORK + ":" + previous);
        }
        return saved;
    }

    static synchronized void removeLegacyMovementCredentials(Context context) {
        preferences(context).edit().remove("movementToken").remove("lastMovement").apply();
    }

    static synchronized long workDeadline(Context context, String grant, long credentialExpiresAt) {
        return grant != null && grant.equals(grant(context))
            ? Math.min(sessionDeadline(context), credentialExpiresAt) : 0;
    }

    static boolean canLocateInBackground(Context context) {
        return Build.VERSION.SDK_INT < 29 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    public static synchronized void enqueue(Context context, Map<String, String> push) {
        String expiry = push.get(EXPIRY);
        String request = push.get(REQUEST);
        if (request == null || !request.matches("[a-f0-9]{32}") || expiry == null) return;
        String grant = grant(context);
        long expires;
        try {
            expires = Long.parseLong(expiry);
        } catch (NumberFormatException ignored) {
            return;
        }
        if (workDeadline(context, grant, expires) <= System.currentTimeMillis()) return;
        enqueue(context, grant, request, null, expires, false);
    }

    static synchronized void enqueueInitial(Context context, String grant, String credential, long expires) {
        if (!credential.isEmpty() && workDeadline(context, grant, expires) > System.currentTimeMillis()) {
            enqueue(context, grant, null, credential, expires, true);
        }
    }

    private static void enqueue(Context context, String grant, String request, String credential, long expires, boolean initial) {
        String tag = WORK + ":" + grant;
        String workId = tag + (initial ? ":initial:" + expires : ":claim:" + request);
        OneTimeWorkRequest work = new OneTimeWorkRequest.Builder(DuoLocationWorker.class)
            .setConstraints(NETWORK)
            .setInputData(new Data.Builder()
                .putString(GRANT, grant).putLong(EXPIRY, expires).putString(REQUEST, request)
                .putString(CREDENTIAL, credential).putBoolean(INITIAL, initial).build())
            .setBackoffCriteria(BackoffPolicy.LINEAR, RETRY_DELAY_MS, TimeUnit.MILLISECONDS)
            .addTag(tag).build();
        WorkManager.getInstance(context).enqueueUniqueWork(workId, ExistingWorkPolicy.KEEP, work);
    }

    private static boolean canLocateNow(Context context) {
        if (canLocateInBackground(context)) return true;
        ActivityManager.RunningAppProcessInfo process = new ActivityManager.RunningAppProcessInfo();
        ActivityManager.getMyMemoryState(process);
        return process.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND;
    }

    @NonNull @Override public Result doWork() {
        // An update can retain requests queued by a build distributed outside Google Play.
        Context context = getApplicationContext();
        String grant = getInputData().getString(GRANT);
        String request = getInputData().getString(REQUEST);
        String credential = getInputData().getString(CREDENTIAL);
        long credentialExpiresAt = getInputData().getLong(EXPIRY, 0);
        try {
            boolean initial = getInputData().getBoolean(INITIAL, false);
            boolean lowPower = false;
            String phase = initial ? "initial" : "requested";
            long expires = workDeadline(context, grant, credentialExpiresAt);
            if (isStopped() || expires <= System.currentTimeMillis()) {
                Log.d(TAG, phase + " location work expired or inactive");
                return Result.success();
            }
            DeviceAccess device = request == null ? null : deviceAccess(context, grant);
            if (!initial) {
                if (device == null) return Result.success();
                Response claim = post(grant, Uri.encode(device.uid()) + "." + device.secret(),
                    new JSONObject().put(GRANT, grant).put(REQUEST, request), credentialExpiresAt, true);
                if (claim.status() != HttpURLConnection.HTTP_OK) {
                    return finishAttempt(workDeadline(context, grant, credentialExpiresAt), claim.status(), true);
                }
                credential = claim.body().optString(CREDENTIAL, "");
                credentialExpiresAt = Math.min(credentialExpiresAt, claim.body().optLong(EXPIRY));
                lowPower = claim.body().optBoolean("lowPower");
            } else if (credential == null || credential.isEmpty()) {
                return Result.success();
            }
            expires = workDeadline(context, grant, credentialExpiresAt);
            if (isStopped() || credential.isEmpty() || expires <= System.currentTimeMillis()) return Result.success();
            LocationManager manager = context.getSystemService(LocationManager.class);
            String unavailable = locationUnavailable(context, manager);
            if (initial && unavailable != null && !"services-disabled".equals(unavailable)) return Result.failure();
            long freshAfter = initial || lowPower ? 0 : SystemClock.elapsedRealtimeNanos();
            Location fix = null;
            if (unavailable == null) {
                long lookupBudget = lowPower ? WIDGET_LOOKUP_MS : 20_000;
                long lookupUntil = Math.min(expires - 5_000, System.currentTimeMillis() + lookupBudget);
                fix = findFix(context, manager, lookupUntil, initial, freshAfter, lowPower);
                unavailable = locationUnavailable(context, manager);
            }
            expires = workDeadline(context, grant, credentialExpiresAt);
            if (isStopped() || expires <= System.currentTimeMillis()) return Result.success();
            JSONObject body;
            if (unavailable == null && usable(fix, freshAfter)) {
                body = payload(context, fix, expires);
            } else if (!initial) {
                body = new JSONObject().put("locationStatus", unavailable == null ? "unavailable" : unavailable);
            } else {
                return finishAttempt(expires, NO_RESPONSE, true);
            }
            int status = post(grant, credential, body, credentialExpiresAt, false).status();
            Log.d(TAG, phase + " location upload finished (status " + status + ")");
            return finishAttempt(workDeadline(context, grant, credentialExpiresAt), status, !lowPower);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (JSONException ignored) {
            return Result.failure();
        }
        return Result.success();
    }

    private static String locationUnavailable(Context context, LocationManager manager) {
        if (!canLocateNow(context) || ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
                != PackageManager.PERMISSION_GRANTED) return "permission-denied";
        if (manager == null) return "unavailable";
        try {
            return LocationManagerCompat.isLocationEnabled(manager) ? null : "services-disabled";
        } catch (SecurityException ignored) {
            return "permission-denied";
        }
    }

    private Location findFix(Context context, LocationManager manager, long until, boolean initial, long freshAfter, boolean lowPower)
            throws InterruptedException {
        long maxUpdateAge = freshAfter > 0 ? 0 : 30_000;
        if (lowPower || initial) {
            if (lowPower) maxUpdateAge = MAX_FIX_AGE_MS - 1;
            Location cached = findCachedFix(manager, maxUpdateAge, lowPower ? 50_000 : 200);
            if (cached != null) return cached;
        }
        boolean googleLocation = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
            == ConnectionResult.SUCCESS;
        Location fix = googleLocation ? locateFused(context, until, false, maxUpdateAge, BALANCED_LOOKUP_MS) : null;
        if (!usable(fix, freshAfter)) {
            long widgetNetworkLookup = googleLocation ? WIDGET_LOOKUP_MS - BALANCED_LOOKUP_MS : WIDGET_LOOKUP_MS;
            fix = locate(manager, LocationManager.NETWORK_PROVIDER, until, freshAfter, lowPower ? widgetNetworkLookup : 4_000);
        }
        if (lowPower) return fix;
        boolean precise = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
        if (precise && (!usable(fix, freshAfter) || (!initial && fix.getAccuracy() > 200))) {
            if (googleLocation) {
                Location accurate = locateFused(context, until, true, 0, 10_000);
                if (usable(accurate, freshAfter) && (!usable(fix, freshAfter) || accurate.getAccuracy() < fix.getAccuracy())) {
                    return accurate;
                }
            }
            if (!googleLocation || (!usable(fix, freshAfter) && freshAfter > 0)) {
                Location gps = locate(manager, LocationManager.GPS_PROVIDER, until, freshAfter, 10_000);
                if (usable(gps, freshAfter) && (!usable(fix, freshAfter) || gps.getAccuracy() < fix.getAccuracy())) return gps;
            }
        }
        return fix;
    }

    @SuppressWarnings("MissingPermission")
    private static Location findCachedFix(LocationManager manager, long maxAgeMs, int maxAccuracy) {
        long earliest = SystemClock.elapsedRealtimeNanos() - TimeUnit.MILLISECONDS.toNanos(maxAgeMs);
        long now = System.currentTimeMillis();
        Location newest = null;
        for (String provider : manager.getProviders(true)) {
            try {
                Location fix = manager.getLastKnownLocation(provider);
                if (usable(fix, earliest) && fix.getAccuracy() <= maxAccuracy &&
                    fix.getTime() >= now - maxAgeMs && fix.getTime() <= now &&
                    (newest == null || fix.getElapsedRealtimeNanos() > newest.getElapsedRealtimeNanos())) {
                    newest = fix;
                }
            } catch (IllegalArgumentException | SecurityException ignored) {
                // Other providers may be accessible with the current permission.
            }
        }
        return newest;
    }

    private Result finishAttempt(long expires, int status, boolean allowRetry) {
        if (status == HttpURLConnection.HTTP_OK || status == EXPIRED) return Result.success();
        if (!isStopped() && shouldRetry(getRunAttemptCount(), expires - System.currentTimeMillis(), status, allowRetry)) {
            return Result.retry();
        }
        return Result.failure();
    }

    static boolean shouldRetry(int attempt, long remaining, int status, boolean allowRetry) {
        boolean transientFailure = status == NO_RESPONSE || status == HttpURLConnection.HTTP_CLIENT_TIMEOUT
            || status == 429 || (status >= 500 && status <= 599);
        return allowRetry && attempt == 0 && remaining > MIN_RETRY_BUDGET_MS && transientFailure;
    }

    static boolean usable(Location fix, long freshAfter) {
        if (fix == null || !fix.hasAccuracy() || !Float.isFinite(fix.getAccuracy()) ||
                fix.getAccuracy() < 0 || fix.getAccuracy() > 50_000 ||
                !Double.isFinite(fix.getLatitude()) || Math.abs(fix.getLatitude()) > 90 ||
                !Double.isFinite(fix.getLongitude()) || Math.abs(fix.getLongitude()) > 180 ||
                fix.getElapsedRealtimeNanos() < freshAfter) return false;
        long age = SystemClock.elapsedRealtimeNanos() - fix.getElapsedRealtimeNanos();
        return age >= 0 && age < TimeUnit.MILLISECONDS.toNanos(MAX_FIX_AGE_MS);
    }

    @Override public void onStopped() {
        Runnable cancel = cancelLookup;
        if (cancel != null) cancel.run();
        HttpURLConnection connection = connectionInFlight;
        if (connection != null) connection.disconnect();
    }

    @SuppressWarnings("MissingPermission")
    private Location locateFused(Context context, long expires, boolean precise, long maxUpdateAge, long timeout)
            throws InterruptedException {
        long duration = Math.min(timeout, expires - System.currentTimeMillis());
        if (isStopped() || duration <= 0) return null;
        CancellationTokenSource cancellation = new CancellationTokenSource();
        try {
            cancelLookup = cancellation::cancel;
            if (isStopped()) return null;
            CurrentLocationRequest request = new CurrentLocationRequest.Builder()
                .setPriority(precise ? Priority.PRIORITY_HIGH_ACCURACY : Priority.PRIORITY_BALANCED_POWER_ACCURACY)
                .setGranularity(Granularity.GRANULARITY_PERMISSION_LEVEL)
                .setMaxUpdateAgeMillis(maxUpdateAge)
                .setDurationMillis(duration)
                .build();
            return Tasks.await(LocationServices.getFusedLocationProviderClient(context)
                .getCurrentLocation(request, cancellation.getToken()), duration, TimeUnit.MILLISECONDS);
        } catch (ExecutionException | TimeoutException | SecurityException | java.util.concurrent.CancellationException ignored) {
            return null;
        } finally {
            cancellation.cancel();
            cancelLookup = null;
        }
    }

    @SuppressWarnings("MissingPermission")
    private Location locate(LocationManager manager, String provider, long expires, long freshAfter, long timeout)
            throws InterruptedException {
        long remaining = expires - System.currentTimeMillis();
        if (isStopped() || remaining <= 0) return null;
        CancellationSignal cancellation = new CancellationSignal();
        CountDownLatch ready = new CountDownLatch(1);
        AtomicReference<Location> result = new AtomicReference<>();
        LocationListenerCompat listener = fix -> {
            if (freshAfter > 0 && !usable(fix, freshAfter)) return;
            result.set(fix);
            ready.countDown();
        };
        boolean listening = false;
        try {
            if (!manager.isProviderEnabled(provider)) return null;
            cancelLookup = () -> {
                cancellation.cancel();
                ready.countDown();
            };
            if (isStopped()) return null;
            if (freshAfter > 0) {
                // Older Android versions can satisfy getCurrentLocation with a cached fix.
                manager.requestLocationUpdates(provider, 0L, 0f, listener, Looper.getMainLooper());
                listening = true;
            } else {
                LocationManagerCompat.getCurrentLocation(manager, provider, cancellation, Runnable::run, listener::onLocationChanged);
            }
            ready.await(Math.min(remaining, timeout), TimeUnit.MILLISECONDS);
            return result.get();
        } catch (IllegalArgumentException | SecurityException | android.os.OperationCanceledException ignored) {
            return null;
        } finally {
            cancellation.cancel();
            if (listening) {
                try {
                    manager.removeUpdates(listener);
                } catch (SecurityException ignored) {
                    // Android may already have removed the listener after permission was revoked.
                }
            }
            cancelLookup = null;
        }
    }

    private JSONObject payload(Context context, Location fix, long expires) throws InterruptedException {
        JSONObject result = new JSONObject();
        JSONObject address = new JSONObject();
        try {
            result.put("latitude", fix.getLatitude());
            result.put("longitude", fix.getLongitude());
            result.put("accuracy", fix.hasAccuracy() ? fix.getAccuracy() : 0);
            result.put("captured_at", fix.getTime());
            result.put("address", address);
            BatteryManager battery = context.getSystemService(BatteryManager.class);
            if (battery != null) {
                int percent = battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
                if (percent >= 0 && percent <= 100) result.put("battery_percent", percent);
            }
            long geocodeBudget = Math.min(3_000, expires - System.currentTimeMillis() - 2_000);
            if (!isStopped() && geocodeBudget > 0 && Geocoder.isPresent()) {
                FutureTask<List<Address>> lookup = new FutureTask<>(() ->
                    new Geocoder(context, Locale.forLanguageTag("pl-PL")).getFromLocation(fix.getLatitude(), fix.getLongitude(), 1));
                List<Address> places;
                try {
                    cancelLookup = () -> lookup.cancel(true);
                    if (isStopped()) return result;
                    new Thread(lookup, "DuoLocationGeocoder").start();
                    places = lookup.get(geocodeBudget, TimeUnit.MILLISECONDS);
                } finally {
                    lookup.cancel(true);
                    cancelLookup = null;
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

    private Response post(String grant, String credential, JSONObject body, long credentialExpiresAt, boolean claim)
            throws JSONException {
        HttpURLConnection connection = null;
        Context context = getApplicationContext();
        try {
            long expires = workDeadline(context, grant, credentialExpiresAt);
            long remaining = expires - System.currentTimeMillis();
            if (isStopped() || remaining <= 0) return new Response(EXPIRED, null);
            String endpoint = "https://duonestapp.pl/api/location/" + (claim ? "claim" : "update");
            connection = (HttpURLConnection) new URL(endpoint).openConnection();
            connectionInFlight = connection;
            connection.setConnectTimeout((int) Math.min(remaining, 10_000));
            connection.setReadTimeout((int) Math.min(remaining, 10_000));
            connection.setRequestMethod("POST");
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Authorization", "Bearer " + credential);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            connection.setFixedLengthStreamingMode(payload.length);
            if (isStopped() || workDeadline(context, grant, credentialExpiresAt) <= System.currentTimeMillis()) {
                return new Response(EXPIRED, null);
            }
            try (java.io.OutputStream stream = connection.getOutputStream()) {
                if (isStopped() || workDeadline(context, grant, credentialExpiresAt) <= System.currentTimeMillis()) {
                    return new Response(EXPIRED, null);
                }
                stream.write(payload);
            }
            int status = connection.getResponseCode();
            if (!claim || status != HttpURLConnection.HTTP_OK) return new Response(status, null);
            try (InputStreamReader reader = new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8)) {
                char[] chunk = new char[512];
                StringBuilder contents = new StringBuilder();
                for (int read; (read = reader.read(chunk)) != -1;) {
                    if (isStopped() || workDeadline(context, grant, credentialExpiresAt) <= System.currentTimeMillis()) {
                        return new Response(EXPIRED, null);
                    }
                    contents.append(chunk, 0, read);
                    if (contents.length() > 4096) throw new JSONException("Invalid location claim response");
                }
                return new Response(status, new JSONObject(contents.toString()));
            }
        } catch (IOException ignored) {
            return new Response(NO_RESPONSE, null);
        } catch (IllegalArgumentException ignored) {
            return new Response(HttpURLConnection.HTTP_BAD_REQUEST, null);
        } finally {
            if (connection != null) connection.disconnect();
            connectionInFlight = null;
        }
    }

}
