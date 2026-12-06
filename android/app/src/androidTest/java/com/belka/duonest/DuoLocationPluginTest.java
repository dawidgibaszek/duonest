package com.belka.duonest;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.location.Location;
import android.os.SystemClock;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DuoLocationPluginTest {
    @Test public void foregroundFixRequiresFreshTimeAndPreservesApproximateAccuracy() {
        long start = SystemClock.elapsedRealtimeNanos() - 1_000;
        long now = System.currentTimeMillis();
        var fix = new Location("synthetic");
        fix.setElapsedRealtimeNanos(start);
        fix.setTime(now);
        fix.setAccuracy(10_000);
        assertTrue(DuoLocationPlugin.usableSharingFix(fix, start, now));
        fix.setAccuracy(10_001);
        assertFalse(DuoLocationPlugin.usableSharingFix(fix, start, now));
        fix.setAccuracy(5000);
        fix.setTime(now - 20_001);
        assertFalse(DuoLocationPlugin.usableSharingFix(fix, start, now));
        fix.setTime(now);
        fix.setElapsedRealtimeNanos(start - 1);
        assertFalse(DuoLocationPlugin.usableSharingFix(fix, start, now));
    }
}
