import SwiftUI
import WidgetKit

struct PetWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: PetWidgetConfig.kind, provider: PetWidgetProvider()) { entry in
            PetWidgetView(entry: entry)
        }
        .configurationDisplayName("Zwierzak DuoNest")
        .description("Aktualny wygląd, miejsce i stan zwierzaka.")
        .supportedFamilies([.systemSmall])
        .contentMarginsDisabled()
    }
}

struct PetWidgetEntry: TimelineEntry {
    let date: Date
    let name: String
    let mood: String
    let sleeping: Bool
    let room: PetWidgetRoom
    let poseKey: String
    let portrait: UIImage?
}

struct PetWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> PetWidgetEntry {
        PetWidgetEntry(date: Date(), name: "Briar", mood: "Spokojny", sleeping: false,
                       room: .diningRoom, poseKey: "", portrait: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (PetWidgetEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : currentEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PetWidgetEntry>) -> Void) {
        completion(Timeline(entries: [currentEntry()], policy: .never))
    }

    private func currentEntry() -> PetWidgetEntry {
        let state = DoodleWidgetStore.shared.petSnapshot()
        let details = state?.details
        let sleeping = details?.sleeping ?? false
        let pose = sleeping ? state?.asleep ?? state?.awake : state?.awake
        return PetWidgetEntry(
            date: Date(),
            name: details?.name ?? "",
            mood: details?.mood ?? "Otwórz DuoNest",
            sleeping: sleeping,
            room: sleeping ? .bedroom : details?.room ?? .diningRoom,
            poseKey: pose?.key ?? "",
            portrait: details == nil ? nil : pose.flatMap { UIImage(data: $0.image) }
        )
    }
}

struct PetWidgetView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let entry: PetWidgetEntry

    var body: some View {
        ZStack(alignment: .topLeading) {
            GeometryReader { geometry in
                let side = min(geometry.size.width, geometry.size.height)
                portrait
                    .resizable()
                    .scaledToFit()
                    .frame(width: side * 0.79, height: side * 0.79)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                    .padding(.bottom, side * 0.03)
                    .id(entry.poseKey)
                    .transition(.opacity)
            }
            .accessibilityHidden(true)

            if entry.sleeping {
                Color(uiColor: UIColor(hex: "#25203D")).opacity(0.64)
                    .accessibilityHidden(true)
            }

            Label {
                Text(entry.mood)
            } icon: {
                Image(systemName: entry.sleeping ? "moon.fill" : "leaf")
                    .foregroundStyle(entry.sleeping ? DuoWidgetPalette.accent : Color(uiColor: UIColor(hex: "#246B54")))
            }
                .font(.system(size: 11, weight: .bold))
                .lineLimit(1)
                .minimumScaleFactor(0.75)
                .foregroundStyle(DuoWidgetPalette.accent)
                .padding(.horizontal, 8)
                .padding(.vertical, 5)
                .background(DuoWidgetPalette.cream, in: Capsule())
                .overlay { Capsule().strokeBorder(DuoWidgetPalette.line) }
                .padding(8)
                .accessibilityLabel(entry.name.isEmpty ? entry.mood : "\(entry.name) · \(entry.mood)")
        }
        .clipped()
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.25), value: entry.poseKey)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.25), value: entry.sleeping)
        .containerBackground(for: .widget) {
            GeometryReader { geometry in
                Image(entry.room.imageName)
                    .resizable()
                    .scaledToFill()
                    .frame(width: geometry.size.width, height: geometry.size.height)
                    .clipped()
            }
        }
        .privacySensitive()
        .widgetURL(URL(string: "com.belka.duonest://pet/open"))
    }

    private var portrait: Image {
        if let portrait = entry.portrait { return Image(uiImage: portrait) }
        return Image(entry.sleeping ? "PetDefaultSleep" : "PetDefaultAwake")
    }
}
