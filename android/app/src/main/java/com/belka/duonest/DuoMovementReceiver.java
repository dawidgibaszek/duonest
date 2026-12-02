package com.belka.duonest;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class DuoMovementReceiver extends BroadcastReceiver {
    static final String MOVED = "com.belka.duonest.PASSIVE_LOCATION";

    @Override public void onReceive(Context context, Intent intent) {
        if (MOVED.equals(intent.getAction())) DuoLocationWorker.enqueueMovement(context);
        else if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction()) && DuoLocationWorker.movementEnabled(context)) {
            DuoLocationWorker.syncMovement(context);
        }
    }
}
