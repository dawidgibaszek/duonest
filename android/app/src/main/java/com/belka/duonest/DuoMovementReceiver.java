package com.belka.duonest;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.location.LocationManager;
import android.os.Build;

public final class DuoMovementReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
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
    }
}
