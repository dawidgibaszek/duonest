import Capacitor
import MapKit
import UIKit
import WebKit

// The web content draws the sheet. Gestures starting on exposed map content
// go to the native map below the web scroll view.
final class DuoMapWebView: WKWebView {
    weak var mapSurface: UIView?

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        if let surface = mapSurface,
           let target = surface.hitTest(surface.convert(point, from: self), with: event) {
            return target
        }
        return super.hitTest(point, with: event)
    }
}

@objc(DuoAppleMapsPlugin)
final class DuoAppleMapsPlugin: CAPPlugin, CAPBridgedPlugin, MKMapViewDelegate {
    let identifier = "DuoAppleMapsPlugin"
    let jsName = "DuoAppleMaps"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "snapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "render", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "focus", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "remove", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "navigate", returnType: CAPPluginReturnPromise)
    ]

    private let mineColor = UIColor(red: 0.32, green: 0.26, blue: 0.17, alpha: 1)
    private let partnerColor = UIColor(red: 0.14, green: 0.15, blue: 0.18, alpha: 1)
    private let routeColor = UIColor(red: 85 / 255, green: 58 / 255, blue: 80 / 255, alpha: 1)
    private let routeCream = UIColor(red: 1, green: 250 / 255, blue: 242 / 255, alpha: 1)
    private var mapId: String?
    private var container: MapSurface?
    private var map: MKMapView?
    private var sheetMaterial: UIVisualEffectView?
    private var webAppearance: (opaque: Bool, background: UIColor?, scrollBackground: UIColor?)?
    private var fitButton: UIButton?
    private var bottomOcclusion: CGFloat = 0
    private var annotations: [String: PersonAnnotation] = [:]
    private var accuracyCircles: [String: MKCircle] = [:]
    private var inlineRoute = false
    private var routeBounds = MKMapRect.null
    private var routeOverlays: [MKPolyline] = []
    private var routeHalos: Set<ObjectIdentifier> = []
    private var routeLandmarks: [RouteLandmark] = []
    private var mapLoadFailure: DispatchWorkItem?

    private final class MapSurface: UIView {
        private var coveredArea: CGRect?
        private var sheetArea: CGRect?
        private var visibleArea = CGRect.zero

        func updateTouchArea(_ viewport: CGRect, controls: CGRect?, sheet: CGRect?) {
            visibleArea = viewport.offsetBy(dx: -frame.minX, dy: -frame.minY)
            sheetArea = sheet?.offsetBy(dx: -frame.minX, dy: -frame.minY)
            coveredArea = controls?.offsetBy(dx: -frame.minX, dy: -frame.minY)
        }

        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
            visibleArea.contains(point) && coveredArea?.contains(point) != true
                && sheetArea?.contains(point) != true && super.point(inside: point, with: event)
        }
    }

    private struct Identity: Equatable {
        let name: String
        let avatar: String?
        let color: String?

        init(_ input: JSObject, fallback: String) {
            let value = (input["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            name = value.flatMap { $0.isEmpty ? nil : String($0.prefix(80)) } ?? fallback
            avatar = input["avatar"] as? String
            color = input["color"] as? String
        }
    }

    private final class PersonAnnotation: MKPointAnnotation {
        let role: String
        var identity: Identity
        let fallbackColor: UIColor

        init(role: String, identity: Identity, fallbackColor: UIColor) {
            self.role = role
            self.identity = identity
            self.fallbackColor = fallbackColor
            super.init()
            title = identity.name
        }
    }

    private final class PersonPinView: MKAnnotationView {
        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
            bounds.insetBy(dx: -18, dy: -18).contains(point)
        }
    }

    private final class RouteLandmark: MKPointAnnotation {
        var badge = ""
    }

    @objc func snapshot(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let input = call.getObject("partner"), let coordinate = self.coordinate(input),
                  let width = call.getDouble("width"), let height = call.getDouble("height"),
                  width.isFinite, height.isFinite, width > 0, height > 0 else {
                call.reject("Nieprawidłowe dane podglądu mapy.")
                return
            }

            let identity = Identity(input, fallback: "Druga osoba")
            let options = MKMapSnapshotter.Options()
            let scale = min(1, 720 / width, 320 / height)
            options.size = CGSize(width: width * scale, height: height * scale)
            options.region = MKCoordinateRegion(center: coordinate, latitudinalMeters: 430, longitudinalMeters: 430)
            options.pointOfInterestFilter = .excludingAll
            let displayScale = min(self.webView?.traitCollection.displayScale ?? 2, 2)
            if #available(iOS 17, *) {
                options.traitCollection = UITraitCollection { traits in
                    traits.userInterfaceStyle = .light
                    traits.displayScale = displayScale
                }
            } else {
                options.traitCollection = UITraitCollection(traitsFrom: [
                    UITraitCollection(userInterfaceStyle: .light),
                    UITraitCollection(displayScale: displayScale)
                ])
            }
            let snapshotter = MKMapSnapshotter(options: options)
            snapshotter.start { snapshot, _ in
                guard let snapshot else {
                    call.reject("Podgląd mapy jest chwilowo niedostępny.")
                    return
                }
                self.loadAvatar(identity.avatar) { avatar in
                    let pin = self.pinImage(identity, avatar: avatar, fallbackColor: self.partnerColor)
                    let image = UIGraphicsImageRenderer(size: snapshot.image.size, format: snapshot.image.imageRendererFormat).image { _ in
                        snapshot.image.draw(at: .zero)
                        let center = snapshot.point(for: coordinate)
                        pin.draw(at: CGPoint(x: center.x - pin.size.width / 2, y: center.y - 17))
                    }
                    guard let data = image.jpegData(compressionQuality: 0.82) else {
                        call.reject("Podgląd mapy jest chwilowo niedostępny.")
                        return
                    }
                    call.resolve(["image": "data:image/jpeg;base64," + data.base64EncodedString()])
                }
            }
        }
    }

    @objc func render(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let id = call.getString("id"),
                  let webView = self.webView as? DuoMapWebView,
                  let frame = self.rect(call.getObject("frame")),
                  let clip = self.rect(call.getObject("clip")) else {
                call.reject("Nie udało się wyświetlić mapy.")
                return
            }
            let visible = frame.intersection(clip).intersection(webView.bounds)
            guard !visible.isEmpty else {
                if self.mapId == id {
                    self.container?.isHidden = true
                    self.mapLoadFailure?.cancel()
                }
                call.resolve()
                return
            }

            if self.mapId != id { self.installMap(id: id, webView: webView, inline: call.getBool("inline") == true) }
            let cover = self.rect(call.getObject("cover"))
            let sheet = self.rect(call.getObject("sheet"))
            let surface = self.inlineRoute ? visible : frame.intersection(webView.bounds)
            self.container?.frame = surface
            self.container?.updateTouchArea(visible, controls: cover, sheet: sheet)
            self.container?.isUserInteractionEnabled = call.getBool("interactive") ?? true
            self.container?.isHidden = false
            self.map?.frame = frame.offsetBy(dx: -surface.minX, dy: -surface.minY)
            self.sheetMaterial?.isHidden = sheet?.isEmpty ?? true
            if let sheet, !sheet.isEmpty {
                self.sheetMaterial?.frame = sheet.offsetBy(dx: -surface.minX, dy: -surface.minY)
            }
            self.bottomOcclusion = max(0, frame.maxY - min(sheet?.minY ?? visible.maxY, visible.maxY))
            let controlsTop = self.inlineRoute ? 12 : max(12, (cover?.minY ?? 12) - visible.minY) + 2
            self.fitButton?.frame = CGRect(x: max(0, visible.maxX - surface.minX - 56), y: controlsTop, width: 44, height: 44)
            if let pins = call.getObject("pins") {
                let previousCount = self.annotations.count
                self.setPoint("mine", pins["mine"] as? JSObject)
                self.setPoint("partner", pins["partner"] as? JSObject)
                if !self.inlineRoute && self.annotations.count != previousCount { self.fitPoints() }
            }
            if let positions = call.getObject("positions") {
                for (role, value) in positions {
                    if let position = self.coordinate(value as? JSObject) {
                        self.annotations[role]?.coordinate = position
                    }
                }
            }
            if let route = call.getObject("route") { self.setRoute(route) }
            call.resolve()
        }
    }

    @objc func navigate(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard let latitude = call.getDouble("latitude"), let longitude = call.getDouble("longitude") else {
                call.reject("Brak celu nawigacji.")
                return
            }
            let coordinate = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
            guard CLLocationCoordinate2DIsValid(coordinate) else {
                call.reject("Brak celu nawigacji.")
                return
            }
            let item: MKMapItem
            if #available(iOS 26, *) {
                item = MKMapItem(location: CLLocation(latitude: latitude, longitude: longitude), address: nil)
            } else {
                item = MKMapItem(placemark: MKPlacemark(coordinate: coordinate))
            }
            item.name = call.getString("name")
            let scene = self.webView?.window?.windowScene
            item.openInMaps(launchOptions: [MKLaunchOptionsDirectionsModeKey: MKLaunchOptionsDirectionsModeDefault], from: scene) { opened in
                if opened { call.resolve() }
                else { call.reject("Nie udało się otworzyć Map.") }
            }
        }
    }

    @objc func focus(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            guard self.mapId == call.getString("id"), let role = call.getString("role"),
                  let point = self.annotations[role] else {
                call.reject("Pozycja jest niedostępna.")
                return
            }
            self.focusPoint(point)
            call.resolve()
        }
    }

    @objc func remove(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.mapId == call.getString("id") { self.clearMap() }
            call.resolve()
        }
    }

    private func coordinate(_ input: JSObject?) -> CLLocationCoordinate2D? {
        guard let lat = input?["latitude"] as? Double, let lng = input?["longitude"] as? Double else { return nil }
        let coordinate = CLLocationCoordinate2D(latitude: lat, longitude: lng)
        return CLLocationCoordinate2DIsValid(coordinate) ? coordinate : nil
    }

    private func rect(_ input: JSObject?) -> CGRect? {
        guard let x = input?["x"] as? Double, let y = input?["y"] as? Double,
              let width = input?["width"] as? Double, let height = input?["height"] as? Double,
              [x, y, width, height].allSatisfy({ $0.isFinite }), width >= 0, height >= 0 else { return nil }
        return CGRect(x: x, y: y, width: width, height: height)
    }

    private func clearMap() {
        mapLoadFailure?.cancel()
        mapLoadFailure = nil
        if let web = webView as? DuoMapWebView {
            web.mapSurface = nil
            if let appearance = webAppearance {
                web.isOpaque = appearance.opaque
                web.backgroundColor = appearance.background
                web.scrollView.backgroundColor = appearance.scrollBackground
            }
        }
        webAppearance = nil
        container?.removeFromSuperview()
        container = nil
        map = nil
        sheetMaterial = nil
        fitButton = nil
        mapId = nil
        bottomOcclusion = 0
        annotations.removeAll()
        accuracyCircles.removeAll()
        inlineRoute = false
        routeBounds = .null
        routeOverlays.removeAll()
        routeHalos.removeAll()
        routeLandmarks.removeAll()
    }

    private func installMap(id: String, webView: DuoMapWebView, inline: Bool) {
        clearMap()
        let wrapper = MapSurface()
        wrapper.clipsToBounds = true
        if inline { wrapper.layer.cornerRadius = 20 }
        let mapView = MKMapView()
        mapView.delegate = self
        mapView.overrideUserInterfaceStyle = .light
        mapView.isPitchEnabled = false
        mapView.isRotateEnabled = false
        mapView.pointOfInterestFilter = .excludingAll
        mapView.accessibilityLabel = inline ? "Mapa podróży" : "Mapa Waszych pozycji"
        wrapper.addSubview(mapView)
        if !inline {
            let material = UIVisualEffectView(effect: UIBlurEffect(style: .systemUltraThinMaterialLight))
            material.overrideUserInterfaceStyle = .light
            material.layer.cornerRadius = 28 // Matches the location panel in the WebView.
            material.clipsToBounds = true
            material.isUserInteractionEnabled = false
            material.isHidden = true
            #if compiler(>=6.2)
            if #available(iOS 26.0, *) {
                material.cornerConfiguration = .corners(radius: 28)
                material.effect = UIGlassEffect()
            }
            #endif
            wrapper.addSubview(material)
            sheetMaterial = material
        }

        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: "location.viewfinder"), for: .normal)
        button.tintColor = partnerColor
        button.backgroundColor = .white
        button.layer.cornerRadius = 22
        button.layer.shadowColor = UIColor.black.cgColor
        button.layer.shadowOpacity = 0.14
        button.layer.shadowOffset = CGSize(width: 0, height: 3)
        button.layer.shadowRadius = 8
        button.accessibilityLabel = inline ? "Pokaż całą trasę" : "Dopasuj mapę do pozycji"
        button.isHidden = inline
        button.addTarget(self, action: #selector(fitPoints), for: .touchUpInside)
        wrapper.addSubview(button)
        if inline {
            webView.insertSubview(wrapper, aboveSubview: webView.scrollView)
        } else {
            webAppearance = (webView.isOpaque, webView.backgroundColor, webView.scrollView.backgroundColor)
            webView.isOpaque = false
            webView.backgroundColor = .clear
            webView.scrollView.backgroundColor = .clear
            webView.insertSubview(wrapper, belowSubview: webView.scrollView)
        }
        webView.mapSurface = wrapper
        mapId = id
        container = wrapper
        map = mapView
        fitButton = button
        inlineRoute = inline
    }

    private func setRoute(_ input: JSObject) {
        guard let map else { return }
        map.removeOverlays(routeOverlays)
        map.removeAnnotations(routeLandmarks)
        routeOverlays.removeAll()
        routeHalos.removeAll()
        routeLandmarks.removeAll()
        routeBounds = .null

        let paths = (input["paths"] as? [JSArray] ?? []).map { path in
            path.compactMap { value -> CLLocationCoordinate2D? in
                guard let point = value as? JSArray, point.count == 2 else { return nil }
                return coordinate(["latitude": point[0], "longitude": point[1]])
            }
        }
        for input in input["landmarks"] as? [JSObject] ?? [] {
            guard let position = coordinate(["latitude": input["lat"] ?? NSNull(), "longitude": input["lng"] ?? NSNull()]) else { continue }
            let landmark = RouteLandmark()
            landmark.coordinate = position
            landmark.title = input["label"] as? String
            landmark.badge = input["badge"] as? String ?? ""
            routeLandmarks.append(landmark)
        }
        let positions = paths.flatMap { $0 } + routeLandmarks.map(\.coordinate)
        guard let first = positions.first else {
            fitButton?.isHidden = true
            return
        }
        let origin = MKMapPoint(first).x
        let world = MKMapRect.world.size.width
        for position in positions {
            let point = MKMapPoint(position)
            let x = point.x - ((point.x - origin) / world).rounded() * world
            routeBounds = routeBounds.union(MKMapRect(x: x, y: point.y, width: 1, height: 1))
        }
        let minimum = 250 * MKMapPointsPerMeterAtLatitude(first.latitude)
        routeBounds = routeBounds.insetBy(dx: -max(0, minimum - routeBounds.size.width) / 2,
                                         dy: -max(0, minimum - routeBounds.size.height) / 2)

        // Split at the world edge so MapKit never draws a line between opposite map edges.
        let segments = paths.flatMap(splitAtAntimeridian).filter { $0.count > 1 }
        let halos = segments.map { MKPolyline(coordinates: $0, count: $0.count) }
        let lines = segments.map { MKPolyline(coordinates: $0, count: $0.count) }
        routeHalos = Set(halos.map { ObjectIdentifier($0) })
        routeOverlays = halos + lines
        map.addOverlays(routeOverlays, level: .aboveRoads)
        map.addAnnotations(routeLandmarks)
        fitButton?.isHidden = false
        fitPoints()
    }

    private func splitAtAntimeridian(_ path: [CLLocationCoordinate2D]) -> [[CLLocationCoordinate2D]] {
        guard let first = path.first else { return [] }
        var segments: [[CLLocationCoordinate2D]] = []
        var segment = [first]
        var previous = first
        for next in path.dropFirst() {
            let delta = next.longitude - previous.longitude
            if abs(delta) > 180 {
                let edge = delta > 0 ? -180.0 : 180.0
                let unwrapped = next.longitude + 2 * edge
                let span = unwrapped - previous.longitude
                let fraction = span == 0 ? 0 : (edge - previous.longitude) / span
                let latitude = previous.latitude + fraction * (next.latitude - previous.latitude)
                segment.append(CLLocationCoordinate2D(latitude: latitude, longitude: edge))
                segments.append(segment)
                segment = [CLLocationCoordinate2D(latitude: latitude, longitude: -edge)]
            }
            segment.append(next)
            previous = next
        }
        segments.append(segment)
        return segments
    }

    private func setPoint(_ role: String, _ input: JSObject?) {
        guard let input, let coordinate = coordinate(input) else {
            if let existing = annotations.removeValue(forKey: role) { map?.removeAnnotation(existing) }
            if let circle = accuracyCircles.removeValue(forKey: role) { map?.removeOverlay(circle) }
            return
        }
        let mine = role == "mine"
        let identity = Identity(input, fallback: mine ? "Ty" : "Druga osoba")
        if let existing = annotations[role] {
            if existing.identity != identity {
                existing.identity = identity
                existing.title = identity.name
                if let pin = map?.view(for: existing) { configure(pin, for: existing) }
            }
            if existing.coordinate.latitude != coordinate.latitude || existing.coordinate.longitude != coordinate.longitude {
                existing.coordinate = coordinate
            }
        } else {
            let point = PersonAnnotation(role: role, identity: identity, fallbackColor: mine ? mineColor : partnerColor)
            point.coordinate = coordinate
            annotations[role] = point
            map?.addAnnotation(point)
        }
        if !inlineRoute { updateAccuracy(role, coordinate: coordinate, radius: input["accuracy"] as? Double) }
    }

    private func updateAccuracy(_ role: String, coordinate: CLLocationCoordinate2D, radius: Double?) {
        let current = accuracyCircles[role]
        if let current { map?.removeOverlay(current) }
        guard let radius, radius.isFinite, radius > 0 else {
            accuracyCircles.removeValue(forKey: role)
            return
        }
        let circle = MKCircle(center: coordinate, radius: radius)
        accuracyCircles[role] = circle
        map?.addOverlay(circle, level: .aboveRoads)
    }

    private func loadAvatar(_ image: String?, completion: (UIImage?) -> Void) {
        let prefix = "data:image/jpeg;base64,"
        guard let image, image.count <= 200_000, image.hasPrefix(prefix),
              let data = Data(base64Encoded: String(image.dropFirst(prefix.count))) else {
            completion(nil)
            return
        }
        completion(UIImage(data: data))
    }

    private func pinImage(_ identity: Identity, avatar: UIImage?, fallbackColor: UIColor) -> UIImage {
        let text = identity.name as NSString
        let font = UIFont.systemFont(ofSize: 11, weight: .semibold)
        let width = min(112, max(36, ceil(text.size(withAttributes: [.font: font]).width) + 14))
        let label = CGRect(x: 1, y: 36, width: width, height: 17)
        let circle = CGRect(x: (width + 2 - 32) / 2, y: 1, width: 32, height: 32)
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 2
        return UIGraphicsImageRenderer(size: CGSize(width: width + 2, height: 55), format: format).image { context in
            context.cgContext.setShadow(offset: CGSize(width: 0, height: 1), blur: 2, color: UIColor.black.withAlphaComponent(0.2).cgColor)
            UIColor.white.setFill()
            UIBezierPath(ovalIn: circle).fill()
            UIBezierPath(roundedRect: label, cornerRadius: 8.5).fill()
            context.cgContext.setShadow(offset: .zero, blur: 0)

            let avatarArea = circle.insetBy(dx: 2, dy: 2)
            context.cgContext.saveGState()
            UIBezierPath(ovalIn: avatarArea).addClip()
            if let avatar {
                let scale = max(avatarArea.width / avatar.size.width, avatarArea.height / avatar.size.height)
                let size = CGSize(width: avatar.size.width * scale, height: avatar.size.height * scale)
                avatar.draw(in: CGRect(x: avatarArea.midX - size.width / 2, y: avatarArea.midY - size.height / 2, width: size.width, height: size.height))
            } else {
                avatarColor(identity.color, fallback: fallbackColor).setFill()
                UIBezierPath(ovalIn: avatarArea).fill()
                let initial = String(identity.name.prefix(1)).uppercased() as NSString
                let style: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: 13), .foregroundColor: UIColor.white]
                let size = initial.size(withAttributes: style)
                initial.draw(at: CGPoint(x: avatarArea.midX - size.width / 2, y: avatarArea.midY - size.height / 2), withAttributes: style)
            }
            context.cgContext.restoreGState()

            let paragraph = NSMutableParagraphStyle()
            paragraph.alignment = .center
            paragraph.lineBreakMode = .byTruncatingTail
            text.draw(in: label.insetBy(dx: 6, dy: 2), withAttributes: [
                .font: font, .foregroundColor: UIColor(white: 0.13, alpha: 1), .paragraphStyle: paragraph
            ])
        }
    }

    private func avatarColor(_ value: String?, fallback: UIColor) -> UIColor {
        guard let value, value.count == 7, value.hasPrefix("#"),
              let number = UInt32(value.dropFirst(), radix: 16) else { return fallback }
        return UIColor(red: CGFloat((number >> 16) & 255) / 255 * 0.47,
                       green: CGFloat((number >> 8) & 255) / 255 * 0.47,
                       blue: CGFloat(number & 255) / 255 * 0.47, alpha: 1)
    }

    private func configure(_ pin: MKAnnotationView, for point: PersonAnnotation) {
        let identity = point.identity
        pin.image = pinImage(identity, avatar: nil, fallbackColor: point.fallbackColor)
        // The avatar circle is centered 10.5 points above the image center.
        pin.centerOffset = CGPoint(x: 0, y: 10.5)
        pin.accessibilityLabel = identity.name
        loadAvatar(identity.avatar) { [weak self, weak pin, weak point] avatar in
            guard let self, let pin, let point, let avatar,
                  pin.annotation === point, point.identity == identity else { return }
            pin.image = self.pinImage(identity, avatar: avatar, fallbackColor: point.fallbackColor)
        }
    }

    @objc private func fitPoints() {
        guard let map else { return }
        if inlineRoute {
            guard !routeBounds.isNull else { return }
            let padding = min(36, min(map.bounds.width, map.bounds.height) / 4)
            let top = min(66, map.bounds.height / 3)
            map.setVisibleMapRect(routeBounds, edgePadding: UIEdgeInsets(top: top, left: padding, bottom: padding, right: padding), animated: false)
            return
        }
        guard let first = annotations.values.first else { return }
        let positions = annotations.values.map { MKMapPoint($0.coordinate) }
        var bounds = positions.reduce(MKMapRect.null) { rect, point in
            rect.union(MKMapRect(x: point.x, y: point.y, width: 1, height: 1))
        }
        let minimum = 400 * MKMapPointsPerMeterAtLatitude(first.coordinate.latitude)
        bounds = bounds.insetBy(dx: -max(0, minimum - bounds.size.width) / 2, dy: -max(0, minimum - bounds.size.height) / 2)
        let sheet = min(bottomOcclusion, map.bounds.height * 0.53)
        let top = (fitButton?.frame.maxY ?? 60) + 23
        map.setVisibleMapRect(bounds, edgePadding: UIEdgeInsets(top: top, left: 40, bottom: 40 + sheet, right: 40), animated: false)
    }

    private func focusPoint(_ point: PersonAnnotation) {
        guard let map else { return }
        let center = MKMapPoint(point.coordinate)
        let span = 400 * MKMapPointsPerMeterAtLatitude(point.coordinate.latitude)
        let area = MKMapRect(x: center.x - span / 2, y: center.y - span / 2, width: span, height: span)
        let bottom = min(bottomOcclusion, map.bounds.height * 0.53)
        let top = (fitButton?.frame.maxY ?? 60) + 23
        map.setVisibleMapRect(area, edgePadding: UIEdgeInsets(top: top, left: 40, bottom: 40 + bottom, right: 40), animated: true)
    }

    func mapView(_ mapView: MKMapView, didSelect view: MKAnnotationView) {
        guard let point = view.annotation as? PersonAnnotation else { return }
        focusPoint(point)
        mapView.deselectAnnotation(point, animated: false)
    }

    func mapView(_ mapView: MKMapView, viewFor annotation: MKAnnotation) -> MKAnnotationView? {
        if let stop = annotation as? RouteLandmark {
            let marker = mapView.dequeueReusableAnnotationView(withIdentifier: "DuoRouteLandmark") as? MKMarkerAnnotationView
                ?? MKMarkerAnnotationView(annotation: stop, reuseIdentifier: "DuoRouteLandmark")
            marker.annotation = stop
            marker.markerTintColor = stop.badge == "A" ? UIColor(red: 53 / 255, green: 99 / 255, blue: 82 / 255, alpha: 1) : routeColor
            marker.glyphText = stop.badge
            marker.titleVisibility = .hidden
            marker.canShowCallout = true
            marker.accessibilityLabel = stop.title
            marker.displayPriority = .required
            return marker
        }
        guard let point = annotation as? PersonAnnotation else { return nil }
        let pin = mapView.dequeueReusableAnnotationView(withIdentifier: "DuoLocation")
            ?? PersonPinView(annotation: point, reuseIdentifier: "DuoLocation")
        pin.annotation = point
        pin.displayPriority = .required
        configure(pin, for: point)
        return pin
    }

    func mapView(_ mapView: MKMapView, rendererFor overlay: MKOverlay) -> MKOverlayRenderer {
        if let circle = overlay as? MKCircle {
            let role = accuracyCircles.first { $0.value === circle }?.key
            let point = role.flatMap { annotations[$0] }
            let color = avatarColor(point?.identity.color, fallback: point?.fallbackColor ?? partnerColor)
            let renderer = MKCircleRenderer(circle: circle)
            renderer.lineWidth = 1
            renderer.strokeColor = color.withAlphaComponent(0.65)
            renderer.fillColor = color.withAlphaComponent(0.12)
            return renderer
        }
        guard let line = overlay as? MKPolyline else { return MKOverlayRenderer(overlay: overlay) }
        let renderer = MKPolylineRenderer(polyline: line)
        let halo = routeHalos.contains(ObjectIdentifier(line))
        renderer.strokeColor = halo ? routeCream : routeColor
        renderer.lineWidth = halo ? 9 : 5
        renderer.lineCap = .round
        renderer.lineJoin = .round
        return renderer
    }

    func mapViewDidFailLoadingMap(_ mapView: MKMapView, withError error: Error) {
        guard mapView === map, let mapId, container?.isHidden == false else { return }
        let failure = error as NSError
        if failure.domain == NSURLErrorDomain && failure.code == NSURLErrorCancelled { return }
        mapLoadFailure?.cancel()
        let timer = DispatchWorkItem { [weak self] in
            guard let self, self.mapId == mapId, self.container?.isHidden == false else { return }
            self.notifyListeners("mapFailed", data: ["id": mapId])
        }
        mapLoadFailure = timer
        DispatchQueue.main.asyncAfter(deadline: .now() + 3, execute: timer)
    }

    func mapViewDidFinishLoadingMap(_ mapView: MKMapView) {
        guard mapView === map else { return }
        mapLoadFailure?.cancel()
        mapLoadFailure = nil
    }
}
