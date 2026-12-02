import SwiftUI
import WidgetKit

@main
struct DuoNestWidgetBundle: WidgetBundle {
    var body: some Widget {
        DoodleWidget()
        PartnerLocationWidget()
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
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled()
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
}

struct DoodleProvider: TimelineProvider {
    private static let refreshInterval: TimeInterval = 15 * 60
    func placeholder(in context: Context) -> DoodleEntry {
        DoodleEntry(date: Date(), connected: true, authorName: "", image: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (DoodleEntry) -> Void) {
        if context.isPreview {
            let points = [0.50, 0.70, 0.31, 0.51, 0.26, 0.39, 0.33, 0.30, 0.41, 0.30, 0.50, 0.39,
                          0.58, 0.30, 0.67, 0.30, 0.74, 0.39, 0.70, 0.50, 0.50, 0.70]
            let example = DoodleStroke(json: ["points": points, "color": "#D26387", "width": 9])
            let image = example.flatMap { DoodleRenderer.image(strokes: [$0], size: context.displaySize) }
            completion(DoodleEntry(date: Date(), connected: true, authorName: "", image: image))
        } else {
            completion(entry(at: Date(), size: context.displaySize))
        }
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<DoodleEntry>) -> Void) {
        Task {
            _ = await DoodleWidgetSync.refresh()
            let now = Date()
            completion(Timeline(entries: [entry(at: now, size: context.displaySize)], policy: .after(now.addingTimeInterval(Self.refreshInterval))))
        }
    }

    private func entry(at date: Date, size: CGSize) -> DoodleEntry {
        let (connected, doodle) = DoodleWidgetStore.shared.doodleSnapshot()
        let strokes = doodle?.strokes ?? []
        return DoodleEntry(
            date: date,
            connected: connected,
            authorName: doodle?.authorName ?? "",
            image: strokes.isEmpty ? nil : DoodleRenderer.image(strokes: strokes, size: size)
        )
    }
}

enum DuoWidgetPalette {
    static let ink = Color(uiColor: UIColor(hex: "#382B30"))
    static let muted = Color(uiColor: UIColor(hex: "#6D5E67"))
    static let line = Color(uiColor: UIColor(hex: "#E9D4DF"))
    static let canvas = Color(uiColor: UIColor(hex: "#FFF1F7"))
    static let cream = Color(uiColor: UIColor(hex: "#FCE1EE"))
    static let accentUIColor = UIColor(hex: "#783B60")
    static let accent = Color(uiColor: accentUIColor)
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
    @Environment(\.widgetRenderingMode) private var renderingMode

    private var emptyLabel: String {
        entry.connected ? "Tu pojawi się rysunek od drugiej osoby" : "Otwórz DuoNest, aby zobaczyć rysunek"
    }

    var body: some View {
        Group {
            if let image = entry.image {
                GeometryReader { tile in
                    Image(uiImage: image)
                        .resizable()
                        .duoWidgetFullColor()
                        .scaledToFill()
                        .frame(width: tile.size.width, height: tile.size.height)
                        .clipped()
                }
                    .accessibilityLabel(entry.authorName.isEmpty ? "Zapisany rysunek" : "Rysunek · \(entry.authorName)")
            } else {
                VStack(alignment: .leading, spacing: 7) {
                    Text("Rysunek dla Ciebie")
                        .font(.system(size: 15, weight: .bold))
                        .foregroundStyle(DuoWidgetPalette.ink)
                        .lineLimit(1)
                        .minimumScaleFactor(0.75)
                    HStack(spacing: 7) {
                        Image(systemName: "paintbrush.pointed")
                            .foregroundStyle(DuoWidgetPalette.accent)
                            .accessibilityHidden(true)
                        Text(emptyLabel)
                            .font(.system(size: 11))
                            .foregroundStyle(DuoWidgetPalette.muted)
                            .lineLimit(3)
                    }
                    .padding(8)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .background {
                        if renderingMode == .fullColor {
                            RoundedRectangle(cornerRadius: 14).fill(DuoWidgetPalette.cream)
                        }
                    }
                }
                .padding(12)
            }
        }
        .containerBackground(for: .widget) { Color.white }
        .privacySensitive()
        .widgetURL(URL(string: "com.belka.duonest://doodle/open"))
    }
}
