package com.belka.duonest.widget;

import android.appwidget.AppWidgetManager;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Function;

record WidgetSize(int width, int height) {
    private static final int DEFAULT_DP = 40;
    private static final int MAX_SIZE_VARIANTS = 16;

    static WidgetSize fromOptions(Bundle options, boolean landscape) {
        int width = options.getInt(landscape ? AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH
            : AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int height = options.getInt(landscape ? AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT
            : AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        return new WidgetSize(width > 0 ? width : DEFAULT_DP, height > 0 ? height : DEFAULT_DP);
    }

    static Layouts layouts(Bundle options) {
        List<SizeF> exact = Collections.emptyList();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ArrayList<SizeF> sizes = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty() && sizes.size() <= MAX_SIZE_VARIANTS) {
                exact = sizes;
            }
        }
        return new Layouts(exact, fromOptions(options, true), fromOptions(options, false));
    }

    record Layouts(List<SizeF> exact, WidgetSize landscape, WidgetSize portrait) {
        RemoteViews build(Function<WidgetSize, RemoteViews> create) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !exact.isEmpty()) {
                Map<SizeF, RemoteViews> variants = new HashMap<>();
                for (SizeF size : exact) {
                    if (variants.containsKey(size)) continue;
                    variants.put(size, create.apply(new WidgetSize(Math.round(size.getWidth()), Math.round(size.getHeight()))));
                }
                return new RemoteViews(variants);
            }
            RemoteViews portraitViews = create.apply(portrait);
            return landscape.equals(portrait) ? portraitViews : new RemoteViews(create.apply(landscape), portraitViews);
        }
    }
}
