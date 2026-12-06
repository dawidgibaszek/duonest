package com.belka.duonest;

import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.WeakHashMap;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.maps.CameraUpdateFactory;
import com.google.android.gms.maps.GoogleMap;
import com.google.android.gms.maps.GoogleMapOptions;
import com.google.android.gms.maps.MapView;
import com.google.android.gms.maps.model.BitmapDescriptorFactory;
import com.google.android.gms.maps.model.Circle;
import com.google.android.gms.maps.model.CircleOptions;
import com.google.android.gms.maps.model.JointType;
import com.google.android.gms.maps.model.LatLng;
import com.google.android.gms.maps.model.LatLngBounds;
import com.google.android.gms.maps.model.Marker;
import com.google.android.gms.maps.model.MarkerOptions;
import com.google.android.gms.maps.model.Polyline;
import com.google.android.gms.maps.model.PolylineOptions;
import com.google.android.gms.maps.model.RoundCap;
import java.io.ByteArrayOutputStream;

@CapacitorPlugin(name = "DuoGoogleMapPreview")
public final class DuoGoogleMapPreviewPlugin extends Plugin {
    private static final int CREAM = 0xfffffaf2;
    private static final int ROUTE_COLOR = 0xff553a50;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final WeakHashMap<GoogleMap, Overlays> overlays = new WeakHashMap<>();
    private final HashMap<String, RouteSurface> routeSurfaces = new HashMap<>();
    private MapView mapView;
    private PluginCall pendingCall;
    private Runnable timeout;
    private boolean mapStarted;
    private boolean activityStarted;
    private boolean activityResumed;

    private static final class RouteSurface extends FrameLayout {
        final MapView view;
        boolean interactive = true;

        RouteSurface(android.content.Context context) {
            super(context);
            view = new MapView(context);
            addView(view, new FrameLayout.LayoutParams(0, 0));
        }

        @Override public boolean dispatchTouchEvent(MotionEvent event) {
            return interactive && super.dispatchTouchEvent(event);
        }
    }

    private static final class Overlays {
        final List<Marker> people = new ArrayList<>();
        final List<Circle> accuracy = new ArrayList<>();
        final List<Marker> landmarks = new ArrayList<>();
        final List<Polyline> lines = new ArrayList<>();
    }

    private interface MapAction {
        void run(GoogleMap map, FrameLayout container, MapView view) throws Exception;
    }

    private void withMap(PluginCall call, MapAction action) {
        String id = call.getString("id");
        getActivity().runOnUiThread(() -> {
            // Capacitor Google Maps tags the FrameLayout containing each MapView with its map id.
            ViewGroup parent = (ViewGroup) getBridge().getWebView().getParent();
            View tagged = id == null || parent == null ? null : parent.findViewWithTag(id);
            if (!(tagged instanceof FrameLayout) || !(((FrameLayout) tagged).getChildAt(0) instanceof MapView)) {
                call.reject("Mapa jest niedostępna.");
                return;
            }
            FrameLayout container = (FrameLayout) tagged;
            MapView view = (MapView) container.getChildAt(0);
            view.getMapAsync(map -> {
                try {
                    if (container.getParent() == null) {
                        call.reject("Mapa została zamknięta.");
                        return;
                    }
                    action.run(map, container, view);
                } catch (Exception error) {
                    call.reject("Nie udało się wyświetlić mapy.", error);
                }
            });
        });
    }

    @PluginMethod
    public void isConfigured(PluginCall call) {
        boolean configured = false;
        try {
            ApplicationInfo info = getContext().getPackageManager().getApplicationInfo(
                getContext().getPackageName(), PackageManager.GET_META_DATA);
            String key = info.metaData == null ? null : info.metaData.getString("com.google.android.geo.API_KEY");
            configured = key != null && !key.trim().isEmpty();
        } catch (PackageManager.NameNotFoundException ignored) {
            // The maps SDK needs the key from the installed package.
        }
        call.resolve(new JSObject().put("configured", configured));
    }

    @PluginMethod
    public void snapshot(PluginCall call) {
        JSObject partner = call.getObject("partner");
        Double width = call.getDouble("width");
        Double height = call.getDouble("height");
        double latitude = partner == null ? Double.NaN : partner.optDouble("latitude", Double.NaN);
        double longitude = partner == null ? Double.NaN : partner.optDouble("longitude", Double.NaN);
        if (width == null || height == null || !Double.isFinite(width) || !Double.isFinite(height)
            || width <= 0 || height <= 0 || !Double.isFinite(latitude) || !Double.isFinite(longitude)
            || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
            call.reject("Nieprawidłowe dane podglądu mapy.");
            return;
        }
        String icon = call.getString("icon", "");
        float density = getContext().getResources().getDisplayMetrics().density;
        int widthPx = Math.max(1, Math.min(1200, Math.round(width.floatValue() * density)));
        int heightPx = Math.max(1, Math.min(600, Math.round(height.floatValue() * density)));
        getActivity().runOnUiThread(() -> startSnapshot(call, new LatLng(latitude, longitude), icon, widthPx, heightPx));
    }

    private void startSnapshot(PluginCall call, LatLng coordinate, String icon, int width, int height) {
        cancelPending();
        pendingCall = call;
        View webView = getBridge().getWebView();
        if (!(webView.getParent() instanceof ViewGroup)) {
            fail(call);
            return;
        }
        try {
            // The SDK needs an attached MapView to load tiles. Keep it below the
            // opaque WebView and return only its snapshot to the visible card.
            MapView view = new MapView(getActivity(), new GoogleMapOptions().liteMode(true));
            view.onCreate(null);
            mapView = view;
            ((ViewGroup) webView.getParent()).addView(view, 0, new ViewGroup.LayoutParams(width, height));
            view.onStart();
            view.onResume();
            mapStarted = true;
            timeout = () -> fail(call);
            handler.postDelayed(timeout, 12_000);
            view.getMapAsync(map -> {
                if (pendingCall != call) return;
                try {
                    map.getUiSettings().setAllGesturesEnabled(false);
                    map.addMarker(new MarkerOptions().position(coordinate)
                        .anchor(0.5f, 0.5f)
                        .icon(BitmapDescriptorFactory.fromBitmap(marker(icon))));
                    map.moveCamera(CameraUpdateFactory.newLatLngZoom(coordinate, 16));
                    map.setOnMapLoadedCallback(() -> {
                        if (pendingCall != call) return;
                        try {
                            map.snapshot(bitmap -> {
                                if (pendingCall != call) return;
                                if (bitmap == null) {
                                    fail(call);
                                    return;
                                }
                                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                                if (!bitmap.compress(Bitmap.CompressFormat.JPEG, 82, bytes)) {
                                    fail(call);
                                    return;
                                }
                                String image = "data:image/jpeg;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
                                cleanup();
                                call.resolve(new JSObject().put("image", image));
                            });
                        } catch (RuntimeException error) {
                            fail(call);
                        }
                    });
                } catch (RuntimeException error) {
                    fail(call);
                }
            });
        } catch (RuntimeException error) {
            fail(call);
        }
    }

    private Bitmap marker(String icon) {
        String prefix = "data:image/png;base64,";
        if (!icon.startsWith(prefix)) throw new IllegalArgumentException("Invalid marker image");
        byte[] bytes = Base64.decode(icon.substring(prefix.length()), Base64.DEFAULT);
        Bitmap bitmap = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
        if (bitmap == null) throw new IllegalArgumentException("Invalid marker image");
        float scale = pixels(44) / 96f;
        return Bitmap.createScaledBitmap(bitmap, Math.round(bitmap.getWidth() * scale),
            Math.round(bitmap.getHeight() * scale), true);
    }

    @PluginMethod
    public void setMarkers(PluginCall call) {
        withMap(call, (map, container, view) -> {
            JSONArray points = call.getArray("points");
            if (points == null) throw new IllegalArgumentException("Invalid markers");
            Overlays state = overlays.computeIfAbsent(map, key -> new Overlays());
            List<Marker> people = state.people;
            while (people.size() > points.length()) {
                people.remove(people.size() - 1).remove();
                Circle ring = state.accuracy.remove(state.accuracy.size() - 1);
                if (ring != null) ring.remove();
            }
            for (int i = 0; i < points.length(); i++) {
                JSONObject point = points.getJSONObject(i);
                LatLng position = new LatLng(point.getDouble("latitude"), point.getDouble("longitude"));
                String name = point.getString("name");
                String icon = point.optString("icon", "");
                if (i < people.size()) {
                    Marker person = people.get(i);
                    person.setPosition(position);
                    person.setTitle(name);
                    if (!icon.isEmpty()) person.setIcon(BitmapDescriptorFactory.fromBitmap(marker(icon)));
                } else {
                    people.add(map.addMarker(new MarkerOptions().position(position).title(name)
                        .anchor(0.5f, 48f / 130f).zIndex(1)
                        .icon(BitmapDescriptorFactory.fromBitmap(marker(icon)))));
                    state.accuracy.add(null);
                }
                double accuracy = point.optDouble("accuracy", 0);
                Circle ring = state.accuracy.get(i);
                if (Double.isFinite(accuracy) && accuracy > 0) {
                    int color = mapColor(point.optString("color"));
                    int stroke = 0xa6000000 | (color & 0x00ffffff);
                    int fill = 0x1f000000 | (color & 0x00ffffff);
                    if (ring == null) {
                        state.accuracy.set(i, map.addCircle(new CircleOptions().center(position).radius(accuracy)
                            .strokeWidth(pixels(1)).strokeColor(stroke).fillColor(fill)));
                    } else {
                        ring.setCenter(position);
                        ring.setRadius(accuracy);
                        ring.setStrokeColor(stroke);
                        ring.setFillColor(fill);
                    }
                } else if (ring != null) {
                    ring.remove();
                    state.accuracy.set(i, null);
                }
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void waitForTiles(PluginCall call) {
        withMap(call, (map, container, view) -> {
            Runnable expired = () -> {
                map.setOnMapLoadedCallback(null);
                call.reject("Brak podkładu mapy.");
            };
            handler.postDelayed(expired, 12_000);
            map.setOnMapLoadedCallback(() -> {
                handler.removeCallbacks(expired);
                call.resolve();
            });
        });
    }

    @PluginMethod
    public void placeRoute(PluginCall call) {
        String id = call.getString("id");
        JSObject frameInput = call.getObject("frame");
        JSObject clipInput = call.getObject("clip");
        if (id == null || frameInput == null || clipInput == null) {
            call.reject("Nieprawidłowy obszar mapy.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            try {
                Rect frame = pixelRect(frameInput);
                Rect clip = pixelRect(clipInput);
                RouteSurface surface = routeSurfaces.get(id);
                if (clip.isEmpty() || frame.isEmpty() || !clip.intersect(frame)) {
                    if (surface != null) surface.setVisibility(View.INVISIBLE);
                    call.resolve();
                    return;
                }
                if (surface == null) {
                    // Bound the native view above the WebView to the visible area of the embedded trip.
                    View web = getBridge().getWebView();
                    RouteSurface created = new RouteSurface(getActivity());
                    created.setTag(id);
                    created.setZ(web.getZ() + pixels(1));
                    GradientDrawable outline = new GradientDrawable();
                    outline.setColor(CREAM);
                    outline.setCornerRadius(pixels(20));
                    created.setBackground(outline);
                    created.setClipToOutline(true);
                    created.view.onCreate(null);
                    ((ViewGroup) web.getParent()).addView(created, new ViewGroup.LayoutParams(clip.width(), clip.height()));
                    routeSurfaces.put(id, created);
                    if (activityStarted) created.view.onStart();
                    if (activityResumed) created.view.onResume();
                    surface = created;
                }
                ViewGroup.LayoutParams wrapper = surface.getLayoutParams();
                if (wrapper.width != clip.width() || wrapper.height != clip.height()) {
                    wrapper.width = clip.width();
                    wrapper.height = clip.height();
                    surface.setLayoutParams(wrapper);
                }
                View web = getBridge().getWebView();
                surface.setX(web.getLeft() + clip.left);
                surface.setY(web.getTop() + clip.top);
                surface.interactive = call.getBoolean("interactive", true);
                surface.setVisibility(View.VISIBLE);
                MapView view = surface.view;
                FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) view.getLayoutParams();
                if (params.width != frame.width() || params.height != frame.height()) {
                    params.width = frame.width();
                    params.height = frame.height();
                    view.setLayoutParams(params);
                }
                view.setX(frame.left - clip.left);
                view.setY(frame.top - clip.top);
                View fit = surface.findViewWithTag("duo-route-fit");
                if (fit != null) positionFitButton(fit, view.getX(), view.getY(), frame.width());
                call.resolve();
            } catch (RuntimeException error) {
                closeRoute(id);
                call.reject("Nie udało się wyświetlić mapy.", error);
            }
        });
    }

    @PluginMethod
    public void removeRoute(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            closeRoute(call.getString("id"));
            call.resolve();
        });
    }

    private void closeRoute(String id) {
        RouteSurface surface = routeSurfaces.remove(id);
        if (surface == null) return;
        ((ViewGroup) surface.getParent()).removeView(surface);
        if (activityResumed) surface.view.onPause();
        if (activityStarted) surface.view.onStop();
        surface.view.onDestroy();
    }

    @PluginMethod
    public void setRoute(PluginCall call) {
        withMap(call, (map, container, view) -> {
            JSObject route = call.getObject("route");
            if (route == null) throw new IllegalArgumentException("Invalid route");
            JSONArray paths = route.getJSONArray("paths");
            JSONArray stops = route.getJSONArray("landmarks");
            Overlays state = overlays.computeIfAbsent(map, key -> new Overlays());
            map.getUiSettings().setRotateGesturesEnabled(false);
            map.getUiSettings().setTiltGesturesEnabled(false);
            for (Polyline line : state.lines) line.remove();
            for (Marker landmark : state.landmarks) landmark.remove();
            state.lines.clear();
            state.landmarks.clear();
            LatLngBounds.Builder builder = new LatLngBounds.Builder();
            boolean hasPositions = false;
            for (int i = 0; i < paths.length(); i++) {
                JSONArray path = paths.getJSONArray(i);
                List<LatLng> positions = new ArrayList<>();
                for (int j = 0; j < path.length(); j++) {
                    JSONArray point = path.getJSONArray(j);
                    LatLng position = new LatLng(point.getDouble(0), point.getDouble(1));
                    positions.add(position);
                    builder.include(position);
                    hasPositions = true;
                }
                if (positions.size() < 2) continue;
                state.lines.add(map.addPolyline(routeLine(positions, CREAM, 9)));
                state.lines.add(map.addPolyline(routeLine(positions, ROUTE_COLOR, 5).zIndex(1)));
            }
            for (int i = 0; i < stops.length(); i++) {
                JSONObject stop = stops.getJSONObject(i);
                LatLng position = new LatLng(stop.getDouble("lat"), stop.getDouble("lng"));
                builder.include(position);
                hasPositions = true;
                state.landmarks.add(map.addMarker(new MarkerOptions().position(position).title(stop.getString("label"))
                    .anchor(0.5f, 0.5f).icon(BitmapDescriptorFactory.fromBitmap(landmark(stop.getString("badge"))))));
            }
            map.setOnMarkerClickListener(point -> {
                if (state.people.contains(point)) {
                    map.animateCamera(CameraUpdateFactory.newLatLngZoom(point.getPosition(), 16));
                } else {
                    point.showInfoWindow();
                }
                return true;
            });
            ImageButton button = container.findViewWithTag("duo-route-fit");
            if (button == null) {
                button = new ImageButton(getContext());
                button.setTag("duo-route-fit");
                button.setImageResource(android.R.drawable.ic_menu_mylocation);
                button.setColorFilter(ROUTE_COLOR);
                button.setContentDescription("Pokaż całą trasę");
                GradientDrawable background = new GradientDrawable();
                background.setShape(GradientDrawable.OVAL);
                background.setColor(CREAM);
                button.setBackground(background);
                final int size = pixels(44);
                container.addView(button, new FrameLayout.LayoutParams(size, size));
            }
            int width = view.getLayoutParams().width;
            positionFitButton(button, view.getX(), view.getY(), width);
            button.setVisibility(hasPositions ? View.VISIBLE : View.GONE);
            if (hasPositions) {
                LatLngBounds bounds = builder.build();
                map.setMaxZoomPreference(17);
                Runnable fit = () -> {
                    int w = view.getLayoutParams().width;
                    int h = view.getLayoutParams().height;
                    int padding = Math.min(pixels(58), Math.min(w, h) / 3);
                    if (padding < 0 || w <= 0 || h <= 0) return;
                    if (bounds.southwest.equals(bounds.northeast)) {
                        map.moveCamera(CameraUpdateFactory.newLatLngZoom(bounds.getCenter(), 17));
                    } else {
                        map.moveCamera(CameraUpdateFactory.newLatLngBounds(bounds, w, h, padding));
                    }
                };
                button.setOnClickListener(v -> fit.run());
                fit.run();
            }
            call.resolve();
        });
    }

    private int pixels(double dp) {
        return (int) Math.round(dp * getContext().getResources().getDisplayMetrics().density);
    }

    private int mapColor(String value) {
        try {
            return Color.parseColor(value);
        } catch (IllegalArgumentException ignored) {
            return ROUTE_COLOR;
        }
    }

    private PolylineOptions routeLine(List<LatLng> positions, int color, int width) {
        return new PolylineOptions().addAll(positions).color(color).width(pixels(width))
            .startCap(new RoundCap()).endCap(new RoundCap()).jointType(JointType.ROUND);
    }

    private Rect pixelRect(JSObject input) {
        double x = input.optDouble("x", 0);
        double y = input.optDouble("y", 0);
        return new Rect(pixels(x), pixels(y), pixels(x + input.optDouble("width", 0)),
            pixels(y + input.optDouble("height", 0)));
    }

    private void positionFitButton(View button, float x, float y, int width) {
        button.setX(x + Math.max(0, width - pixels(58)));
        button.setY(y + pixels(12));
    }

    private Bitmap landmark(String badge) {
        int size = Math.max(1, pixels(24));
        Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        float center = size / 2f;
        boolean stop = "Ⅱ".equals(badge);
        paint.setColor(stop ? ROUTE_COLOR : CREAM);
        canvas.drawCircle(center, center, center, paint);
        paint.setColor(stop ? CREAM : "A".equals(badge) ? 0xff356352 : ROUTE_COLOR);
        canvas.drawCircle(center, center, center - pixels(2), paint);
        paint.setColor(stop ? ROUTE_COLOR : Color.WHITE);
        paint.setTypeface(Typeface.DEFAULT_BOLD);
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTextSize(pixels(12));
        canvas.drawText(badge, center, center - (paint.ascent() + paint.descent()) / 2, paint);
        return bitmap;
    }

    private void fail(PluginCall call) {
        if (pendingCall != call) return;
        cleanup();
        call.reject("Podgląd mapy jest chwilowo niedostępny.");
    }

    private void cancelPending() {
        PluginCall call = pendingCall;
        cleanup();
        if (call != null) call.reject("Podgląd mapy został zastąpiony.");
    }

    private void cleanup() {
        pendingCall = null;
        if (timeout != null) handler.removeCallbacks(timeout);
        timeout = null;
        MapView view = mapView;
        mapView = null;
        if (view == null) return;
        if (mapStarted) {
            view.onPause();
            view.onStop();
        }
        mapStarted = false;
        view.onDestroy();
        if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
    }

    @Override
    protected void handleOnPause() {
        getActivity().runOnUiThread(() -> {
            activityResumed = false;
            cancelPending();
            for (RouteSurface surface : routeSurfaces.values()) surface.view.onPause();
        });
    }

    @Override
    protected void handleOnResume() {
        getActivity().runOnUiThread(() -> {
            activityResumed = true;
            for (RouteSurface surface : routeSurfaces.values()) surface.view.onResume();
        });
    }

    @Override
    protected void handleOnStop() {
        getActivity().runOnUiThread(() -> {
            activityStarted = false;
            for (RouteSurface surface : routeSurfaces.values()) surface.view.onStop();
        });
    }

    @Override
    protected void handleOnStart() {
        getActivity().runOnUiThread(() -> {
            activityStarted = true;
            for (RouteSurface surface : routeSurfaces.values()) surface.view.onStart();
        });
    }

    @Override
    protected void handleOnDestroy() {
        getActivity().runOnUiThread(() -> {
            cancelPending();
            for (String id : new ArrayList<>(routeSurfaces.keySet())) closeRoute(id);
        });
    }
}
