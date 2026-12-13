package com.belka.duonest;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.io.File;
import java.util.HashSet;
import java.util.Set;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.Test;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

public class PlayScreenFilterTest {
    @Test public void phoneScreensUseTheDocumentedPlayDensityBuckets() throws Exception {
        // AAPT also accepts intermediate DisplayMetrics values that can fail Play validation.
        // https://developer.android.com/guide/topics/manifest/compatible-screens-element
        Set<String> expected = new HashSet<>();
        for (String size : new String[]{"small", "normal"}) {
            for (String density : new String[]{"ldpi", "mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"}) {
                expected.add(size + "/" + density);
            }
        }

        var factory = DocumentBuilderFactory.newInstance();
        factory.setNamespaceAware(true);
        var manifest = factory.newDocumentBuilder().parse(new File("src/main/AndroidManifest.xml"));
        NodeList filters = manifest.getElementsByTagName("compatible-screens");
        assertEquals(1, filters.getLength());
        NodeList screens = ((Element) filters.item(0)).getElementsByTagName("screen");
        String android = "http://schemas.android.com/apk/res/android";
        for (int i = 0; i < screens.getLength(); i++) {
            Element screen = (Element) screens.item(i);
            String pair = screen.getAttributeNS(android, "screenSize") + "/" + screen.getAttributeNS(android, "screenDensity");
            assertTrue("Unexpected or duplicate screen: " + pair, expected.remove(pair));
        }
        assertTrue("Missing screens: " + expected, expected.isEmpty());
    }
}
