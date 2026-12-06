package com.belka.duonest.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.pm.PackageManager;
import android.content.res.XmlResourceParser;
import android.graphics.Bitmap;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.belka.duonest.R;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.xmlpull.v1.XmlPullParser;

@RunWith(AndroidJUnit4.class)
public class WidgetSizingTest {
    @Test
    public void allWidgetsStartAtTheirSmallestSizeAndResizeOnBothAxes() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        List<AppWidgetProviderInfo> widgets = AppWidgetManager.getInstance(context).getInstalledProviders();
        AppWidgetProviderInfo pet = info(context, widgets, PetWidgetProvider.class);
        for (Class<? extends AppWidgetProvider> type : Arrays.asList(
            PetWidgetProvider.class, DoodleWidgetProvider.class, PartnerLocationWidgetProvider.class)) {
            AppWidgetProviderInfo widget = info(context, widgets, type);
            assertEquals(pet.minWidth, widget.minWidth);
            assertEquals(widget.minWidth, widget.minHeight);
            assertEquals(widget.minWidth, widget.minResizeWidth);
            assertEquals(widget.minHeight, widget.minResizeHeight);
            assertEquals(AppWidgetProviderInfo.RESIZE_BOTH, widget.resizeMode);
            if (Build.VERSION.SDK_INT >= 31) {
                assertEquals(1, widget.targetCellWidth);
                assertEquals(1, widget.targetCellHeight);
            }
        }
    }

    @Test
    public void existingWideInstanceKeepsItsWidthAndHeightInBothOrientations() {
        Bundle options = new Bundle();
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 360);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 175);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH, 430);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 122);
        assertEquals(new WidgetSize(360, 175), WidgetSize.fromOptions(options, false));
        assertEquals(new WidgetSize(430, 122), WidgetSize.fromOptions(options, true));
        assertEquals(new WidgetSize(40, 40), WidgetSize.fromOptions(new Bundle(), false));
    }

    @Test
    public void locationUsesCompactStackedAndWideLayouts() {
        assertEquals(R.layout.widget_partner_location_compact,
            PartnerLocationWidgetProvider.layoutForSize(new WidgetSize(48, 48), 1));
        assertEquals(R.layout.widget_partner_location_compact,
            PartnerLocationWidgetProvider.layoutForSize(new WidgetSize(52, 220), 1));
        assertEquals(R.layout.widget_partner_location,
            PartnerLocationWidgetProvider.layoutForSize(new WidgetSize(128, 120), 1));
        assertEquals(R.layout.widget_partner_location_wide,
            PartnerLocationWidgetProvider.layoutForSize(new WidgetSize(224, 56), 1));
        assertEquals(R.layout.widget_partner_location_wide,
            PartnerLocationWidgetProvider.layoutForSize(new WidgetSize(360, 175), 1));
    }

    @Test
    public void petLeavesSpaceForThePortraitAtSmallSizesAndLargeText() {
        assertFalse(PetWidgetProvider.showStatus(new WidgetSize(48, 48), 1));
        assertFalse(PetWidgetProvider.showStatus(new WidgetSize(240, 56), 1));
        assertTrue(PetWidgetProvider.showStatus(new WidgetSize(128, 120), 1));
        assertFalse(PetWidgetProvider.showStatus(new WidgetSize(128, 120), 1.5f));
        assertTrue(PetWidgetProvider.showStatus(new WidgetSize(320, 220), 1.5f));
    }

    @Test
    public void lockScreenWidgetsHaveSeparatePickerEntries() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals(AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD, category(context, LockScreenDoodleWidgetProvider.class));
        assertEquals(AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD, category(context, LockScreenLocationWidgetProvider.class));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA) {
            int homeOnly = AppWidgetProviderInfo.WIDGET_CATEGORY_HOME_SCREEN | AppWidgetProviderInfo.WIDGET_CATEGORY_NOT_KEYGUARD;
            assertEquals(homeOnly, category(context, DoodleWidgetProvider.class));
            assertEquals(homeOnly, category(context, PartnerLocationWidgetProvider.class));
        }
    }

    @Test
    public void existingLocationRecognizesAKeyguardHost() {
        Bundle options = new Bundle();
        assertFalse(PartnerLocationWidgetProvider.isLockScreenHost(options));
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY, AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD);
        assertTrue(PartnerLocationWidgetProvider.isLockScreenHost(options));
    }

    @Test
    public void lockScreenDoodleShowsInkAndLocationShowsOnlyText() {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        WidgetSize size = new WidgetSize(220, 150);
        instrumentation.runOnMainSync(() -> {
            FrameLayout host = new FrameLayout(context);
            Bitmap drawing = Bitmap.createBitmap(12, 12, Bitmap.Config.ARGB_8888);
            View doodle = DoodleWidgetProvider.buildLockScreenViews(context, size, drawing, "Ola", "Brak rysunku")
                .apply(context, host);
            assertEquals(View.VISIBLE, doodle.findViewById(R.id.widget_doodle).getVisibility());
            assertEquals(View.GONE, doodle.findViewById(R.id.widget_empty).getVisibility());

            View location = PartnerLocationWidgetProvider.buildLockScreenViews(context, size,
                "Ola", "Kraków", "Odczyt: 17:05", "700 m od Ciebie").apply(context, host);
            assertNull(location.findViewById(R.id.widget_location_map_panel));
            assertEquals("Kraków", ((TextView) location.findViewById(R.id.widget_location_address)).getText().toString());
            assertEquals(View.VISIBLE, location.findViewById(R.id.widget_location_time).getVisibility());
            assertEquals(View.VISIBLE, location.findViewById(R.id.widget_location_distance).getVisibility());
        });
    }

    private static int category(Context context, Class<? extends AppWidgetProvider> type) throws Exception {
        PackageManager manager = context.getPackageManager();
        var receiver = manager.getReceiverInfo(new ComponentName(context, type), PackageManager.GET_META_DATA);
        try (XmlResourceParser parser = receiver.loadXmlMetaData(manager, AppWidgetManager.META_DATA_APPWIDGET_PROVIDER)) {
            assertNotNull(parser);
            int event = parser.next();
            while (event != XmlPullParser.START_TAG && event != XmlPullParser.END_DOCUMENT) {
                event = parser.next();
            }
            assertEquals(XmlPullParser.START_TAG, event);
            return parser.getAttributeIntValue("http://schemas.android.com/apk/res/android", "widgetCategory", 0);
        }
    }

    private static AppWidgetProviderInfo info(Context context, List<AppWidgetProviderInfo> widgets,
                                               Class<? extends AppWidgetProvider> type) {
        ComponentName provider = new ComponentName(context, type);
        AppWidgetProviderInfo match = widgets.stream().filter(widget -> provider.equals(widget.provider))
            .findFirst().orElse(null);
        assertNotNull(match);
        return match;
    }
}
