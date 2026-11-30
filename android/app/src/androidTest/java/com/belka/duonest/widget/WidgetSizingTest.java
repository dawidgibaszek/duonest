package com.belka.duonest.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.os.Build;
import android.os.Bundle;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.Arrays;
import java.util.List;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class WidgetSizingTest {
    @Test
    public void providersHaveTheSameFixedSquareSize() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        List<AppWidgetProviderInfo> widgets = AppWidgetManager.getInstance(context).getInstalledProviders();
        AppWidgetProviderInfo pet = info(context, widgets, PetWidgetProvider.class);
        for (Class<? extends AppWidgetProvider> type : Arrays.asList(
            PetWidgetProvider.class, DoodleWidgetProvider.class, PartnerLocationWidgetProvider.class)) {
            AppWidgetProviderInfo widget = info(context, widgets, type);
            assertEquals(pet.minWidth, widget.minWidth);
            assertEquals(widget.minWidth, widget.minHeight);
            assertEquals(AppWidgetProviderInfo.RESIZE_NONE, widget.resizeMode);
            if (Build.VERSION.SDK_INT >= 31) {
                assertEquals(2, widget.targetCellWidth);
                assertEquals(2, widget.targetCellHeight);
            }
        }
    }

    @Test
    public void existingWideInstanceUsesTheShorterSide() {
        Bundle options = new Bundle();
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 360);
        options.putInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 175);
        assertEquals(Build.VERSION.SDK_INT >= 31 ? 175 : 104, WidgetSquare.side(options));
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
