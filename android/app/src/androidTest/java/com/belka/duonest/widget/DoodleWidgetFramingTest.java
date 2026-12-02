package com.belka.duonest.widget;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.graphics.Bitmap;
import android.graphics.Color;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import java.util.Arrays;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class DoodleWidgetFramingTest {
    @Test
    public void wideStrokeReachesBothSidesOfSquareAndRectangularTiles() throws Exception {
        DoodleStroke line = DoodleStroke.fromJson(new JSONObject()
            .put("color", "#000000").put("width", 8)
            .put("points", new JSONArray("[0,0.5,1,0.5]")));
        DoodleStroke eraser = DoodleStroke.fromJson(new JSONObject()
            .put("color", "#000000").put("width", 60).put("isEraser", true)
            .put("points", new JSONArray("[0.5,0.5]")));
        for (int width : new int[]{200, 320}) {
            Bitmap image = DoodleRenderer.render(Arrays.asList(line, eraser), width, 200, 1);
            assertEquals(width, image.getWidth());
            assertEquals(200, image.getHeight());
            assertTrue(Color.alpha(image.getPixel(1, 100)) > 0);
            assertTrue(Color.alpha(image.getPixel(width - 2, 100)) > 0);
            assertEquals(0, Color.alpha(image.getPixel(width / 2, 100)));
            image.recycle();
        }
    }
}
