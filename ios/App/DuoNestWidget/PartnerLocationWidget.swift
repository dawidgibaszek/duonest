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
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled()
    }
}

struct PartnerLocationEntry: TimelineEntry {
    let date: Date
    let connected: Bool
    let name: String
    let location: PartnerLocation?
    let map: UIImage?
    var locationStatus: String? = nil
}

struct PartnerLocationProvider: TimelineProvider {
    func placeholder(in context: Context) -> PartnerLocationEntry {
        PartnerLocationEntry(date: Date(), connected: true, name: "Druga osoba", location: nil, map: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (PartnerLocationEntry) -> Void) {
        if context.isPreview {
            let now = Date()
            let example = PartnerLocation(latitude: 50.07, longitude: 19.94, accuracy: 18,
                                          captured_at: now.addingTimeInterval(-120).timeIntervalSince1970 * 1000,
                                          expires_at: nil,
                                          address: ["street": "ul. Długa", "number": "12", "city": "Kraków"])
            completion(PartnerLocationEntry(date: now, connected: true, name: "Druga osoba", location: example, map: nil))
        } else {
            completion(entry(state: DoodleWidgetStore.shared.state()))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PartnerLocationEntry>) -> Void) {
        Task {
            let store = DoodleWidgetStore.shared
            let state: DoodleWidgetState
            if let prepared = store.takePreparedLocation() { state = prepared }
            else { state = await LocationWidgetSync.refresh() ?? store.state() }
            let original = entry(state: state)
            let snapshotImage = await snapshot(original.location, context: context)
            let current = entry(state: DoodleWidgetStore.shared.state())
            let image = current.location?.captured_at == original.location?.captured_at &&
                current.location?.latitude == original.location?.latitude &&
                current.location?.longitude == original.location?.longitude ? snapshotImage : nil
            let ready = PartnerLocationEntry(date: current.date, connected: current.connected, name: current.name,
                                             location: current.location, map: image, locationStatus: current.locationStatus)
            var entries = [ready]
            // Remove the last fix even if the next network request is delayed or offline.
            if let expires = current.location?.expires, expires > current.date {
                entries.append(PartnerLocationEntry(date: expires, connected: current.connected, name: current.name, location: nil, map: nil, locationStatus: "unavailable"))
            }
            completion(Timeline(entries: entries, policy: .after(Date().addingTimeInterval(30 * 60))))
        }
    }

    private func entry(state: DoodleWidgetState) -> PartnerLocationEntry {
        let connected = DoodleWidgetStore.shared.session() != nil
        let location = connected && (state.location?.expires ?? .distantPast) > Date() ? state.location : nil
        return PartnerLocationEntry(date: Date(), connected: connected,
                                    name: state.partnerName.isEmpty ? "Druga osoba" : state.partnerName, location: location, map: nil, locationStatus: state.locationStatus)
    }

    private func snapshot(_ location: PartnerLocation?, context: Context) async -> UIImage? {
        guard let location else { return nil }
        let options = MKMapSnapshotter.Options()
        options.region = MKCoordinateRegion(center: CLLocationCoordinate2D(latitude: location.latitude, longitude: location.longitude),
                                            latitudinalMeters: 1500, longitudinalMeters: 1500)
        options.size = CGSize(width: max(64, context.displaySize.width - 24), height: max(45, context.displaySize.height * 0.46))
        let store = DoodleWidgetStore.shared
        if let image = store.cachedMap(for: location, size: options.size) { return image }
        options.scale = 2
        options.traitCollection = UITraitCollection(userInterfaceStyle: .light)
        options.pointOfInterestFilter = .excludingAll
        guard let image = try? await MKMapSnapshotter(options: options).start().image else { return nil }
        store.saveMap(image, for: location, size: options.size)
        return image
    }
}

struct PartnerLocationWidgetView: View {
    let entry: PartnerLocationEntry
    @Environment(\.widgetRenderingMode) private var renderingMode

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Label(entry.name, systemImage: "mappin")
                .font(.system(size: 15, weight: .bold))
                .foregroundStyle(DuoWidgetPalette.ink)
                .lineLimit(1)
                .minimumScaleFactor(0.75)
            if let point = entry.location {
                map
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityHidden(true)
                Text(point.label)
                    .font(.system(size: 12, weight: .medium))
                    .foregroundStyle(DuoWidgetPalette.ink)
                    .lineLimit(2)
                Text("Odczyt: \(point.date.formatted(date: .numeric, time: .shortened))")
                    .font(.system(size: 10))
                    .foregroundStyle(DuoWidgetPalette.muted)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            } else {
                Text(emptyMessage)
                    .font(.system(size: 12))
                    .foregroundStyle(DuoWidgetPalette.muted)
                    .lineLimit(3)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: entry.location == nil ? .leading : .topLeading)
        .padding(12)
        .containerBackground(for: .widget) { Color.white }
        .privacySensitive()
        .widgetURL(URL(string: "com.belka.duonest://location/open"))
    }

    private var emptyMessage: String {
        if !entry.connected { return "Otwórz DuoNest, aby połączyć widget" }
        switch entry.locationStatus {
        case "unavailable": return "Brak udostępnionej pozycji"
        case "failed": return "Nie udało się odświeżyć pozycji"
        default: return "Otwórz DuoNest, aby odświeżyć pozycję"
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
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay {
            if renderingMode == .fullColor {
                RoundedRectangle(cornerRadius: 12).strokeBorder(DuoWidgetPalette.line)
            }
        }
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
