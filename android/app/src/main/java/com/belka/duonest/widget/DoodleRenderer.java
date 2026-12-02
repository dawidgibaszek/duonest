package com.belka.duonest.widget;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import java.util.List;

final class DoodleRenderer {

    // Logical coordinates of the shared drawing board.
    private static final int WIDTH = 768;
    private static final int HEIGHT = 384;

    private DoodleRenderer() {}

    static Bitmap render(List<DoodleStroke> strokes, int widthDp, int heightDp, float density) {
        // Bound the RemoteViews bitmap payload even on high-density launchers.
        float pixelsPerDp = Math.min(density, 768f / Math.max(widthDp, heightDp));
        int width = Math.max(1, Math.round(widthDp * pixelsPerDp));
        int height = Math.max(1, Math.round(heightDp * pixelsPerDp));
        Bitmap output = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        RectF ink = new RectF();
        for (DoodleStroke stroke : strokes) {
            if (stroke.isEraser) continue;
            float radius = lineWidth(stroke) / 2;
            for (int i = 0; i < stroke.points.length; i += 2) {
                float x = stroke.points[i] * WIDTH;
                float y = stroke.points[i + 1] * HEIGHT;
                ink.union(Math.max(0, x - radius), Math.max(0, y - radius),
                    Math.min(WIDTH, x + radius), Math.min(HEIGHT, y + radius));
            }
        }
        if (ink.isEmpty()) return output;
        float fill = Math.max((float) width / WIDTH, (float) height / HEIGHT);
        float scale = Math.min(2 * fill, Math.min(width / ink.width(), height / ink.height()));
        Canvas canvas = new Canvas(output);
        canvas.translate(width / 2f - ink.centerX() * scale, height / 2f - ink.centerY() * scale);
        canvas.scale(scale, scale);
        canvas.clipRect(0, 0, WIDTH, HEIGHT);
        for (DoodleStroke stroke : strokes) drawStroke(canvas, stroke);
        return output;
    }

    private static float lineWidth(DoodleStroke stroke) {
        return Math.max(1.5f, stroke.width * HEIGHT / 400f);
    }

    private static void drawStroke(Canvas canvas, DoodleStroke stroke) {
        float[] pts = stroke.points;
        if (pts.length < 2) return;

        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.DITHER_FLAG);
        if (stroke.isEraser) {
            paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.CLEAR));
            paint.setColor(Color.BLACK);
        } else {
            paint.setColor(stroke.paintColor());
        }
        float lineWidth = lineWidth(stroke);
        paint.setStrokeWidth(lineWidth);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);

        if (pts.length == 2) {
            paint.setStyle(Paint.Style.FILL);
            canvas.drawCircle(pts[0] * WIDTH, pts[1] * HEIGHT, lineWidth / 2f, paint);
            return;
        }

        paint.setStyle(Paint.Style.STROKE);
        Path path = new Path();
        path.moveTo(pts[0] * WIDTH, pts[1] * HEIGHT);
        for (int i = 2; i < pts.length; i += 2) {
            float prevX = pts[i - 2] * WIDTH;
            float prevY = pts[i - 1] * HEIGHT;
            float currX = pts[i] * WIDTH;
            float currY = pts[i + 1] * HEIGHT;
            path.quadTo(prevX, prevY, (prevX + currX) / 2f, (prevY + currY) / 2f);
        }
        path.lineTo(pts[pts.length - 2] * WIDTH, pts[pts.length - 1] * HEIGHT);
        canvas.drawPath(path, paint);
    }
}
