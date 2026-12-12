package com.belka.duonest;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationManager;
import android.os.BatteryManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.ResultReceiver;
import android.os.SystemClock;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;
import com.google.android.gms.location.ActivityRecognition;
import com.google.android.gms.location.ActivityTransition;
import com.google.android.gms.location.ActivityTransitionEvent;
import com.google.android.gms.location.ActivityTransitionRequest;
import com.google.android.gms.location.DetectedActivity;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.Task;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.TimeUnit;

public final class DuoHistoryService extends Service {
    static final String TRANSITION = "com.belka.duonest.HISTORY_TRANSITION";
    static final String RESULT = "historyResult";
    static final String ACTIVITY_TYPE = "historyActivityType";
    static final String ACTIVITY_ELAPSED = "historyActivityElapsed";
    private static final String STOP = "com.belka.duonest.HISTORY_STOP";
    private static final String CHANNEL = "duonest_location_history";
    private static final int NOTICE = 1972;
    private static final long CHECKPOINT_INTERVAL = 25_000;
    private static final long MOTION_MAX_AGE = 20 * 60_000;
    private static volatile DuoHistoryService running;
    private final Handler main = new Handler(Looper.getMainLooper());
    private FusedLocationProviderClient fused;
    private DuoHistoryStore.Grant session;
    private DuoHistoryTrip detector;
    private DuoHistoryTrip.Trip completed;
    private Sampler sampler;
    private LocationCallback callback;
    private long lastCheckpoint;
    private long motionAt;
    private int motionType = DetectedActivity.UNKNOWN;
    private boolean ready;
    private ResultReceiver startResult;

    private record Sampler(long interval, float distance, int priority) {}

    private final Runnable permissionCheck = new Runnable() {
        @Override public void run() {
            if (!checkSession()) return;
            try {
                if (detector == null) detector = new DuoHistoryTrip(DuoHistoryStore.recover(DuoHistoryService.this, session));
                recoverInterruptedTrip();
                configureSampling();
            } catch (IOException unavailable) {
                // Retry reading the checkpoint before collecting any new fixes.
                resolveStart(0);
            }
            main.postDelayed(this, Math.min(20_000, Math.max(100, session.expiresAt() - System.currentTimeMillis())));
        }
    };

    static boolean hasPrecisePermission(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    static boolean locationEnabled(Context context) {
        LocationManager manager = context.getSystemService(LocationManager.class);
        return manager != null && LocationManagerCompat.isLocationEnabled(manager);
    }

    static boolean notificationsEnabled(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || !NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT < 26) return true;
        NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
        return channel == null || channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
    }

    static boolean active(DuoHistoryStore.Grant grant) {
        DuoHistoryService service = running;
        return grant != null && service != null && service.ready && grant.matches(service.session);
    }

    static void stop(Context context, DuoHistoryStore.Grant expected, boolean revoke) {
        Context app = context.getApplicationContext();
        Runnable stop = () -> {
            if (expected != null && !expected.matches(DuoHistoryStore.grant(app))) return;
            DuoHistoryStore.stop(app, expected, revoke);
            app.stopService(new Intent(app, DuoHistoryService.class));
        };
        if (Looper.myLooper() == Looper.getMainLooper()) stop.run();
        else new Handler(Looper.getMainLooper()).post(stop);
    }

    static void onTransition(Context context, ActivityTransitionEvent event) {
        DuoHistoryService service = running;
        long elapsed = TimeUnit.NANOSECONDS.toMillis(event.getElapsedRealTimeNanos());
        long age = SystemClock.elapsedRealtime() - elapsed;
        if (age < 0 || age > DuoHistoryTrip.MOTION_BURST_MS) return;
        if (service == null) {
            if (event.getTransitionType() != ActivityTransition.ACTIVITY_TRANSITION_ENTER ||
                event.getActivityType() == DetectedActivity.STILL || DuoHistoryStore.grant(context) == null ||
                !DuoLocationWorker.canLocateInBackground(context) || !hasPrecisePermission(context) ||
                !notificationsEnabled(context)) return;
            try {
                Intent launch = new Intent(context, DuoHistoryService.class)
                    .putExtra(ACTIVITY_TYPE, event.getActivityType()).putExtra(ACTIVITY_ELAPSED, elapsed);
                ContextCompat.startForegroundService(context, launch);
            } catch (IllegalStateException | SecurityException ignored) {
                // System or vendor restrictions can still require opening the app.
            }
            return;
        }
        if (service.session == null) return;
        if (event.getTransitionType() == ActivityTransition.ACTIVITY_TRANSITION_ENTER) {
            service.motionType = event.getActivityType();
            service.motionAt = elapsed;
        } else if (service.motionType == event.getActivityType()) {
            service.motionType = DetectedActivity.UNKNOWN;
        }
        service.configureSampling();
    }

    @Override public IBinder onBind(Intent intent) {
        return null;
    }

    @Override public void onCreate() {
        super.onCreate();
        fused = LocationServices.getFusedLocationProviderClient(this);
        running = this;
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && STOP.equals(intent.getAction())) {
            stop(this, null, true);
            return START_NOT_STICKY;
        }
        ResultReceiver result = intent == null ? null : intent.getParcelableExtra(RESULT);
        DuoHistoryStore.Grant grant = DuoHistoryStore.grant(this);
        if (grant == null || !hasPrecisePermission(this) || !notificationsEnabled(this)) {
            if (result != null) result.send(0, null);
            if (grant != null) DuoHistoryStore.stop(this, grant, true);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!grant.matches(session)) {
            removeUpdates();
            ready = false;
            completed = null;
            detector = null;
            lastCheckpoint = 0;
        }
        session = grant;
        if (intent != null && intent.hasExtra(ACTIVITY_ELAPSED)) {
            motionAt = intent.getLongExtra(ACTIVITY_ELAPSED, 0);
            motionType = intent.getIntExtra(ACTIVITY_TYPE, DetectedActivity.UNKNOWN);
        }
        if (result != null) {
            resolveStart(0);
            startResult = result;
        }
        try {
            Notification notice = notification();
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTICE, notice, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
            else startForeground(NOTICE, notice);
        } catch (RuntimeException denied) {
            resolveStart(0);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ready) resolveStart(1);
        DuoHistoryStore.resumePending(this);
        subscribeMotion(this);
        main.removeCallbacks(permissionCheck);
        permissionCheck.run();
        return DuoLocationWorker.canLocateInBackground(this) ? START_STICKY : START_NOT_STICKY;
    }

    private boolean checkSession() {
        var current = DuoHistoryStore.grant(this);
        if (session == null || !session.matches(current)) {
            stopSelf();
            return false;
        }
        if (!hasPrecisePermission(this) || !notificationsEnabled(this)) {
            stop(this, session, true);
            return false;
        }
        return true;
    }

    private Notification notification() {
        if (Build.VERSION.SDK_INT >= 26) {
            var manager = getSystemService(NotificationManager.class);
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,
                getString(R.string.duo_history_channel), NotificationManager.IMPORTANCE_LOW));
        }
        int flags = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent open = PendingIntent.getActivity(this, NOTICE,
            new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), flags);
        PendingIntent stop = PendingIntent.getService(this, NOTICE,
            new Intent(this, DuoHistoryService.class).setAction(STOP), flags);
        return new NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_duonest)
            .setContentTitle(getString(R.string.duo_history_tracking))
            .setContentText(getString(R.string.duo_history_tracking_description))
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(open)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .addAction(0, getString(R.string.duo_history_stop), stop)
            .build();
    }

    private static PendingIntent transitionIntent(Context context) {
        return PendingIntent.getBroadcast(context, NOTICE,
            new Intent(context, DuoMovementReceiver.class).setAction(TRANSITION),
            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
    }

    static Task<Void> subscribeMotion(Context context) {
        if (Build.VERSION.SDK_INT >= 29 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.ACTIVITY_RECOGNITION) != PackageManager.PERMISSION_GRANTED) return null;
        var transitions = new ArrayList<ActivityTransition>();
        for (int type : new int[]{DetectedActivity.STILL, DetectedActivity.WALKING, DetectedActivity.RUNNING,
            DetectedActivity.ON_BICYCLE, DetectedActivity.IN_VEHICLE}) {
            for (int event : new int[]{ActivityTransition.ACTIVITY_TRANSITION_ENTER, ActivityTransition.ACTIVITY_TRANSITION_EXIT}) {
                transitions.add(new ActivityTransition.Builder().setActivityType(type).setActivityTransition(event).build());
            }
        }
        try {
            return ActivityRecognition.getClient(context)
                .requestActivityTransitionUpdates(new ActivityTransitionRequest(transitions), transitionIntent(context));
        } catch (SecurityException ignored) {
            // Fall back to displacement without assigning a transport type.
            return null;
        }
    }

    private void configureSampling() {
        if (session == null || detector == null) return;
        long now = System.currentTimeMillis();
        int activity = currentActivity();
        boolean motionCandidate = SystemClock.elapsedRealtime() - motionAt < DuoHistoryTrip.MOTION_BURST_MS &&
            activity != DetectedActivity.STILL && activity != DetectedActivity.UNKNOWN;
        boolean moving = detector.needsPreciseFix(now) || motionCandidate;
        PowerManager power = getSystemService(PowerManager.class);
        BatteryManager battery = getSystemService(BatteryManager.class);
        int batteryLevel = battery == null ? -1 : battery.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
        boolean lowPower = (power != null && power.isPowerSaveMode()) || (batteryLevel >= 0 && batteryLevel <= 15);
        Sampler desired;
        if (!moving) {
            desired = new Sampler(lowPower ? 60_000 : 35_000, lowPower ? 25 : 16, Priority.PRIORITY_BALANCED_POWER_ACCURACY);
        } else {
            long stoppedFor = detector.stopDuration(now);
            boolean departing = motionCandidate && SystemClock.elapsedRealtime() - motionAt < stoppedFor;
            long interval = samplingInterval(activity, lowPower, departing ? 0 : stoppedFor);
            desired = new Sampler(interval, 0, Priority.PRIORITY_HIGH_ACCURACY);
        }
        if (desired.equals(sampler)) return;
        removeUpdates();
        sampler = desired;
        var request = new LocationRequest.Builder(desired.priority(), desired.interval())
            .setMinUpdateIntervalMillis(desired.interval())
            .setMinUpdateDistanceMeters(desired.distance())
            .setMaxUpdateAgeMillis(0)
            .build();
        LocationCallback listener = new LocationCallback() {
            @Override public void onLocationResult(LocationResult result) {
                if (callback == this) receive(result.getLocations());
            }
        };
        callback = listener;
        try {
            fused.requestLocationUpdates(request, listener, Looper.getMainLooper()).addOnCompleteListener(result -> {
                if (callback != listener) return;
                if (!result.isSuccessful()) {
                    // Retry a failed registration on the next permission check, including after a sampler change.
                    callback = null;
                    sampler = null;
                    ready = false;
                    resolveStart(0);
                    return;
                }
                ready = true;
                resolveStart(1);
            });
        } catch (SecurityException denied) {
            resolveStart(0);
            stopSelf();
        }
    }

    private int currentActivity() {
        long age = SystemClock.elapsedRealtime() - motionAt;
        return motionAt > 0 && age >= 0 && age < MOTION_MAX_AGE ? motionType : DetectedActivity.UNKNOWN;
    }

    static long samplingInterval(int activity, boolean lowPower, long stoppedFor) {
        // Slow down only once the stop is sustained. Keep sampling to detect departures.
        if (stoppedFor >= 60_000 || (stoppedFor > 0 && lowPower)) return 25_000;
        if (stoppedFor > 0) return 15_000;
        if (lowPower) return 22_000;
        return switch (activity) {
            case DetectedActivity.IN_VEHICLE -> 5_000;
            case DetectedActivity.ON_BICYCLE -> 8_000;
            case DetectedActivity.RUNNING -> 10_000;
            case DetectedActivity.WALKING -> 18_000;
            default -> 15_000;
        };
    }

    private void receive(List<Location> batch) {
        if (!checkSession()) return;
        for (Location fix : batch) {
            long age = SystemClock.elapsedRealtime() - TimeUnit.NANOSECONDS.toMillis(fix.getElapsedRealtimeNanos());
            if (age < 0 || age > 120_000 || !fix.hasAccuracy() ||
                fix.getTime() >= session.expiresAt() || fix.getTime() <= 0 || fix.getTime() > System.currentTimeMillis() + 30_000 ||
                !Double.isFinite(fix.getLatitude()) || Math.abs(fix.getLatitude()) > 90 ||
                !Double.isFinite(fix.getLongitude()) || Math.abs(fix.getLongitude()) > 180 ||
                !Float.isFinite(fix.getAccuracy())) continue;
            double speed = fix.hasSpeed() && Float.isFinite(fix.getSpeed()) ? fix.getSpeed() : -1;
            if (Build.VERSION.SDK_INT >= 26 && fix.hasSpeedAccuracy() && fix.getSpeedAccuracyMetersPerSecond() > 3) speed = -1;
            try {
                // Retry a local write before advancing the detector beyond a completed trip.
                saveCompleted();
                long previousSample = detector.lastSampleTime();
                completed = detector.accept(point(fix, speed), speed);
                boolean saved = saveCompleted();
                if (!saved && detector.lastSampleTime() != previousSample &&
                    (lastCheckpoint == 0 || previousSample == 0 || SystemClock.elapsedRealtime() - lastCheckpoint >= CHECKPOINT_INTERVAL)) {
                    var active = detector.active();
                    if (active == null) continue;
                    DuoHistoryStore.checkpoint(this, session, active);
                    lastCheckpoint = SystemClock.elapsedRealtime();
                }
            } catch (IOException ignored) {
                // Keep the last atomic checkpoint and retry on the next fix.
            }
        }
        configureSampling();
    }

    private boolean saveCompleted() throws IOException {
        if (completed == null) return false;
        if (!DuoHistoryStore.complete(this, session, completed, detector.active())) return false;
        completed = null;
        lastCheckpoint = SystemClock.elapsedRealtime();
        return true;
    }

    private void recoverInterruptedTrip() {
        try {
            saveCompleted();
            if (completed != null) return;
            completed = detector.recover(System.currentTimeMillis());
            saveCompleted();
        } catch (IOException ignored) {
            // Retry the completed trip on the next service check or location fix.
        }
    }

    private DuoHistoryTrip.Point point(Location fix, double speed) {
        String label = switch (currentActivity()) {
            case DetectedActivity.WALKING -> speed <= 3.5 ? "walking" : "unknown";
            case DetectedActivity.RUNNING -> speed <= 8 ? "running" : "unknown";
            case DetectedActivity.ON_BICYCLE -> speed <= 22 ? "cycling" : "unknown";
            case DetectedActivity.IN_VEHICLE -> "vehicle";
            default -> "unknown";
        };
        double confidence = "unknown".equals(label) ? 0 : (speed < 0 ? 0.55 : 0.7);
        return new DuoHistoryTrip.Point(fix.getTime(), fix.getLatitude(), fix.getLongitude(), fix.getAccuracy(), label, confidence);
    }

    private void removeUpdates() {
        if (callback != null) fused.removeLocationUpdates(callback);
        callback = null;
        sampler = null;
    }

    private void resolveStart(int code) {
        if (startResult != null) startResult.send(code, null);
        startResult = null;
    }

    @Override public void onDestroy() {
        ready = false;
        if (running == this) running = null;
        resolveStart(0);
        main.removeCallbacksAndMessages(null);
        removeUpdates();
        PendingIntent transitions = transitionIntent(this);
        try {
            ActivityRecognition.getClient(this).removeActivityTransitionUpdates(transitions);
        } catch (SecurityException ignored) {
            // Cancel the PendingIntent even if activity permission was withdrawn.
        }
        transitions.cancel();
        if (session != null && detector != null && session.matches(DuoHistoryStore.grant(this))) {
            try {
                if (!saveCompleted()) DuoHistoryStore.checkpoint(this, session, detector.active());
            } catch (IOException ignored) {
                // The preceding atomic checkpoint remains readable.
            }
        }
        super.onDestroy();
    }
}
