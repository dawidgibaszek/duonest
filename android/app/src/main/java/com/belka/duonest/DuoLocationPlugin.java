package com.belka.duonest;

import android.Manifest;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.RectF;
import android.location.Location;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.ResultReceiver;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.WebView;
import androidx.core.content.ContextCompat;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.location.CurrentLocationRequest;
import com.google.android.gms.location.Granularity;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

@CapacitorPlugin(name = "DuoLocation", permissions = {
    @Permission(alias = "location", strings = {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}),
    @Permission(alias = "approximate", strings = {Manifest.permission.ACCESS_COARSE_LOCATION}),
    @Permission(alias = "historyNotifications", strings = {Manifest.permission.POST_NOTIFICATIONS}),
    @Permission(alias = "historyMotion", strings = {Manifest.permission.ACTIVITY_RECOGNITION})
})
public final class DuoLocationPlugin extends Plugin {
    private static final int RECOVERY_BASE64 = Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING;

    @PluginMethod public void newRecoveryRequest(PluginCall call) {
        try {
            String secret = Base64.encodeToString(DuoHistoryCipher.random(32), RECOVERY_BASE64);
            byte[] proof = MessageDigest.getInstance("SHA-256").digest(secret.getBytes(StandardCharsets.US_ASCII));
            call.resolve(new JSObject().put("secret", secret).put("proof", Base64.encodeToString(proof, RECOVERY_BASE64)));
        } catch (GeneralSecurityException error) {
            call.reject("Nie udało się przygotować prośby.", "RECOVERY_REQUEST_FAILED");
        }
    }

    @PluginMethod public void hasHistoryKey(PluginCall call) {
        boolean available;
        try {
            available = DuoHistoryStore.ownerKey(getContext(), call.getString("uid"), false) != null;
        } catch (IOException error) {
            available = false;
        }
        call.resolve(new JSObject().put("available", available));
    }

    private String recoveryContext(PluginCall call, String keyId) {
        return "duonest.location.recovery.v1|" + call.getString("uid") + "|" + call.getString("pid") +
            "|" + call.getString("id") + "|" + keyId;
    }

    @PluginMethod public void prepareHistoryRecovery(PluginCall call) {
        try {
            String uid = call.getString("uid");
            var key = DuoHistoryStore.ownerKey(getContext(), uid, true);
            byte[] code = DuoHistoryCipher.random(32);
            var sealed = DuoHistoryCipher.seal(key.value().getBytes(StandardCharsets.UTF_8), code, recoveryContext(call, key.id()));
            String inner = new JSONObject().put("keyId", key.id())
                .put("nonce", Base64.encodeToString(sealed.nonce(), RECOVERY_BASE64))
                .put("ciphertext", Base64.encodeToString(sealed.ciphertext(), RECOVERY_BASE64)).toString();
            var outer = DuoLocationSharing.seal(getContext(), sharingScope(call), "recovery", call.getString("id"), call.getString("keyId"), inner);
            call.resolve(new JSObject().put("code", Base64.encodeToString(code, RECOVERY_BASE64)).put("envelope",
                new JSObject().put("keyId", outer.keyId()).put("nonce", outer.nonce()).put("ciphertext", outer.ciphertext())));
        } catch (IOException | GeneralSecurityException | JSONException | IllegalArgumentException error) {
            call.reject("Nie udało się przygotować kodu odzyskiwania.", "RECOVERY_SETUP_FAILED");
        }
    }

    @PluginMethod public void restoreHistoryRecovery(PluginCall call) {
        try {
            var inner = call.getObject("envelope");
            String code = call.getString("code", "");
            if (inner == null || !code.matches("[A-Za-z0-9_-]{43}")) throw new GeneralSecurityException();
            String keyId = inner.getString("keyId");
            var sealed = new DuoHistoryCipher.Envelope(Base64.decode(inner.getString("nonce"), RECOVERY_BASE64),
                Base64.decode(inner.getString("ciphertext"), RECOVERY_BASE64));
            byte[] plain = DuoHistoryCipher.open(sealed, Base64.decode(code, RECOVERY_BASE64), recoveryContext(call, keyId));
            var key = DuoHistoryStore.OwnerKey.from(new String(plain, StandardCharsets.UTF_8), keyId);
            if (key == null) throw new GeneralSecurityException();
            DuoHistoryStore.restoreOwnerKey(getContext(), call.getString("uid"), key);
            call.resolve();
        } catch (IOException | GeneralSecurityException | JSONException | IllegalArgumentException error) {
            call.reject("Nie udało się odzyskać klucza historii.", "RECOVERY_RESTORE_FAILED");
        }
    }
    private static final long SHARING_FIX_TIMEOUT = 20_000;
    private PluginCall pendingPermission;
    private PluginCall pendingHistory;
    private boolean resumingHistory;
    private final Handler sharingMain = new Handler(Looper.getMainLooper());
    private final Runnable sharingTimeout = () -> failSharingFix("Nie udało się uzyskać świeżej pozycji.", "SHARING_FIX_TIMEOUT");
    private PluginCall pendingSharingFix;
    private boolean sharingPermissionSettled;
    private CancellationTokenSource sharingLookup;

    private DuoLocationSharing.Scope sharingScope(PluginCall call) {
        return new DuoLocationSharing.Scope(call.getString("uid"), call.getString("pid"),
            call.getString("senderUid"), call.getString("recipientUid"));
    }

    @PluginMethod public void createSharingKey(PluginCall call) {
        try {
            var transfer = DuoLocationSharing.create(getContext(), sharingScope(call));
            call.resolve(new JSObject().put("keyId", transfer.keyId()).put("transferCode", transfer.transferCode()));
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            call.reject("Nie udało się utworzyć klucza udostępniania.", "SHARING_KEY_UNAVAILABLE");
        }
    }

    @PluginMethod public void importSharingKey(PluginCall call) {
        try {
            DuoLocationSharing.importKey(getContext(), sharingScope(call),
                call.getString("keyId"), call.getString("transferCode"));
            call.resolve();
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            call.reject("Nie udało się zapisać klucza udostępniania.", "SHARING_KEY_INVALID");
        }
    }

    @PluginMethod public void sealSharing(PluginCall call) {
        try {
            var envelope = DuoLocationSharing.seal(getContext(), sharingScope(call),
                call.getString("kind"), call.getString("id"), call.getString("keyId"), call.getString("payload"));
            call.resolve(new JSObject().put("keyId", envelope.keyId()).put("nonce", envelope.nonce()).put("ciphertext", envelope.ciphertext()));
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            call.reject("Nie udało się zaszyfrować lokalizacji.", "SHARING_SEAL_FAILED");
        }
    }

    @PluginMethod public void openSharing(PluginCall call) {
        try {
            String payload = DuoLocationSharing.open(getContext(), sharingScope(call),
                call.getString("kind"), call.getString("id"), call.getObject("envelope"));
            call.resolve(new JSObject().put("payload", payload));
        } catch (IOException | GeneralSecurityException | IllegalArgumentException | JSONException error) {
            call.reject("Nie udało się odszyfrować lokalizacji na tym urządzeniu.", "SHARING_OPEN_FAILED");
        }
    }

    @PluginMethod public void removeSharingKeys(PluginCall call) {
        try {
            DuoLocationSharing.remove(getContext(), call.getString("uid"), call.getString("pid"));
            call.resolve();
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            call.reject("Nie udało się usunąć kluczy udostępniania.", "SHARING_KEY_UNAVAILABLE");
        }
    }

    @PluginMethod public void removeSharingKey(PluginCall call) {
        try {
            DuoLocationSharing.removeKey(getContext(), sharingScope(call), call.getString("keyId"));
            call.resolve();
        } catch (IOException | GeneralSecurityException | IllegalArgumentException error) {
            call.reject("Nie udało się usunąć klucza udostępniania.", "SHARING_KEY_UNAVAILABLE");
        }
    }

    @PluginMethod public void captureSharingFix(PluginCall call) {
        sharingMain.post(() -> {
            if (!sharingForeground()) {
                call.reject("Otwórz DuoNest, aby pobrać pozycję.", "SHARING_FOREGROUND_REQUIRED");
                return;
            }
            if (pendingSharingFix != null) {
                call.reject("Trwa pobieranie pozycji.", "SHARING_FIX_PENDING");
                return;
            }
            pendingSharingFix = call;
            if (getPermissionState("approximate") == PermissionState.GRANTED) {
                sharingFixPermission(call);
            } else {
                requestPermissionForAlias("location", call, "sharingFixPermission");
            }
        });
    }

    @PermissionCallback private void sharingFixPermission(PluginCall call) {
        sharingMain.post(() -> {
            if (pendingSharingFix != call) return;
            if (getPermissionState("approximate") != PermissionState.GRANTED) {
                failSharingFix("DuoNest potrzebuje dostępu do lokalizacji.", "SHARING_PERMISSION_REQUIRED");
                return;
            }
            sharingPermissionSettled = true;
            sharingMain.postDelayed(sharingTimeout, SHARING_FIX_TIMEOUT);
            beginSharingFix();
        });
    }

    private boolean sharingForeground() {
        return getActivity() != null && getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED);
    }

    @SuppressWarnings("MissingPermission")
    private void beginSharingFix() {
        if (pendingSharingFix == null || !sharingPermissionSettled || sharingLookup != null || !sharingForeground()) return;
        if (!DuoHistoryService.locationEnabled(getContext())) {
            failSharingFix("Włącz lokalizację w ustawieniach telefonu.", "SHARING_LOCATION_DISABLED");
            return;
        }
        long start = SystemClock.elapsedRealtimeNanos();
        var source = new CancellationTokenSource();
        sharingLookup = source;
        var request = new CurrentLocationRequest.Builder()
            .setPriority(DuoHistoryService.hasPrecisePermission(getContext()) ? Priority.PRIORITY_HIGH_ACCURACY
                : Priority.PRIORITY_BALANCED_POWER_ACCURACY)
            .setGranularity(Granularity.GRANULARITY_PERMISSION_LEVEL)
            .setDurationMillis(SHARING_FIX_TIMEOUT)
            .setMaxUpdateAgeMillis(0)
            .build();
        try {
            LocationServices.getFusedLocationProviderClient(getContext()).getCurrentLocation(request, source.getToken())
                .addOnCompleteListener(result -> {
                    if (sharingLookup != source) return;
                    Location fix = result.isSuccessful() ? result.getResult() : null;
                    if (!sharingForeground() || !usableSharingFix(fix, start, System.currentTimeMillis())) {
                        failSharingFix("Nie udało się uzyskać świeżej pozycji.", "SHARING_FIX_UNAVAILABLE");
                        return;
                    }
                    PluginCall call = clearSharingFix();
                    call.resolve(new JSObject().put("latitude", fix.getLatitude()).put("longitude", fix.getLongitude())
                        .put("accuracy", fix.getAccuracy()).put("capturedAt", fix.getTime()));
                });
        } catch (RuntimeException error) {
            failSharingFix("Nie udało się uzyskać świeżej pozycji.", "SHARING_FIX_UNAVAILABLE");
        }
    }

    static boolean usableSharingFix(Location fix, long startedAt, long now) {
        return DuoLocationWorker.usable(fix, startedAt) && fix.getAccuracy() <= 10_000 &&
            fix.getTime() > 0 && Math.abs(now - fix.getTime()) <= SHARING_FIX_TIMEOUT;
    }

    private PluginCall clearSharingFix() {
        PluginCall call = pendingSharingFix;
        pendingSharingFix = null;
        sharingPermissionSettled = false;
        sharingMain.removeCallbacks(sharingTimeout);
        CancellationTokenSource source = sharingLookup;
        sharingLookup = null;
        if (source != null) source.cancel();
        return call;
    }

    private void failSharingFix(String message, String code) {
        PluginCall call = clearSharingFix();
        if (call != null) call.reject(message, code);
    }

    @Override protected void handleOnResume() {
        sharingMain.post(this::beginSharingFix);
    }

    @Override protected void handleOnPause() {
        if (sharingLookup != null) failSharingFix("Otwórz DuoNest, aby pobrać pozycję.", "SHARING_FOREGROUND_REQUIRED");
    }

    @Override protected void handleOnDestroy() {
        failSharingFix("Pobieranie pozycji zostało zatrzymane.", "SHARING_FIX_CANCELLED");
    }

    @PluginMethod public void historyKey(PluginCall call) {
        try {
            var key = DuoHistoryStore.ownerKey(getContext(), call.getString("uid"), Boolean.TRUE.equals(call.getBoolean("create")));
            call.resolve(new JSObject().put("ownerKeyId", key.id()));
        } catch (IOException error) {
            call.reject("Nie udało się otworzyć klucza historii.", "HISTORY_KEY_UNAVAILABLE");
        }
    }

    @PluginMethod public void readSavedLocationPlaces(PluginCall call) {
        try {
            String payload = DuoHistoryStore.readSavedPlaces(getContext(), call.getString("uid"));
            call.resolve(new JSObject().put("payload", payload));
        } catch (IOException error) {
            call.reject("Nie udało się odczytać zapisanych miejsc.", "SAVED_LOCATION_PLACES_UNAVAILABLE");
        }
    }

    @PluginMethod public void writeSavedLocationPlaces(PluginCall call) {
        try {
            DuoHistoryStore.writeSavedPlaces(getContext(), call.getString("uid"), call.getString("payload"));
            call.resolve();
        } catch (IOException error) {
            call.reject("Nie udało się zapisać miejsc.", "SAVED_LOCATION_PLACES_UNAVAILABLE");
        }
    }

    @PluginMethod public void openHistoryTrip(PluginCall call) {
        try {
            String payload = DuoHistoryStore.openTrip(getContext(), call.getString("uid"),
                call.getString("tripId"), call.getObject("owner"));
            call.resolve(new JSObject().put("payload", payload));
        } catch (IOException error) {
            call.reject("Nie udało się odszyfrować podróży na tym urządzeniu.", "HISTORY_KEY_UNAVAILABLE");
        }
    }

    @PluginMethod public void startHistory(PluginCall call) {
        requestHistoryStart(call, false);
    }

    @PluginMethod public void resumeHistory(PluginCall call) {
        requestHistoryStart(call, true);
    }

    private void requestHistoryStart(PluginCall call, boolean resume) {
        getActivity().runOnUiThread(() -> {
            if (!getActivity().getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.RESUMED)) {
                call.reject("Otwórz DuoNest, aby uruchomić rejestrowanie.", "HISTORY_FOREGROUND_REQUIRED");
                return;
            }
            if (pendingHistory != null) {
                call.reject("Trwa włączanie rejestrowania.", "HISTORY_START_PENDING");
                return;
            }
            DuoHistoryStore.Grant requested = historyGrant(call, resume);
            if (requested == null) {
                call.reject("Brak aktywnej zgody na rejestrowanie.", "HISTORY_INVALID_GRANT");
                return;
            }
            if (resume && DuoHistoryService.active(requested)) {
                call.resolve();
                return;
            }
            pendingHistory = call;
            resumingHistory = resume;
            if (!DuoHistoryService.hasPrecisePermission(getContext())) {
                requestPermissionForAlias("location", call, "historyLocationPermission");
            } else {
                historyLocationPermission(call);
            }
        });
    }

    @PluginMethod public void historyStatus(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            var grant = DuoHistoryStore.grant(getContext());
            var reply = new JSObject().put("active", DuoHistoryService.active(grant));
            if (grant != null) {
                reply.put("uid", grant.uid()).put("expiresAt", grant.expiresAt());
                if (!DuoHistoryService.locationEnabled(getContext())) reply.put("suspended", true);
            }
            call.resolve(reply);
        });
    }

    @PluginMethod public void stopHistory(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            Long expectedExpiry = call.getLong("expectedExpiresAt");
            DuoHistoryStore.Grant scoped = null;
            if (expectedExpiry != null) {
                scoped = DuoHistoryStore.grant(getContext());
                if (scoped == null || scoped.expiresAt() != expectedExpiry) {
                    call.resolve();
                    return;
                }
            }
            if (expectedExpiry == null || pendingHistory != null &&
                expectedExpiry.equals(pendingHistory.getLong("expiresAt"))) {
                failHistory("Zatrzymano rejestrowanie.", "HISTORY_STOPPED");
            }
            DuoHistoryService.stop(getContext(), scoped, true);
            call.resolve();
        });
    }

    @PermissionCallback private void historyLocationPermission(PluginCall call) {
        if (pendingHistory != call) return;
        if (!DuoHistoryService.hasPrecisePermission(getContext())) {
            failHistory("Historia trasy wymaga dokładnej lokalizacji.", "HISTORY_PRECISE_REQUIRED");
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("historyNotifications") != PermissionState.GRANTED) {
            requestPermissionForAlias("historyNotifications", call, "historyNotificationPermission");
        } else {
            historyNotificationPermission(call);
        }
    }

    @PermissionCallback private void historyNotificationPermission(PluginCall call) {
        if (pendingHistory != call) return;
        if (!DuoHistoryService.notificationsEnabled(getContext())) {
            failHistory("Włącz powiadomienia o rejestrowaniu w ustawieniach aplikacji.", "HISTORY_NOTIFICATION_REQUIRED");
            return;
        }
        if (Build.VERSION.SDK_INT >= 29 && getPermissionState("historyMotion") == PermissionState.PROMPT) {
            requestPermissionForAlias("historyMotion", call, "historyMotionPermission");
        } else {
            historyMotionPermission(call);
        }
    }

    @PermissionCallback private void historyMotionPermission(PluginCall call) {
        if (pendingHistory != call) return;
        DuoHistoryStore.Grant grant = historyGrant(call, resumingHistory);
        if (grant == null) {
            failHistory("Zgoda na rejestrowanie wygasła.", "HISTORY_INVALID_GRANT");
            return;
        }
        try {
            DuoHistoryStore.setGrant(getContext(), grant);
            ResultReceiver receiver = new ResultReceiver(new Handler(Looper.getMainLooper())) {
                @Override protected void onReceiveResult(int code, Bundle result) {
                    if (pendingHistory != call) return;
                    if (code != 1) {
                        DuoHistoryService.stop(getContext(), grant, true);
                        failHistory("Nie udało się rozpocząć rejestrowania lokalizacji.", "HISTORY_UNAVAILABLE");
                        return;
                    }
                    pendingHistory = null;
                    call.resolve();
                }
            };
            Intent service = new Intent(getContext(), DuoHistoryService.class).putExtra(DuoHistoryService.RESULT, receiver);
            ContextCompat.startForegroundService(getContext(), service);
        } catch (IOException | RuntimeException error) {
            DuoHistoryService.stop(getContext(), grant, true);
            failHistory("Nie udało się rozpocząć rejestrowania lokalizacji.", "HISTORY_UNAVAILABLE");
        }
    }

    private DuoHistoryStore.Grant historyGrant(PluginCall call, boolean resume) {
        Long expectedExpiry = call.getLong("expiresAt");
        String uid = call.getString("uid");
        if (resume) {
            return DuoHistoryStore.resumeGrant(getContext(), uid, expectedExpiry);
        }
        String keyId = call.getString("ownerKeyId");
        if (!DuoHistoryStore.validKeyId(keyId)) return null;
        String endpoint = call.getString("endpoint");
        if (!DuoHistoryStore.allowedEndpoint(getContext(), endpoint)) return null;
        try {
            return DuoHistoryStore.Grant.from(uid, call.getString("token"), endpoint,
                expectedExpiry, call.getString("profile"), keyId,
                DuoHistoryStore.TripSharing.decode(uid, call.getObject("tripSharing")));
        } catch (IllegalArgumentException error) {
            return null;
        }
    }

    private void failHistory(String message, String code) {
        if (pendingHistory == null) return;
        PluginCall call = pendingHistory;
        pendingHistory = null;
        call.reject(message, code);
    }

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
