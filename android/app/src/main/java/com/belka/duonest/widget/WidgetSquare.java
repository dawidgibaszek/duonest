package com.belka.duonest.widget;

import android.appwidget.AppWidgetManager;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.widget.RemoteViews;

final class WidgetSquare {
    private static final int MIN_SIDE_DP = 104;
    // Older, resizable instances may still occupy more than two rows and columns.
    private static final int MAX_SIDE_DP = 224;

    static int side(Bundle options) {
        if (Build.VERSION.SDK_INT < 31) return MIN_SIDE_DP;
        int width = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
        int height = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
        int side = Math.min(width, height);
        return side > 0 ? Math.min(side, MAX_SIDE_DP) : MIN_SIDE_DP;
    }

    static void apply(RemoteViews views, int root, int side) {
        if (Build.VERSION.SDK_INT < 31) return;
        views.setViewLayoutWidth(root, side, TypedValue.COMPLEX_UNIT_DIP);
        views.setViewLayoutHeight(root, side, TypedValue.COMPLEX_UNIT_DIP);
    }
}
