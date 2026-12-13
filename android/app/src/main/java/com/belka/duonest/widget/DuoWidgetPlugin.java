package com.belka.duonest.widget;

import android.content.Context;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Bridge for local snapshots and the shared widget read credential. */
@CapacitorPlugin(name = "DuoWidget")
public class DuoWidgetPlugin extends Plugin {
    private boolean renewLocation;

    // The three endpoints share one credential. Dropping only the requesting
    // widget's view can leave the other widgets showing revoked data indefinitely.
    static boolean handleAccessFailure(Context context, DoodleWidgetStore.Session session, int status) {
        if (status != 401 && status != 403 && status != 426) return false;
        DoodleWidgetStore store = DoodleWidgetStore.get(context);
        synchronized (store) {
            if (!store.clearRevokedSession(session)) return true;
            cancelRefreshes(context);
        }
        renderAll(context);
        return true;
    }

    private static void cancelRefreshes(Context context) {
        DoodleRefreshWorker.cancelPeriodic(context);
        PartnerLocationRefreshWorker.cancel(context);
        PetWidgetRefreshWorker.cancel(context);
    }

    private static void renderAll(Context context) {
        DoodleWidgetProvider.requestRender(context);
        PartnerLocationWidgetProvider.render(context);
        PetWidgetProvider.render(context);
    }

    @PluginMethod
    public void setSession(PluginCall call) {
        DoodleWidgetStore store = DoodleWidgetStore.get(getContext());
        DoodleWidgetStore.Session session = DoodleWidgetStore.Session.fromJson(call.getData());
        if (session == null && call.getString("uid") != null) {
            call.reject("Incomplete widget session");
            return;
        }
        Context context = getContext();
        synchronized (store) {
            DoodleWidgetStore.Session previous = store.session();
            store.setAppSession(session, call.getString("partnerName", ""));
            if (previous != null && !store.sameLocationSession(previous)) {
                cancelRefreshes(context);
                renewLocation = false;
            }
            if (session != null && !session.credential.isEmpty()) {
                // The bridge calls refresh after publishing the local snapshots.
                // Schedule the fallbacks now, but fetch just once in refresh.
                DoodleRefreshWorker.schedulePeriodic(context);
                PartnerLocationRefreshWorker.schedulePeriodic(context);
                renewLocation = true;
            }
        }
        renderAll(context);
        call.resolve();
    }

    @PluginMethod
    public void hasReadAccess(PluginCall call) {
        JSObject result = new JSObject();
        result.put("valid", DoodleWidgetStore.get(getContext()).hasLocationAccess(
            call.getString("uid", ""), call.getString("partnershipId", "")));
        call.resolve(result);
    }

    @PluginMethod
    public void refreshLocation(PluginCall call) {
        PartnerLocationRefreshWorker.invalidate(getContext());
        call.resolve();
    }

    @PluginMethod
    public void setDoodle(PluginCall call) {
        DoodleWidgetStore.Session session = DoodleWidgetStore.Session.fromJson(call.getData());
        if (session != null) {
            DoodleWidgetStore.get(getContext()).setDoodle(session, call.getObject("doodle", null));
            DoodleWidgetProvider.requestRender(getContext());
        }
        call.resolve();
    }

    @PluginMethod
    public void setPet(PluginCall call) {
        DoodleWidgetStore.Session session = DoodleWidgetStore.Session.fromJson(call.getData());
        if (session != null && DoodleWidgetStore.get(getContext()).setPet(session, call.getObject("pet", null))) {
            PetWidgetProvider.render(getContext());
        }
        call.resolve();
    }

    @PluginMethod
    public void hasPetWidget(PluginCall call) {
        JSObject result = new JSObject();
        boolean installed = PetWidgetProvider.hasWidgets(getContext());
        result.put("installed", installed);
        DoodleWidgetStore store = DoodleWidgetStore.get(getContext());
        org.json.JSONObject pet = store.pet();
        if (pet != null) result.put("motionKey", pet.optString("motionKey"));
        if (installed) result.put("sleepMotionKey", store.sleepMotionKey());
        call.resolve(result);
    }

    @PluginMethod
    public void setPetPortrait(PluginCall call) {
        DoodleWidgetStore.Session session = DoodleWidgetStore.Session.fromJson(call.getData());
        int result = session == null ? -1 : DoodleWidgetStore.get(getContext()).setPetPortrait(
            session, call.getArray("frames"), call.getInt("animation", -1), call.getString("motionKey", ""),
            call.getInt("offset", -1), call.getInt("total", 0));
        if (result == 1) PetWidgetProvider.render(getContext());
        JSObject response = new JSObject();
        response.put("saved", result >= 0);
        call.resolve(response);
    }

    @PluginMethod
    public void refresh(PluginCall call) {
        DoodleWidgetProvider.restore(getContext());
        PartnerLocationWidgetProvider.restore(getContext());
        if (renewLocation) {
            renewLocation = false;
            PartnerLocationRefreshWorker.heartbeat(getContext());
        } else {
            PartnerLocationRefreshWorker.enqueue(getContext());
        }
        PetWidgetRefreshWorker.enqueue(getContext());
        DoodleWidgetSync.refreshAsync(getContext(), call::resolve);
    }
}
