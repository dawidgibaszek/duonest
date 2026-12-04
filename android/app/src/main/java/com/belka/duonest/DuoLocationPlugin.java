package com.belka.duonest;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.RectF;
import android.net.Uri;
import android.provider.Settings;
import android.webkit.WebView;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

@CapacitorPlugin(name = "DuoLocation", permissions = {
    @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}),
    @Permission(alias = "approximate", strings = {Manifest.permission.ACCESS_COARSE_LOCATION})
})
public final class DuoLocationPlugin extends Plugin {
    private PluginCall pendingPermission;

    @PluginMethod public synchronized void start(PluginCall call) {
        String grant = call.getString("grantId");
        Long sessionExpiresAt = call.getLong("sessionExpiresAt");
        if (grant == null || grant.isEmpty() || sessionExpiresAt == null || sessionExpiresAt <= System.currentTimeMillis()) {
            call.reject("Brak aktywnej sesji udostępniania.");
            return;
        }
        cancelPendingPermission();
        pendingPermission = call;
        withPermission(call);
    }

    @PluginMethod public synchronized void status(PluginCall call) {
        PermissionState state = getPermissionState("approximate");
        String permission = state == PermissionState.GRANTED
            ? (DuoLocationWorker.canLocateInBackground(getContext()) ? "always" : "whenInUse")
            : (state == PermissionState.DENIED ? "denied" : "prompt");
        String grant = DuoLocationWorker.grant(getContext());
        JSObject result = new JSObject()
            .put("movement", false)
            .put("grantId", grant)
            .put("active", state == PermissionState.GRANTED && grant != null)
            .put("permission", permission);
        DuoLocationWorker.DeviceAccess device = DuoLocationWorker.deviceAccess(getContext(), grant);
        if (device != null) result.put("deviceSecret", device.secret());
        call.resolve(result);
    }

    @PluginMethod public void openSettings(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            try {
                Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.fromParts("package", getContext().getPackageName(), null))
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getActivity().startActivity(intent);
                call.resolve();
            } catch (RuntimeException error) {
                call.reject("Nie udało się otworzyć ustawień aplikacji.");
            }
        });
    }

    @PluginMethod public void setMapTouchExclusions(PluginCall call) {
        JSArray rawZones = call.getArray("zones");
        List<RectF> zones = new ArrayList<>();
        if (rawZones != null) {
            for (int i = 0; i < rawZones.length(); i++) {
                JSONObject item = rawZones.optJSONObject(i);
                if (item == null) continue;
                float left = (float) item.optDouble("left", -1);
                float top = (float) item.optDouble("top", -1);
                float right = (float) item.optDouble("right", -1);
                float bottom = (float) item.optDouble("bottom", -1);
                if (Float.isFinite(left) && Float.isFinite(top) && Float.isFinite(right) && Float.isFinite(bottom)
                    && right > left && bottom > top) {
                    zones.add(new RectF(left, top, right, bottom));
                }
            }
        }
        getActivity().runOnUiThread(() -> {
            WebView webView = getBridge() != null ? getBridge().getWebView() : null;
            if (webView instanceof DuoCapacitorWebView) {
                ((DuoCapacitorWebView) webView).setOverlayZones(zones);
            }
            call.resolve();
        });
    }

    @PluginMethod public synchronized void stop(PluginCall call) {
        cancelPendingPermission();
        if (!DuoLocationWorker.setGrant(getContext(), null, 0, null, null)) {
            call.reject("Nie udało się zapisać ustawień udostępniania.");
            return;
        }
        call.resolve();
    }

    @PluginMethod public void navigate(PluginCall call) {
        Double latitude = call.getDouble("latitude");
        Double longitude = call.getDouble("longitude");
        if (latitude == null || longitude == null || !Double.isFinite(latitude) || !Double.isFinite(longitude)
            || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
            call.reject("Brak celu nawigacji.");
            return;
        }
        String destination = latitude + "," + longitude;
        getActivity().runOnUiThread(() -> {
            try {
                try {
                    getActivity().startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("google.navigation:q=" + destination)));
                } catch (ActivityNotFoundException error) {
                    Uri route = Uri.parse("https://www.google.com/maps/dir/").buildUpon()
                        .appendQueryParameter("api", "1")
                        .appendQueryParameter("destination", destination)
                        .build();
                    getActivity().startActivity(new Intent(Intent.ACTION_VIEW, route));
                }
                call.resolve();
            } catch (ActivityNotFoundException error) {
                call.reject("Nie udało się otworzyć aplikacji z mapami.");
            }
        });
    }

    private void withPermission(PluginCall call) {
        if (getPermissionState("approximate") == PermissionState.GRANTED) locationPermission(call);
        else if (Boolean.TRUE.equals(call.getBoolean("requestBackground"))) requestPermissionForAlias("location", call, "locationPermission");
        else {
            pendingPermission = null;
            call.reject(getContext().getString(R.string.duo_location_permission_required));
        }
    }

    private void cancelPendingPermission() {
        if (pendingPermission == null) return;
        pendingPermission.reject("Anulowano włączanie udostępniania.");
        pendingPermission = null;
    }

    @PermissionCallback
    private synchronized void locationPermission(PluginCall call) {
        if (pendingPermission != call) return;
        pendingPermission = null;
        if (getPermissionState("approximate") != PermissionState.GRANTED) {
            call.reject(getContext().getString(R.string.duo_location_permission_required));
            return;
        }
        String grant = call.getString("grantId");
        Long sessionExpiresAt = call.getLong("sessionExpiresAt");
        if (sessionExpiresAt == null || !DuoLocationWorker.setGrant(getContext(), grant, sessionExpiresAt,
                call.getString("userId"), call.getString("deviceSecret"))) {
            call.reject("Nie udało się zapisać ustawień udostępniania.");
            return;
        }
        String credential = call.getString("initialCredential");
        Long expires = call.getLong("initialExpiresAt");
        if (credential != null && expires != null) DuoLocationWorker.enqueueInitial(getContext(), grant, credential, expires);
        call.resolve();
    }
}
