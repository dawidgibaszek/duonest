package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.location.Address;
import android.location.Location;
import android.os.SystemClock;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.ArrayList;
import java.util.Locale;
import org.json.JSONException;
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

    @Test public void addressMatchesExcludeInvalidCoordinatesAndStopAfterFiveResults() throws JSONException {
        var addresses = new ArrayList<Address>();
        var missingCoordinates = new Address(Locale.forLanguageTag("pl-PL"));
        missingCoordinates.setAddressLine(0, "Plac testowy");
        addresses.add(missingCoordinates);

        var outOfRange = new Address(Locale.forLanguageTag("pl-PL"));
        outOfRange.setAddressLine(0, "Droga testowa");
        outOfRange.setLatitude(91);
        outOfRange.setLongitude(19);
        addresses.add(outOfRange);

        for (int number = 1; number <= 6; number++) {
            var address = new Address(Locale.forLanguageTag("pl-PL"));
            address.setAddressLine(0, " Ulica testowa " + number + " ");
            address.setAddressLine(1, "Łódź");
            address.setLatitude(51.75);
            address.setLongitude(19.45);
            addresses.add(address);
        }

        var matches = DuoLocationPlugin.addressMatches(addresses);
        assertEquals(5, matches.length());
        var first = matches.getJSONObject(0);
        assertEquals("Ulica testowa 1, Łódź", first.getString("label"));
        assertEquals(51.75, first.getDouble("latitude"), 0);
        assertEquals(19.45, first.getDouble("longitude"), 0);
        assertEquals(0, DuoLocationPlugin.addressMatches(null).length());
    }
}
