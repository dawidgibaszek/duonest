package com.belka.duonest.widget;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;
import com.belka.duonest.MainActivity;
import com.belka.duonest.R;

final class WidgetTap {
    static void bind(Context context, RemoteViews views, String widget) {
        Uri url = Uri.parse("com.belka.duonest://" + widget + "/open");
        Intent intent = new Intent(Intent.ACTION_VIEW, url, context, MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        views.setOnClickPendingIntent(R.id.widget_tap_area, PendingIntent.getActivity(context, 0,
            intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
    }
}
