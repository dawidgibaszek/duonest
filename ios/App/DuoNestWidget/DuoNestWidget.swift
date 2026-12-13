import SwiftUI
import WidgetKit

@main
struct DuoNestWidgetBundle: WidgetBundle {
    var body: some Widget {
        DoodleWidget()
        PartnerLocationWidget()
        DoodleLockScreenWidget()
        PartnerLocationLockScreenWidget()
        PetWidget()
    }
}

struct DoodleWidget: Widget {
    var body: some WidgetConfiguration {
        if #available(iOSApplicationExtension 26.0, *) {
            return configuration.pushHandler(DoodleWidgetPushHandler.self)
        } else {
            return configuration
        }
    }

    private var configuration: some WidgetConfiguration {
        StaticConfiguration(kind: DoodleWidgetConfig.kind, provider: DoodleProvider()) { entry in
            DoodleWidgetView(entry: entry)
        }
        .configurationDisplayName("Rysunek dla Ciebie")
        .description("Ostatni zapisany rysunek od drugiej osoby")
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
        .contentMarginsDisabled()
    }
}

struct DoodleLockScreenWidget: Widget {
    var body: some WidgetConfiguration {
        if #available(iOSApplicationExtension 26.0, *) {
            return configuration.pushHandler(DoodleWidgetPushHandler.self)
        } else {
            return configuration
        }
    }

    private var configuration: some WidgetConfiguration {
        StaticConfiguration(kind: DoodleWidgetConfig.lockScreenKind, provider: DoodleProvider(monochrome: true)) { entry in
            DoodleLockScreenView(entry: entry)
        }
        .configurationDisplayName("Rysunek na blokadzie")
        .description("Ostatni zapisany rysunek w kolorze ekranu blokady.")
        .supportedFamilies([.accessoryCircular, .accessoryRectangular])
    }
}

/// pushCore.ts sends a WidgetKit push to this token when the partner saves a doodle,
/// which reloads the timeline even when the app is not running.
@available(iOSApplicationExtension 26.0, *)
struct DoodleWidgetPushHandler: WidgetPushHandler {
    func pushTokenDidChange(_ pushInfo: WidgetPushInfo, widgets: [WidgetInfo]) {
        #if DEBUG
        let environment = "development"
        #else
        let environment = "production"
        #endif
        let token = pushInfo.token.map { String(format: "%02x", $0) }.joined()
        DoodleWidgetStore.shared.setPushToken(DoodleWidgetPushToken(token: token, environment: environment))
    }
}

struct DoodleEntry: TimelineEntry {
    let date: Date
    let connected: Bool
    let authorName: String
    let image: UIImage?

    var imageLabel: String { authorName.isEmpty ? "Zapisany rysunek" : "Rysunek · \(authorName)" }
}

struct DoodleProvider: TimelineProvider {
    private static let refreshInterval: TimeInterval = 15 * 60
    var monochrome = false

    func placeholder(in context: Context) -> DoodleEntry {
        DoodleEntry(date: Date(), connected: true, authorName: "", image: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (DoodleEntry) -> Void) {
        if context.isPreview {
            let points = [0.50, 0.70, 0.31, 0.51, 0.26, 0.39, 0.33, 0.30, 0.41, 0.30, 0.50, 0.39,
                          0.58, 0.30, 0.67, 0.30, 0.74, 0.39, 0.70, 0.50, 0.50, 0.70]
            let example = DoodleStroke(json: ["points": points, "color": "#D26387", "width": 9])
            let image = example.flatMap { DoodleRenderer.image(strokes: [$0], size: context.displaySize, monochrome: monochrome) }
            completion(DoodleEntry(date: Date(), connected: true, authorName: "", image: image))
        } else {
            completion(entry(at: Date(), size: context.displaySize))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<DoodleEntry>) -> Void) {
        guard !context.isPreview else {
            getSnapshot(in: context) { completion(Timeline(entries: [$0], policy: .never)) }
            return
        }
        Task {
            let success = await DoodleWidgetSync.refresh() != nil
            let now = Date()
            let policy: TimelineReloadPolicy = DoodleWidgetStore.shared.session()?.credential == nil
                ? .never : .after(now.addingTimeInterval(success ? Self.refreshInterval : 5 * 60))
            completion(Timeline(entries: [entry(at: now, size: context.displaySize)], policy: policy))
        }
    }

    private func entry(at date: Date, size: CGSize) -> DoodleEntry {
        let (connected, doodle) = DoodleWidgetStore.shared.doodleSnapshot()
        let strokes = doodle?.strokes ?? []
        return DoodleEntry(
            date: date,
            connected: connected,
            authorName: doodle?.authorName ?? "",
            image: strokes.isEmpty ? nil : DoodleRenderer.image(strokes: strokes, size: size, monochrome: monochrome)
        )
    }
}

enum DuoWidgetPalette {
    static let accentUIColor = UIColor(hex: "#24221F")
    static let ink = Color(uiColor: accentUIColor)
    static let muted = Color(uiColor: UIColor(hex: "#6D5E67"))
    static let line = Color(uiColor: UIColor(hex: "#E9D4DF"))
    static let canvas = Color(uiColor: UIColor(hex: "#FFF1F7"))
    static let cream = Color(uiColor: UIColor(hex: "#FCE1EE"))
    static let accent = Color(uiColor: accentUIColor)
}

struct DuoWidgetEmptyState: View {
    let icon: Image
    let title: String
    let message: String
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.widgetFamily) private var family

    private var large: Bool { family == .systemLarge }
    private var wide: Bool { family == .systemMedium }

    var body: some View {
        let layout = wide ? AnyLayout(HStackLayout(spacing: 16)) : AnyLayout(VStackLayout(spacing: large ? 16 : 9))
        layout {
            icon.resizable()
                .scaledToFit()
                .frame(width: large ? 34 : 24, height: large ? 34 : 24)
                .foregroundStyle(DuoWidgetPalette.ink)
                .padding(large ? 18 : 11)
                .background {
                    if renderingMode == .fullColor { Circle().fill(DuoWidgetPalette.cream) }
                }
                .accessibilityHidden(true)
            VStack(alignment: wide ? .leading : .center, spacing: 4) {
                Text(title)
                    .font(.system(size: large ? 21 : 16, weight: .bold, design: .rounded))
                    .foregroundStyle(DuoWidgetPalette.ink)
                    .lineLimit(2)
                Text(message)
                    .font(.system(size: large ? 15 : 12, weight: .medium, design: .rounded))
                    .foregroundStyle(DuoWidgetPalette.muted)
                    .lineLimit(3)
            }
            .multilineTextAlignment(wide ? .leading : .center)
            .minimumScaleFactor(0.8)
        }
        .padding(large ? 20 : 12)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
    }
}

extension Image {
    @ViewBuilder
    func duoWidgetFullColor() -> some View {
        if #available(iOSApplicationExtension 18.0, *) {
            widgetAccentedRenderingMode(.fullColor)
        } else {
            self
        }
    }
}

struct DoodleWidgetView: View {
    let entry: DoodleEntry
    @Environment(\.widgetFamily) private var family

    var body: some View {
        Group {
            if let image = entry.image {
                Image(uiImage: image)
                    .resizable()
                    .duoWidgetFullColor()
                    .scaledToFit()
                    .padding(family == .systemSmall ? 10 : 14)
                    .accessibilityLabel(entry.imageLabel)
            } else {
                DuoWidgetEmptyState(icon: Image(systemName: "paintbrush.pointed"), title: "Rysunek dla Ciebie",
                                    message: entry.connected ? "Tu pojawi się rysunek od drugiej osoby" : "Otwórz DuoNest")
            }
        }
        .containerBackground(for: .widget) { entry.image == nil ? DuoWidgetPalette.canvas : Color.white }
        .privacySensitive()
        .widgetURL(URL(string: "com.belka.duonest://doodle/open"))
    }
}

private struct DoodleLockScreenView: View {
    let entry: DoodleEntry
    @Environment(\.widgetFamily) private var family

    private var circular: Bool { family == .accessoryCircular }
    private var emptyLabel: String { entry.connected ? "Brak rysunku" : "Otwórz DuoNest" }

    var body: some View {
        ZStack {
            if circular { AccessoryWidgetBackground() }
            if let image = entry.image {
                Image(uiImage: image)
                    .renderingMode(.template)
                    .resizable()
                    .scaledToFit()
                    .padding(circular ? 10 : 4)
                    .accessibilityLabel(entry.imageLabel)
            } else if circular {
                Image(systemName: "paintbrush.pointed")
                    .font(.system(size: 19, weight: .medium))
                    .accessibilityLabel(emptyLabel)
            } else {
                Label(emptyLabel, systemImage: "paintbrush.pointed")
                    .font(.system(.caption, design: .rounded, weight: .semibold))
                    .lineLimit(2)
                    .minimumScaleFactor(0.8)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(.primary)
        .containerBackground(for: .widget) { Color.clear }
        .privacySensitive()
        .widgetURL(URL(string: "com.belka.duonest://doodle/open"))
    }
}
