package com.belka.duonest.widget;

import androidx.annotation.Nullable;
import com.belka.duonest.R;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

final class PartnerLocation {
    private static final long MAX_CACHE_MS = 60 * 60_000L;
    private static final long CLOCK_TOLERANCE_MS = 60_000L;
    private static final long DISTANCE_FRESHNESS_MS = 15 * 60_000L;

    record Request(String id, String status, long expiresAt) {
        @Nullable
        static Request fromJson(@Nullable JSONObject json) {
            if (json == null) return null;
            String id = json.optString("requestId");
            String status = json.optString("status");
            long expiresAt = json.optLong("expiresAt");
            if (id.isEmpty() || expiresAt <= 0) return null;
            return switch (status) {
                case "pending", "timeout", "permission-denied", "services-disabled", "unavailable" ->
                    new Request(id, status, expiresAt);
                default -> null;
            };
        }

        int label(long now) {
            return switch (status) {
                case "pending" -> expiresAt > now ? R.string.widget_location_pending : R.string.widget_location_no_answer;
                case "timeout" -> R.string.widget_location_no_answer;
                default -> R.string.widget_location_no_fix;
            };
        }
    }

    final double latitude;
    final double longitude;
    final long capturedAt;
    final long expiresAt;
    final String address;
    final double distanceMeters;
    final long distanceExpiresAt;

    private PartnerLocation(double latitude, double longitude, long capturedAt, long expiresAt, String address,
            double distanceMeters, long distanceExpiresAt) {
        this.latitude = latitude;
        this.longitude = longitude;
        this.capturedAt = capturedAt;
        this.expiresAt = expiresAt;
        this.address = address;
        this.distanceMeters = distanceMeters;
        this.distanceExpiresAt = distanceExpiresAt;
    }

    boolean sameMapArea(@Nullable PartnerLocation other) {
        return other != null && Math.round(latitude * 10_000) == Math.round(other.latitude * 10_000)
            && Math.round(longitude * 10_000) == Math.round(other.longitude * 10_000);
    }

    @Nullable
    static PartnerLocation fromJson(@Nullable JSONObject json) {
        return fromJson(json, Double.NaN, 0);
    }

    @Nullable
    static PartnerLocation fromJson(@Nullable JSONObject json, double distanceMeters, long distanceExpiresAt) {
        if (json == null) return null;
        double latitude = json.optDouble("latitude");
        double longitude = json.optDouble("longitude");
        long capturedAt = json.optLong("captured_at");
        long now = System.currentTimeMillis();
        if (!Double.isFinite(latitude) || !Double.isFinite(longitude) || Math.abs(latitude) > 90 ||
            Math.abs(longitude) > 180 || capturedAt <= 0 || capturedAt > now + CLOCK_TOLERANCE_MS) return null;
        long expiresAt = json.optLong("expires_at");
        if (expiresAt <= now || expiresAt <= capturedAt ||
            expiresAt > now + MAX_CACHE_MS + CLOCK_TOLERANCE_MS) return null;
        JSONObject address = json.optJSONObject("address");
        List<String> parts = new ArrayList<>(3);
        if (address != null) {
            String street = (address.optString("street") + " " + address.optString("number")).trim();
            String city = address.optString("city").trim();
            String country = address.optString("country").trim();
            if (!street.isEmpty()) parts.add(street);
            if (!city.isEmpty()) parts.add(city);
            if (!country.isEmpty()) parts.add(country);
        }
        long distanceUntil = 0;
        if (Double.isFinite(distanceMeters) && distanceMeters >= 0) {
            distanceUntil = Math.min(expiresAt, capturedAt + DISTANCE_FRESHNESS_MS);
            if (distanceExpiresAt > 0) distanceUntil = Math.min(distanceUntil, distanceExpiresAt);
        }
        return new PartnerLocation(latitude, longitude, capturedAt, expiresAt, String.join(", ", parts), distanceMeters, distanceUntil);
    }
}
