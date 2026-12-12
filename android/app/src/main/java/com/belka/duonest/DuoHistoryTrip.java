package com.belka.duonest;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

final class DuoHistoryTrip {
    static final int MAX_POINTS = 1000;
    private static final long MIN_SAMPLE_MS = 5_000;
    private static final long STOP_MS = 240_000;
    private static final long GAP_MS = 120_000;
    private static final long SESSION_GAP_MS = 10 * 60_000;
    private static final long ANCHOR_MAX_AGE_MS = 120_000;
    static final long MOTION_BURST_MS = 90_000;

    record Point(long time, double latitude, double longitude, double accuracy, String activity, double confidence) {
        double distanceTo(Point other) {
            double lat1 = Math.toRadians(latitude);
            double lat2 = Math.toRadians(other.latitude);
            double dLat = lat2 - lat1;
            double dLng = Math.toRadians(other.longitude - longitude);
            double sinLat = Math.sin(dLat / 2);
            double sinLng = Math.sin(dLng / 2);
            double a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
            return 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
        }

        Point stationary() {
            return new Point(time, latitude, longitude, accuracy, "stationary", 0.75);
        }
    }

    record Trip(String id, List<Point> points) {}
    private Point anchor;
    private Point candidate;
    private Point stopAnchor;
    private Point coarseAnchor;
    private long preciseUntil;
    private String id;
    private final List<Point> samples = new ArrayList<>();

    DuoHistoryTrip(Trip saved) {
        if (saved != null && !saved.points().isEmpty()) {
            id = saved.id();
            samples.addAll(saved.points());
        }
    }

    boolean moving() {
        return id != null || candidate != null;
    }

    boolean needsPreciseFix(long now) {
        // Keep the candidate for sparse routes, without running GPS for the entire ten-minute gap.
        return recording() || now < preciseUntil || (candidate != null && now - candidate.time() < MOTION_BURST_MS);
    }

    long stopDuration(long now) {
        return stopAnchor == null ? 0 : Math.max(0, now - stopAnchor.time());
    }

    long lastSampleTime() {
        return samples.isEmpty() ? 0 : samples.get(samples.size() - 1).time();
    }

    boolean recording() {
        return id != null;
    }

    Trip active() {
        return id == null ? null : new Trip(id, new ArrayList<>(samples));
    }

    Trip accept(Point point, double speed) {
        if (point.accuracy() <= 0) return null;
        if (point.accuracy() > 70) {
            if (!needsPreciseFix(point.time())) considerCoarseMotion(point);
            return null;
        }
        coarseAnchor = null;
        if (id == null) {
            considerStart(point, speed);
            return null;
        }
        Point previous = samples.get(samples.size() - 1);
        long elapsed = point.time() - previous.time();
        if (elapsed < MIN_SAMPLE_MS) return null;
        Trip interrupted = recover(point.time());
        if (interrupted != null) {
            anchor = point;
            return interrupted;
        }
        double distance = point.distanceTo(previous);
        if (elapsed < GAP_MS && distance > 75 * elapsed / 1000 + previous.accuracy() + point.accuracy()) return null;
        boolean plausibleRoadStop = speed < 1.5 && distance < Math.max(22, (point.accuracy() + previous.accuracy()) / 2);
        if (plausibleRoadStop) {
            if (stopAnchor == null || stopAnchor.distanceTo(point) > Math.max(40, stopAnchor.accuracy() + point.accuracy())) {
                stopAnchor = point;
            }
            if (point.time() - stopAnchor.time() >= STOP_MS) {
                // Keep actual arrival measurements, dropping the confirmation window after arrival.
                while (samples.size() > 3 && samples.get(samples.size() - 1).time() > stopAnchor.time()) {
                    samples.remove(samples.size() - 1);
                }
                Trip completed = finish();
                anchor = point;
                return completed;
            }
            point = point.stationary();
        } else {
            stopAnchor = null;
        }
        samples.add(point);
        if (samples.size() < MAX_POINTS) return null;
        Trip completed = finish();
        id = UUID.randomUUID().toString();
        samples.add(point);
        return completed;
    }

    Trip recover(long now) {
        if (candidate != null && now - candidate.time() >= SESSION_GAP_MS) {
            candidate = null;
            anchor = null;
        }
        if (id == null || now - samples.get(samples.size() - 1).time() < SESSION_GAP_MS) return null;
        return finish();
    }

    private void considerCoarseMotion(Point point) {
        // Balanced-power fixes can be too imprecise to store. Use displacement only to request GPS.
        Point previous = coarseAnchor != null ? coarseAnchor : candidate != null ? candidate : anchor;
        if (previous == null || point.time() - previous.time() >= SESSION_GAP_MS) {
            coarseAnchor = point;
            return;
        }
        long elapsed = point.time() - previous.time();
        if (elapsed < MIN_SAMPLE_MS) return;
        double margin = previous.accuracy() + point.accuracy();
        double displacement = previous.distanceTo(point);
        if (displacement > Math.max(100, margin * 1.5) && displacement <= 75 * elapsed / 1000 + margin) {
            preciseUntil = point.time() + MOTION_BURST_MS;
            coarseAnchor = point;
        }
    }

    private void considerStart(Point point, double speed) {
        Point latestStartFix = candidate != null ? candidate : anchor;
        if (latestStartFix == null || point.time() - latestStartFix.time() >= SESSION_GAP_MS) {
            anchor = point;
            candidate = null;
            return;
        }
        long sinceLatest = point.time() - latestStartFix.time();
        if (sinceLatest < MIN_SAMPLE_MS) return;
        double threshold = Math.max(25, (anchor.accuracy() + point.accuracy()) * 1.25);
        // A sparse start must show displacement well outside the uncertainty of both fixes.
        if (sinceLatest > ANCHOR_MAX_AGE_MS) threshold = Math.max(250, 4 * (anchor.accuracy() + point.accuracy()));
        double moved = anchor.distanceTo(point);
        if (moved < threshold) {
            candidate = null;
            if (point.time() - anchor.time() > ANCHOR_MAX_AGE_MS) anchor = point;
            return;
        }
        if (moved > 75 * (point.time() - anchor.time()) / 1000 + anchor.accuracy() + point.accuracy()) return;
        if (candidate == null) {
            if (speed >= 1.0 || moved >= Math.max(42, threshold * 1.3)) candidate = point;
            return;
        }
        long sinceCandidate = point.time() - candidate.time();
        double step = candidate.distanceTo(point);
        if (step < Math.max(10, (candidate.accuracy() + point.accuracy()) / 2) ||
            step > 75 * sinceCandidate / 1000 + candidate.accuracy() + point.accuracy() ||
            moved + 10 < anchor.distanceTo(candidate)) return;
        id = UUID.randomUUID().toString();
        samples.add(anchor);
        samples.add(candidate);
        samples.add(point);
        candidate = null;
    }

    private Trip finish() {
        Trip result = active();
        id = null;
        samples.clear();
        stopAnchor = null;
        candidate = null;
        return result;
    }
}
