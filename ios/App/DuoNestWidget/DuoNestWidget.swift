import SwiftUI
import WidgetKit

@main
struct DuoNestWidgetBundle: WidgetBundle {
    var body: some Widget {
        DoodleWidget()
        PartnerLocationWidget()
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
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge, .accessoryInline, .accessoryCircular, .accessoryRectangular])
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
        completion(entry(at: Date()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<DoodleEntry>) -> Void) {
        Task {
            _ = await DoodleWidgetSync.refresh()
            let now = Date()
            completion(Timeline(entries: [entry(at: now)], policy: .after(now.addingTimeInterval(Self.refreshInterval))))
        }
    }

    private func entry(at date: Date) -> DoodleEntry {
        let (connected, doodle) = DoodleWidgetStore.shared.doodleSnapshot()
        let strokes = doodle?.strokes ?? []
        return DoodleEntry(
            date: date,
            connected: connected,
            authorName: doodle?.authorName ?? "",
            image: strokes.isEmpty ? nil : DoodleRenderer.image(strokes: strokes)
        )
    }
}

private enum DuoColor {
    static let ink = Color(red: 0x1c / 255, green: 0x1b / 255, blue: 0x19 / 255)
    static let muted = Color(red: 0x6b / 255, green: 0x6e / 255, blue: 0x75 / 255)
    static let line = Color(red: 0xec / 255, green: 0xee / 255, blue: 0xf1 / 255)
    static let soft = Color(red: 0xf2 / 255, green: 0xf3 / 255, blue: 0xf5 / 255)
}

struct DoodleWidgetView: View {
    @Environment(\.widgetFamily) private var family
    let entry: DoodleEntry

    private var emptyLabel: String {
        entry.connected ? "Tu pojawi się rysunek od drugiej osoby" : "Otwórz DuoNest, aby zobaczyć rysunek"
    }

    var body: some View {
        switch family {
        case .accessoryInline:
            Label(entry.authorName.isEmpty ? "Rysunek dla Ciebie" : "Rysunek · \(entry.authorName)", systemImage: "paintbrush")
        case .systemSmall, .accessoryCircular, .accessoryRectangular:
            Group {
                if let image = entry.image {
                    Image(uiImage: image).resizable().scaledToFit()
                } else {
                    Image(systemName: "paintbrush.pointed")
                }
            }
            .accessibilityLabel(entry.image == nil ? emptyLabel : "Rysunek dla Ciebie")
            .containerBackground(for: .widget) { Color.white }
        default:
            fullBoard
        }
    }

    private var fullBoard: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                Text("Rysunek dla Ciebie")
                    .font(.system(size: 20, weight: .semibold, design: .serif))
                    .foregroundColor(DuoColor.ink)
                    .lineLimit(1)
                Spacer(minLength: 0)
                if entry.image != nil, !entry.authorName.isEmpty {
                    Text(entry.authorName)
                        .font(.system(size: 13))
                        .foregroundColor(DuoColor.muted)
                        .lineLimit(1)
                }
            }
            .frame(height: 28)

            if let image = entry.image {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .padding(8)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .overlay(RoundedRectangle(cornerRadius: 24, style: .continuous).strokeBorder(DuoColor.line, lineWidth: 1))
            } else {
                VStack(spacing: 10) {
                    Image(systemName: "paintbrush.pointed")
                        .font(.system(size: 24))
                        .foregroundColor(DuoColor.ink)
                    Text(emptyLabel)
                        .font(.system(size: 14))
                        .foregroundColor(DuoColor.muted)
                        .multilineTextAlignment(.center)
                        .lineLimit(2)
                }
                .padding(12)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(RoundedRectangle(cornerRadius: 24, style: .continuous).fill(DuoColor.soft))
            }
        }
        .environment(\.colorScheme, .light)
        .containerBackground(Color.white, for: .widget)
    }
}
