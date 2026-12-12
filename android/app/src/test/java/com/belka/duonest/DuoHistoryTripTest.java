package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import com.google.android.gms.location.DetectedActivity;
import org.junit.Test;

public class DuoHistoryTripTest {
    private static final long START = 1_800_000_000_000L;

    @Test public void samplingAdaptsToActivityPowerAndStopDuration() {
        assertEquals(5_000, DuoHistoryService.samplingInterval(DetectedActivity.IN_VEHICLE, false, 0));
        assertEquals(18_000, DuoHistoryService.samplingInterval(DetectedActivity.WALKING, false, 0));
        assertEquals(22_000, DuoHistoryService.samplingInterval(DetectedActivity.WALKING, true, 0));
        assertEquals(15_000, DuoHistoryService.samplingInterval(DetectedActivity.IN_VEHICLE, false, 59_999));
        assertEquals(25_000, DuoHistoryService.samplingInterval(DetectedActivity.IN_VEHICLE, false, 60_000));
    }

    private DuoHistoryTrip.Point point(int seconds, int northMeters, double accuracy, String activity) {
        return new DuoHistoryTrip.Point(START + seconds * 1000L, 52 + northMeters / 111_195.0, 21, accuracy, activity, 0.7);
    }

    @Test public void indoorDriftDoesNotStartTrip() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        for (int i = 0; i < 300; i++) {
            assertNull(detector.accept(point(i * 35, i % 2 == 0 ? -30 : 30, 50, "unknown"), -1));
        }
        assertFalse(detector.moving());
    }

    @Test public void coarseMovementRequestsGpsWithoutRecordingCoarseCoordinates() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        detector.accept(point(0, 0, 120, "unknown"), -1);
        detector.accept(point(35, 40, 100, "unknown"), -1);
        assertFalse(detector.needsPreciseFix(START + 35_000));
        detector.accept(point(70, 800, 110, "unknown"), -1);
        assertTrue(detector.needsPreciseFix(START + 70_000));
        assertFalse(detector.needsPreciseFix(START + 160_000));
        assertNull(detector.active());
        for (int seconds = 80; seconds <= 110; seconds += 15) {
            detector.accept(point(seconds, seconds * 12, 12, "unknown"), -1);
        }
        assertTrue(detector.recording());
        assertEquals(START + 80_000, detector.active().points().get(0).time());
    }

    @Test public void shortTrafficStopDoesNotEndTripAndFinalStopEndsAtArrival() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        detector.accept(point(0, 0, 8, "unknown"), 0);
        detector.accept(point(5, 80, 8, "vehicle"), 16);
        detector.accept(point(10, 160, 8, "vehicle"), 16);
        assertTrue(detector.recording());
        for (int t = 20; t <= 100; t += 10) {
            assertNull(detector.accept(point(t, 175, 8, "vehicle"), 0));
        }
        assertNull(detector.accept(point(110, 340, 8, "vehicle"), 16));
        for (int t = 120; t < 360; t += 10) {
            assertNull(detector.accept(point(t, 352, 8, "vehicle"), 0));
        }
        DuoHistoryTrip.Trip ended = detector.accept(point(360, 352, 8, "stationary"), 0);
        assertNotNull(ended);
        assertEquals(START + 120_000, ended.points().get(ended.points().size() - 1).time());
        assertFalse(detector.recording());
    }

    @Test public void unconfirmedDepartureReleasesGpsWhenAccurateFixesStop() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        detector.accept(point(0, 0, 8, "unknown"), -1);
        detector.accept(point(35, 100, 8, "unknown"), -1);
        detector.accept(point(300, 150, 100, "unknown"), -1);
        assertNull(detector.recover(START + 634_999));
        assertTrue(detector.needsPreciseFix(START + 124_999));
        assertFalse(detector.needsPreciseFix(START + 125_000));
        assertTrue(detector.moving());
        assertNull(detector.recover(START + 635_000));
        assertFalse(detector.needsPreciseFix(START + 635_000));
        detector.accept(point(640, 200, 8, "unknown"), -1);
        assertFalse(detector.moving());
    }

    @Test public void delayedFixStillConfirmsDepartureAfterGpsBurst() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        detector.accept(point(0, 0, 8, "unknown"), -1);
        detector.accept(point(35, 100, 8, "unknown"), -1);
        assertFalse(detector.needsPreciseFix(START + 125_000));
        detector.accept(point(150, 280, 8, "walking"), 1.6);
        assertTrue(detector.recording());
        assertTrue(detector.needsPreciseFix(START + 150_000));
        assertEquals(START + 150_000, detector.lastSampleTime());
        detector.accept(point(165, 280, 110, "unknown"), 0);
        assertEquals(START + 150_000, detector.lastSampleTime());
        detector.accept(point(180, 280, 8, "unknown"), 0);
        assertEquals(65_000, detector.stopDuration(START + 245_000));
        detector.accept(point(250, 420, 8, "walking"), 2);
        assertEquals(0, detector.stopDuration(START + 250_000));
    }

    @Test public void newCoarseDisplacementCanRestartAnExpiredGpsBurst() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        detector.accept(point(0, 0, 8, "unknown"), -1);
        detector.accept(point(35, 100, 8, "unknown"), -1);
        assertFalse(detector.needsPreciseFix(START + 125_000));
        detector.accept(point(130, 105, 120, "unknown"), -1);
        assertFalse(detector.needsPreciseFix(START + 130_000));
        detector.accept(point(165, 500, 120, "unknown"), -1);
        assertTrue(detector.needsPreciseFix(START + 165_000));
        assertNull(detector.active());
    }

    @Test public void restoresActiveIdAndIgnoresDuplicateOutOfOrderAndImpossibleFix() {
        DuoHistoryTrip first = new DuoHistoryTrip(null);
        first.accept(point(0, 0, 8, "walking"), 1.5);
        first.accept(point(20, 32, 8, "walking"), 1.5);
        first.accept(point(30, 50, 8, "walking"), 1.5);
        var saved = first.active();
        assertNotNull(saved);
        DuoHistoryTrip restored = new DuoHistoryTrip(saved);
        restored.accept(point(30, 50, 8, "walking"), 1.5);
        restored.accept(point(27, 46, 8, "walking"), 1.5);
        restored.accept(point(35, 18_000, 8, "walking"), 1.5);
        assertEquals(saved.points(), restored.active().points());
        restored.accept(point(40, 65, 8, "walking"), 1.5);
        assertEquals(saved.id(), restored.active().id());
        assertEquals(4, restored.active().points().size());
    }

    @Test public void aLongInterruptionDoesNotConnectSeparateJourneys() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        detector.accept(point(0, 0, 8, "vehicle"), 0);
        detector.accept(point(5, 80, 8, "vehicle"), 16);
        detector.accept(point(10, 160, 8, "vehicle"), 16);
        var ended = detector.accept(point(700, 5000, 8, "unknown"), 0);
        assertNotNull(ended);
        assertEquals(3, ended.points().size());
        assertFalse(detector.recording());
    }

    @Test public void anInterruptedLongTripCompletesWithoutAnotherUsableFix() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        for (int seconds = 0; seconds <= 4_400; seconds += 10) {
            assertNull(detector.accept(point(seconds, seconds * 20, 10, "vehicle"), 20));
        }
        var saved = detector.active();
        assertNotNull(saved);
        detector = new DuoHistoryTrip(saved);
        assertNull(detector.accept(point(4_420, 88_000, 90, "stationary"), 0));
        assertNull(detector.recover(START + 4_999_999));
        assertTrue(detector.recording());
        assertEquals(saved, detector.recover(START + 5_000_000));
        assertNull(detector.recover(START + 5_010_000));
        assertFalse(detector.recording());
    }

    @Test public void sparseAccurateFixesStillStartAndCompleteALongVehicleTrip() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        for (int seconds = 0; seconds <= 4_400; seconds += 22) {
            double accuracy = seconds % 88 == 0 ? 70 : 80;
            assertNull(detector.accept(point(seconds, seconds * 23, accuracy, "vehicle"), 23));
        }
        assertTrue(detector.recording());
        DuoHistoryTrip.Trip ended = null;
        for (int seconds = 4_422; ended == null && seconds <= 4_700; seconds += 22) {
            ended = detector.accept(point(seconds, 4_400 * 23, 12, "stationary"), 0);
        }
        assertNotNull(ended);
        assertEquals(START, ended.points().get(0).time());
        assertEquals(START + 4_422_000, ended.points().get(ended.points().size() - 1).time());
    }

    @Test public void startsAndEndsTripWithOneAccurateFixEveryThreeMinutes() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        for (int seconds = 0; seconds <= 3_600; seconds += 180) {
            assertNull(detector.accept(point(seconds, seconds * 20, 12, "unknown"), -1));
        }
        assertTrue(detector.recording());
        assertNull(detector.accept(point(3_780, 72_000, 12, "unknown"), -1));
        assertNull(detector.accept(point(3_960, 72_000, 12, "unknown"), -1));
        var ended = detector.accept(point(4_140, 72_000, 12, "unknown"), -1);
        assertNotNull(ended);
        assertEquals(START, ended.points().get(0).time());
        assertFalse(detector.recording());
    }

    @Test public void distantStationaryFixesAndSessionGapsDoNotStartTrips() {
        DuoHistoryTrip detector = new DuoHistoryTrip(null);
        for (int seconds = 0; seconds < 1_800; seconds += 180) {
            detector.accept(point(seconds, seconds % 360 == 0 ? 0 : 80, 35, "unknown"), -1);
        }
        assertFalse(detector.recording());
        for (int seconds = 2_400; seconds <= 4_800; seconds += 600) {
            detector.accept(point(seconds, seconds * 20, 12, "vehicle"), 20);
        }
        assertFalse(detector.moving());
    }
}
