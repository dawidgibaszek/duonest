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
        store.setAppSession(session, call.getString("partnerName", ""));
        DoodleWidgetProvider.requestRender(getContext());
        PartnerLocationWidgetProvider.render(getContext());
        if (session != null) PartnerLocationRefreshWorker.enqueue(getContext());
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
    public void refresh(PluginCall call) {
        DoodleWidgetProvider.restore(getContext());
        PartnerLocationWidgetProvider.restore(getContext());
        PartnerLocationRefreshWorker.enqueue(getContext());
        DoodleWidgetSync.refreshAsync(getContext(), call::resolve);
    }
}
