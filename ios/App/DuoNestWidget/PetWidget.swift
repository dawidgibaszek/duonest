import SwiftUI
import WidgetKit

struct PetWidget: Widget {
    var body: some WidgetConfiguration {
        if #available(iOSApplicationExtension 26.0, *) {
            return configuration.pushHandler(DoodleWidgetPushHandler.self)
        } else { return configuration }
    }

    private var configuration: some WidgetConfiguration {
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
    let portrait: UIImage?
}

struct PetWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> PetWidgetEntry {
        PetWidgetEntry(date: Date(), name: "Briar", mood: "Spokojny", sleeping: false,
                       room: .diningRoom, portrait: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (PetWidgetEntry) -> Void) {
        let entry = currentEntry()
        completion(context.isPreview && entry.portrait == nil ? placeholder(in: context) : entry)
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PetWidgetEntry>) -> Void) {
        if let local = DoodleWidgetStore.shared.consumeLocalPetUpdate() {
            completion(timeline(for: entry(for: local)))
            return
        }
        Task {
            await PetWidgetSync.refresh()
            completion(timeline(for: currentEntry()))
        }
    }

    private func timeline(for entry: PetWidgetEntry) -> Timeline<PetWidgetEntry> {
        Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(30 * 60)))
    }

    private func currentEntry() -> PetWidgetEntry {
        entry(for: DoodleWidgetStore.shared.petSnapshot())
    }

    private func entry(for state: PetWidgetState?) -> PetWidgetEntry {
        let details = state?.details
        let sleeping = details?.sleeping ?? false
        let pose = sleeping ? state?.asleep : state?.awake
        return PetWidgetEntry(
            date: Date(),
            name: details?.name ?? "",
            mood: details?.mood ?? "Otwórz DuoNest",
            sleeping: sleeping,
            room: sleeping ? .bedroom : details?.room ?? .diningRoom,
            portrait: pose.flatMap { UIImage(data: $0.image) }
        )
    }
}

private enum PetWidgetSync {
    private struct Response: Decodable {
        struct Portrait: Decodable {
            let key: String
            let image: Data
        }
        let pet: PetWidgetDetails?
        let portrait: Portrait?
    }

    static func refresh() async {
        let store = DoodleWidgetStore.shared
        guard let session = store.session(), let credential = session.credential else { return }
        let previous = store.petSnapshot()
        var request = URLRequest(url: URL(string: "https://duonestapp.pl/api/widget/pet")!,
                                 cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        do {
            let (data, response) = try await URLSession.shared.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode
            if status == 401 || status == 403 || status == 426 {
                store.invalidateReadAccess(session)
                return
            }
            guard status == 200, data.count <= 550_000 else { return }
            let body = try JSONDecoder().decode(Response.self, from: data)
            let pose = body.portrait.flatMap { portrait -> PetWidgetPose? in
                guard let details = body.pet, let image = UIImage(data: portrait.image),
                      image.cgImage?.width == PetWidgetConfig.portraitSize,
                      image.cgImage?.height == PetWidgetConfig.portraitSize else { return nil }
                return PetWidgetPose(key: portrait.key, animation: details.animation, image: portrait.image)
            }
            store.applyPetRefresh(body.pet, pose: pose, session: session, previous: previous)
        } catch { return }
    }
}

struct PetWidgetView: View {
    let entry: PetWidgetEntry
    @Environment(\.widgetRenderingMode) private var renderingMode

    var body: some View {
        ZStack(alignment: .topLeading) {
            GeometryReader { geometry in
                let side = min(geometry.size.width, geometry.size.height)
                portrait
                    .resizable()
                    .duoWidgetFullColor()
                    .scaledToFit()
                    .frame(width: side * 0.79, height: side * 0.79)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
                    .padding(.bottom, side * 0.03)
            }
            .accessibilityHidden(true)

            if renderingMode == .fullColor {
                Color(uiColor: UIColor(hex: "#25203D"))
                    .opacity(entry.sleeping ? 0.64 : 0)
                    .animation(nil, value: entry.sleeping)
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
                .background {
                    if renderingMode == .fullColor {
                        Capsule().fill(DuoWidgetPalette.cream)
                    }
                }
                .overlay {
                    if renderingMode == .fullColor {
                        Capsule().strokeBorder(DuoWidgetPalette.line)
                    }
                }
                .padding(8)
                .accessibilityLabel(entry.name.isEmpty ? entry.mood : "\(entry.name) · \(entry.mood)")
        }
        .clipped()
        .contentTransition(.identity)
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
