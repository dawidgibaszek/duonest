import SwiftUI
import WidgetKit
import MapKit

struct PartnerLocationWidget: Widget {
    var body: some WidgetConfiguration {
        if #available(iOSApplicationExtension 26.0, *) {
            return configuration.pushHandler(DoodleWidgetPushHandler.self)
        } else { return configuration }
    }

    private var configuration: some WidgetConfiguration {
        StaticConfiguration(kind: LocationWidgetConfig.kind, provider: PartnerLocationProvider()) { entry in
            PartnerLocationWidgetView(entry: entry)
        }
        .configurationDisplayName("Lokalizacja drugiej osoby")
        .description("Ostatnia udostępniona pozycja, adres i czas odczytu.")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

struct PartnerLocationLockScreenWidget: Widget {
    var body: some WidgetConfiguration {
        if #available(iOSApplicationExtension 26.0, *) {
            return configuration.pushHandler(DoodleWidgetPushHandler.self)
        } else { return configuration }
    }

    private var configuration: some WidgetConfiguration {
        StaticConfiguration(kind: LocationWidgetConfig.lockScreenKind, provider: PartnerLocationProvider(textOnly: true)) { entry in
            PartnerLocationLockScreenView(entry: entry)
        }
        .configurationDisplayName("Lokalizacja na blokadzie")
        .description("Ostatni udostępniony adres i godzina odczytu.")
        .supportedFamilies([.accessoryRectangular])
    }
}

struct PartnerLocationEntry: TimelineEntry {
    var date: Date
    let connected: Bool
    let name: String
    var location: PartnerLocation?
    var map: UIImage?
    var locationStatus: String? = nil
    var request: PartnerLocationRequest? = nil
    var distanceMeters: Double? = nil
    var distanceExpiry: Date? = nil

    var emptyMessage: String {
        if !connected { return "Otwórz DuoNest" }
        if let message = request?.message(at: date) { return message }
        switch locationStatus {
        case "unavailable": return "Brak udostępnionej pozycji"
        case "failed": return "Nie udało się odświeżyć pozycji"
        default: return "Otwórz DuoNest, aby odświeżyć pozycję"
        }
    }

    var detail: String? {
        if locationStatus == "failed" { return "Brak aktualizacji" }
        return request?.message(at: date) ?? distanceLabel
    }

    private var distanceLabel: String? {
        guard let meters = distanceMeters, let expiry = distanceExpiry, expiry > date else { return nil }
        if meters < 1_000 { return "\(Int(meters.rounded())) m od Ciebie" }
        return "\((meters / 1_000).formatted(.number.precision(.fractionLength(0...1)))) km od Ciebie"
    }
}

private struct PartnerLocationLayout {
    let family: WidgetFamily

    var wide: Bool { family == .systemMedium }
    var large: Bool { family == .systemLarge }
    var inset: CGFloat { family == .systemSmall ? 12 : 16 }
    var spacing: CGFloat { family == .systemSmall ? 6 : 12 }

    func mapSize(in size: CGSize) -> CGSize {
        let width = max(1, size.width - 2 * inset)
        if wide {
            return CGSize(width: max(1, (width - spacing) * 0.52), height: max(1, size.height - 2 * inset))
        }
        return CGSize(width: width, height: max(45, size.height * (large ? 0.65 : 0.46)))
    }
}

struct PartnerLocationProvider: TimelineProvider {
    private static let refreshInterval: TimeInterval = 15 * 60
    var textOnly = false

    func placeholder(in context: Context) -> PartnerLocationEntry {
        PartnerLocationEntry(date: Date(), connected: true, name: "Druga osoba", location: nil, map: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (PartnerLocationEntry) -> Void) {
        if context.isPreview {
            let now = Date()
            let example = PartnerLocation(latitude: 50.07, longitude: 19.94, accuracy: 18,
                                          captured_at: now.addingTimeInterval(-120).timeIntervalSince1970 * 1000,
                                          expires_at: now.addingTimeInterval(Self.refreshInterval).timeIntervalSince1970 * 1000,
                                          address: ["street": "ul. Długa", "number": "12", "city": "Kraków"])
            completion(PartnerLocationEntry(date: now, connected: true, name: "Druga osoba", location: example, map: nil))
        } else {
            let snapshot = DoodleWidgetStore.shared.locationSnapshot()
            completion(entry(state: snapshot.state, session: snapshot.session))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PartnerLocationEntry>) -> Void) {
        guard !context.isPreview else {
            getSnapshot(in: context) { completion(Timeline(entries: [$0], policy: .never)) }
            return
        }
        Task {
            let store = DoodleWidgetStore.shared
            await LocationWidgetSync.refreshInstalledTimeline()
            let original = store.locationSnapshot()
            let snapshotImage: UIImage?
            if textOnly {
                snapshotImage = nil
            } else {
                snapshotImage = await snapshot(original.state.location, session: original.session, context: context)
            }
            let latest = store.locationSnapshot()
            var current = entry(state: latest.state, session: latest.session)
            if latest.session == original.session, current.location == original.state.location {
                current.map = snapshotImage
            }
            let changes = [current.location?.expires, current.request?.pendingUntil, current.distanceExpiry]
                .compactMap { $0 }
                .filter { $0 > current.date }
            let entries = [current] + Set(changes).sorted().map { date in
                var next = current
                next.date = date
                if let expires = next.location?.expires, expires <= date {
                    next.location = nil
                    next.map = nil
                    next.locationStatus = "unavailable"
                }
                return next
            }
            let waiting = (current.request?.pendingUntil ?? .distantPast) > current.date
            let retrySoon = current.locationStatus == "failed" || waiting
            let policy: TimelineReloadPolicy = latest.session?.credential == nil
                ? .never : .after(current.date.addingTimeInterval(retrySoon ? 5 * 60 : Self.refreshInterval))
            completion(Timeline(entries: entries, policy: policy))
        }
    }

    private func entry(state: DoodleWidgetState, session: DoodleWidgetSession?) -> PartnerLocationEntry {
        let connected = session?.credential != nil
        let location = connected && state.location?.isVisible == true ? state.location : nil
        return PartnerLocationEntry(date: Date(), connected: connected,
                                    name: state.partnerName.isEmpty ? "Druga osoba" : state.partnerName,
                                    location: location, map: nil, locationStatus: state.locationStatus,
                                    request: state.locationRequest, distanceMeters: state.locationDistanceMeters,
                                    distanceExpiry: state.locationDistanceExpiry)
    }

    @MainActor
    private func snapshot(_ location: PartnerLocation?, session: DoodleWidgetSession?, context: Context) async -> UIImage? {
        guard let location, let session, location.isVisible else { return nil }
        let options = MKMapSnapshotter.Options()
        options.region = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: location.latitude, longitude: location.longitude),
                                            latitudinalMeters: 1500, longitudinalMeters: 1500)
        let size = PartnerLocationLayout(family: context.family).mapSize(in: context.displaySize)
        options.size = CGSize(width: max(64, size.width), height: max(45, size.height))
        let store = DoodleWidgetStore.shared
        if let image = store.cachedMap(for: location, size: options.size, session: session) { return image }
        options.scale = 2
        options.traitCollection = UITraitCollection(userInterfaceStyle: .light)
        options.pointOfInterestFilter = .excludingAll
        let snapshotter = MKMapSnapshotter(options: options)
        let image: UIImage? = await withCheckedContinuation { continuation in
            var finished = false
            let timeout = DispatchWorkItem {
                guard !finished else { return }
                finished = true
                snapshotter.cancel()
                continuation.resume(returning: nil)
            }
            snapshotter.start { result, _ in
                guard !finished else { return }
                finished = true
                timeout.cancel()
                continuation.resume(returning: result?.image)
            }
            let remaining = max(0, location.expires.timeIntervalSinceNow)
            DispatchQueue.main.asyncAfter(deadline: .now() + min(4, remaining), execute: timeout)
        }
        guard let image else { return nil }
        store.saveMap(image, for: location, size: options.size, session: session)
        return image
    }
}

struct PartnerLocationWidgetView: View {
    let entry: PartnerLocationEntry
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.widgetFamily) private var family
    private var layout: PartnerLocationLayout { PartnerLocationLayout(family: family) }

    var body: some View {
        Group {
            if let point = entry.location {
                content(point)
            } else {
                DuoWidgetEmptyState(icon: Image(systemName: "mappin.and.ellipse"),
                                    title: entry.connected ? entry.name : "Lokalizacja", message: entry.emptyMessage)
            }
        }
        .containerBackground(for: .widget) { entry.location == nil ? DuoWidgetPalette.canvas : Color.white }
        .privacySensitive()
        .widgetURL(URL(string: "com.belka.duonest://location/open"))
    }

    private func content(_ point: PartnerLocation) -> some View {
        GeometryReader { tile in
            Group {
                if layout.wide {
                    HStack(spacing: layout.spacing) {
                        VStack(alignment: .leading, spacing: 6) {
                            heading
                            details(point)
                        }
                        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
                        map.frame(width: layout.mapSize(in: tile.size).width)
                    }
                } else {
                    VStack(alignment: .leading, spacing: layout.spacing) {
                        heading
                        map
                        VStack(alignment: .leading, spacing: 3) {
                            details(point)
                        }
                    }
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
                }
            }
            .padding(layout.inset)
        }
    }

    private var heading: some View {
        Label(entry.name, systemImage: "mappin.and.ellipse")
            .font(.system(size: layout.large ? 20 : 15, weight: .bold, design: .rounded))
            .foregroundStyle(DuoWidgetPalette.ink)
            .lineLimit(1)
            .minimumScaleFactor(0.75)
    }

    @ViewBuilder
    private func details(_ point: PartnerLocation) -> some View {
        Text(point.label)
            .font(.system(size: layout.large ? 16 : 12, weight: .semibold, design: .rounded))
            .foregroundStyle(DuoWidgetPalette.ink)
            .lineLimit(layout.large ? 3 : 2)
        Label(point.date.formatted(date: .numeric, time: .shortened), systemImage: "clock")
            .font(.system(size: layout.large ? 13 : 11, weight: .medium, design: .rounded))
            .monospacedDigit()
            .foregroundStyle(DuoWidgetPalette.muted)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
        if let detail = entry.detail {
            Text(detail)
                .font(.system(size: layout.large ? 13 : 11, weight: .semibold, design: .rounded))
                .foregroundStyle(DuoWidgetPalette.ink)
                .lineLimit(layout.large || layout.wide ? 2 : 1)
                .minimumScaleFactor(0.8)
        }
    }

    private var map: some View {
        ZStack {
            if renderingMode == .fullColor {
                DuoWidgetPalette.canvas
            }
            if let image = entry.map {
                GeometryReader { geometry in
                    Image(uiImage: image).resizable().duoWidgetFullColor().scaledToFill()
                        .frame(width: geometry.size.width, height: geometry.size.height).clipped()
                }
            }
            mapPin
                .shadow(color: .black.opacity(0.15), radius: 3, y: 2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        .overlay {
            if renderingMode == .fullColor {
                RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(DuoWidgetPalette.line)
            }
        }
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private var mapPin: some View {
        if renderingMode == .accented, entry.map != nil,
           let pin = UIImage(systemName: "mappin.circle.fill", withConfiguration: UIImage.SymbolConfiguration(pointSize: 26)) {
            Image(uiImage: pin.withTintColor(DuoWidgetPalette.accentUIColor, renderingMode: .alwaysOriginal))
                .duoWidgetFullColor()
        } else {
            Image(systemName: "mappin.circle.fill")
                .font(.system(size: 26))
                .symbolRenderingMode(.palette).foregroundStyle(.white, DuoWidgetPalette.accent)
        }
    }
}

private struct PartnerLocationLockScreenView: View {
    let entry: PartnerLocationEntry

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Label(entry.connected ? entry.name : "Lokalizacja", systemImage: "mappin.and.ellipse")
                .font(.system(.subheadline, design: .rounded, weight: .bold))
                .lineLimit(1)
            if let point = entry.location {
                Text(point.label)
                    .font(.caption)
                    .lineLimit(1)
                HStack(spacing: 4) {
                    Text(point.date, format: .dateTime.day().month().hour().minute())
                        .monospacedDigit()
                        .fixedSize(horizontal: true, vertical: false)
                    if let detail = entry.detail {
                        Text("· \(detail)")
                    }
                }
                .font(.caption2)
                .lineLimit(1)
            } else {
                Text(entry.emptyMessage)
                    .font(.caption)
                    .lineLimit(2)
            }
        }
        .fontDesign(.rounded)
        .minimumScaleFactor(0.8)
        .foregroundStyle(.primary)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .containerBackground(for: .widget) { Color.clear }
        .privacySensitive()
        .widgetURL(URL(string: "com.belka.duonest://location/open"))
    }
}
