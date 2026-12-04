package com.belka.duonest.widget;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Bridge for plugins/native-widget.client.ts: the app publishes saved partner drawings to the widget. */
@CapacitorPlugin(name = "DuoWidget")
public class DuoWidgetPlugin extends Plugin {

    @PluginMethod
    public void setSession(PluginCall call) {
        DoodleWidgetStore store = DoodleWidgetStore.get(getContext());
        DoodleWidgetStore.Session session = DoodleWidgetStore.Session.fromJson(call.getData());
        if (session == null && call.getString("uid") != null) {
            call.reject("Incomplete widget session");
            return;
        }
        DoodleWidgetStore.Session previous = store.session();
        store.setAppSession(session, call.getString("partnerName", ""));
        DoodleWidgetProvider.requestRender(getContext());
        PartnerLocationWidgetProvider.render(getContext());
        PetWidgetProvider.render(getContext());
        if (session != null) {
            PartnerLocationRefreshWorker.schedulePeriodic(getContext());
            if (previous == null || !store.sameLocationSession(previous)) {
                PartnerLocationRefreshWorker.heartbeat(getContext());
            } else {
                PartnerLocationRefreshWorker.invalidate(getContext());
            }
            if (!session.credential.isEmpty()) PetWidgetRefreshWorker.enqueue(getContext());
        } else {
            PartnerLocationRefreshWorker.cancel(getContext());
        }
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
        PartnerLocationRefreshWorker.enqueue(getContext());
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
        PartnerLocationRefreshWorker.enqueue(getContext());
        PetWidgetRefreshWorker.enqueue(getContext());
        DoodleWidgetSync.refreshAsync(getContext(), call::resolve);
    }
}
