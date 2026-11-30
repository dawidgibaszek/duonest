package com.belka.duonest.widget;

import android.appwidget.AppWidgetManager;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.ViewGroup;
import android.widget.RemoteViews;

final class WidgetSquare {
    static int side(Bundle options, boolean alwaysSmall) {
        if (Build.VERSION.SDK_INT < 31) return 0;
        int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        if (!alwaysSmall && Math.max(width, height) >= 225) return 0;
        return Math.min(width, height);
    }

    static void apply(RemoteViews views, int root, int side) {
        if (Build.VERSION.SDK_INT < 31) return;
        int size = side > 0 ? side : ViewGroup.LayoutParams.MATCH_PARENT;
        int unit = side > 0 ? TypedValue.COMPLEX_UNIT_DIP : TypedValue.COMPLEX_UNIT_PX;
        views.setViewLayoutWidth(root, size, unit);
        views.setViewLayoutHeight(root, size, unit);
    }
}
