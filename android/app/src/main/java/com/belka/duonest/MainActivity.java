package com.belka.duonest;

import android.os.Bundle;
import android.webkit.WebView;
import android.content.SharedPreferences;
import com.belka.duonest.widget.DuoWidgetPlugin;
import com.getcapacitor.BridgeActivity;
import com.google.firebase.analytics.FirebaseAnalytics;
import java.util.Collections;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        resetBetaAnalyticsCollection();
        registerPlugin(DuoWidgetPlugin.class);
        registerPlugin(DuoLocationPlugin.class);
        registerPlugin(DuoGoogleMapPreviewPlugin.class);
        registerPlugin(DuoAndroidDiagnosticsPlugin.class);
        super.onCreate(savedInstanceState);
        WebView webView = getBridge().getWebView();
        webView.setHorizontalScrollBarEnabled(false);
        webView.setVerticalScrollBarEnabled(false);
    }

    private void resetBetaAnalyticsCollection() {
        SharedPreferences privacy = getSharedPreferences("duonest_privacy", MODE_PRIVATE);
        if (privacy.getBoolean("analytics_opt_in_migrated", false)) return;
        // A persisted SDK setting from the beta overrides the manifest default.
        FirebaseAnalytics analytics = FirebaseAnalytics.getInstance(this);
        analytics.setAnalyticsCollectionEnabled(false);
        analytics.setConsent(Collections.singletonMap(
            FirebaseAnalytics.ConsentType.ANALYTICS_STORAGE, FirebaseAnalytics.ConsentStatus.DENIED
        ));
        analytics.resetAnalyticsData();
        privacy.edit().putBoolean("analytics_opt_in_migrated", true).apply();
    }
}
