package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class DuoHistoryTripTest {
    private static final long START = 1_800_000_000_000L;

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
}
