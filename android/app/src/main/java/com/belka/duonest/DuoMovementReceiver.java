package com.belka.duonest;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.location.LocationManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.ContextCompat;
import com.google.android.gms.location.ActivityTransitionResult;
import java.util.concurrent.atomic.AtomicBoolean;

public final class DuoMovementReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (DuoHistoryService.TRANSITION.equals(intent.getAction())) {
            ActivityTransitionResult result = ActivityTransitionResult.extractResult(intent);
            if (result != null) result.getTransitionEvents().forEach(event -> DuoHistoryService.onTransition(context, event));
            return;
        }
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            restoreHistory(context);
            return;
        }
        if (!Intent.ACTION_MY_PACKAGE_REPLACED.equals(intent.getAction())) return;
        // Cancel the previous release's passive registration, even when the app is closed.
        Intent legacy = new Intent(context, DuoMovementReceiver.class).setAction("com.belka.duonest.PASSIVE_LOCATION");
        int flags = PendingIntent.FLAG_NO_CREATE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
        PendingIntent pending = PendingIntent.getBroadcast(context, 0, legacy, flags);
        if (pending != null) {
            LocationManager manager = context.getSystemService(LocationManager.class);
            try {
                if (manager != null) manager.removeUpdates(pending);
            } catch (IllegalArgumentException | SecurityException ignored) {
                // Cancel the pending intent even if the permission has already been revoked.
            } finally {
                pending.cancel();
            }
        }
        DuoLocationWorker.removeLegacyMovementCredentials(context);
        restoreHistory(context);
    }

    private void restoreHistory(Context context) {
        if (DuoHistoryStore.grant(context) == null || !DuoLocationWorker.canLocateInBackground(context) ||
            !DuoHistoryService.hasPrecisePermission(context) || !DuoHistoryService.notificationsEnabled(context)) return;
        try {
            ContextCompat.startForegroundService(context, new Intent(context, DuoHistoryService.class));
            return;
        } catch (IllegalStateException | SecurityException ignored) {
            // A movement transition can wake the recorder if the system restricts this launch.
        }
        var subscription = DuoHistoryService.subscribeMotion(context);
        if (subscription == null) return;
        var pending = goAsync();
        var main = new Handler(Looper.getMainLooper());
        var done = new AtomicBoolean();
        Runnable finish = () -> {
            if (done.compareAndSet(false, true)) pending.finish();
        };
        main.postDelayed(finish, 7_000);
        subscription.addOnCompleteListener(result -> {
            main.removeCallbacks(finish);
            finish.run();
        });
    }
}
