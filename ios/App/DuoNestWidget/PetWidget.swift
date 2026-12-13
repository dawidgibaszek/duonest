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
        .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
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
    var species: String? = nil
}

struct PetWidgetProvider: TimelineProvider {
    func placeholder(in context: Context) -> PetWidgetEntry {
        PetWidgetEntry(date: Date(), name: "Briar", mood: "Spokojny", sleeping: false,
                       room: .diningRoom, portrait: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (PetWidgetEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : currentEntry())
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<PetWidgetEntry>) -> Void) {
        if context.isPreview {
            completion(Timeline(entries: [placeholder(in: context)], policy: .never))
            return
        }
        // A portrait written by the app should be visible immediately. A delayed
        // timeline request must still check the server for newer partner activity.
        if let local = DoodleWidgetStore.shared.petSnapshot(),
           let update = local.localUpdateAt, (0...10).contains(Date().timeIntervalSince(update)),
           let details = local.details, (details.sleeping ? local.asleep : local.awake)?.matches(details) == true {
            completion(timeline(for: entry(for: local), interval: 15 * 60))
            return
        }
        Task {
            let success = await PetWidgetSync.refresh()
            completion(timeline(for: currentEntry(), interval: success ? 30 * 60 : 5 * 60))
        }
    }

    private func timeline(for entry: PetWidgetEntry, interval: TimeInterval) -> Timeline<PetWidgetEntry> {
        let policy: TimelineReloadPolicy = DoodleWidgetStore.shared.session()?.credential == nil
            ? .never : .after(entry.date.addingTimeInterval(interval))
        return Timeline(entries: [entry], policy: policy)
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
            portrait: details.flatMap { details in
                guard let pose, pose.matches(details) else { return nil }
                return UIImage(data: pose.image)
            },
            species: details?.species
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

        private enum CodingKeys: String, CodingKey { case pet, portrait }

        init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            // Only an explicit null clears the cached pet.
            pet = try values.decode(PetWidgetDetails?.self, forKey: .pet)
            portrait = try values.decodeIfPresent(Portrait.self, forKey: .portrait)
        }
    }

    static func refresh() async -> Bool {
        let store = DoodleWidgetStore.shared
        guard let session = store.session(), session.credential != nil else { return false }
        let previous = store.petSnapshot()
        let url = URL(string: "https://duonestapp.pl/api/widget/pet")!
        guard let data = await WidgetRead.shared.fetch(url, session: session), data.count <= 550_000,
              let body = try? JSONDecoder().decode(Response.self, from: data) else { return false }
        let pose = body.portrait.flatMap { portrait -> PetWidgetPose? in
            guard let details = body.pet, let image = UIImage(data: portrait.image),
                  image.cgImage?.width == PetWidgetConfig.portraitSize,
                  image.cgImage?.height == PetWidgetConfig.portraitSize else { return nil }
            return PetWidgetPose(key: portrait.key, animation: details.animation, image: portrait.image)
        }
        store.applyPetRefresh(body.pet, pose: pose, session: session, previous: previous)
        return true
    }
}

struct PetWidgetView: View {
    let entry: PetWidgetEntry
    @Environment(\.widgetRenderingMode) private var renderingMode
    @Environment(\.widgetFamily) private var family

    private var wide: Bool { family == .systemMedium }
    private var large: Bool { family == .systemLarge }

    var body: some View {
        Group {
            if entry.name.isEmpty {
                DuoWidgetEmptyState(icon: Image("PetDefaultAwake"), title: "Zwierzak DuoNest", message: "Otwórz DuoNest")
            } else {
                room
            }
        }
        .containerBackground(for: .widget) {
            if entry.name.isEmpty {
                DuoWidgetPalette.canvas
            } else {
                GeometryReader { geometry in
                    Image(entry.room.imageName)
                        .resizable()
                        .scaledToFill()
                        .frame(width: geometry.size.width, height: geometry.size.height)
                        .clipped()
                }
            }
        }
        .privacySensitive()
        .widgetURL(URL(string: "com.belka.duonest://pet/open"))
    }

    private var room: some View {
        GeometryReader { geometry in
            let size = geometry.size
            let inset: CGFloat = family == .systemSmall ? 8 : 16
            let portraitSide = wide ? min(size.width * 0.53, size.height * 0.9) : min(size.width, size.height) * 0.76
            ZStack(alignment: wide ? .leading : .topLeading) {
                portrait
                    .resizable()
                    .duoWidgetFullColor()
                    .scaledToFit()
                    .foregroundStyle(DuoWidgetPalette.ink)
                    .padding(entry.portrait == nil && (entry.species == "dog" || entry.species == "cat") ? portraitSide * 0.18 : 0)
                    .frame(width: portraitSide, height: portraitSide)
                    .padding(.trailing, wide ? inset : 0)
                    .padding(.bottom, min(size.width, size.height) * 0.03)
                    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: wide ? .bottomTrailing : .bottom)
                    .accessibilityHidden(true)

                if renderingMode == .fullColor {
                    Color(uiColor: UIColor(hex: "#25203D"))
                        .opacity(entry.sleeping ? 0.64 : 0)
                        .animation(nil, value: entry.sleeping)
                        .accessibilityHidden(true)
                }

                status
                    .frame(maxWidth: wide ? max(1, size.width - portraitSide - 3 * inset) : nil, alignment: .leading)
                    .padding(inset)
            }
        }
        .clipped()
        .contentTransition(.identity)
    }

    private var status: some View {
        VStack(alignment: .leading, spacing: 3) {
            if family != .systemSmall {
                Text(entry.name)
                    .font(.system(size: large ? 20 : 16, weight: .bold, design: .rounded))
            }
            Label {
                Text(entry.mood)
            } icon: {
                Image(systemName: entry.sleeping ? "moon.fill" : "leaf")
                    .foregroundStyle(DuoWidgetPalette.ink)
            }
            .font(.system(size: large ? 14 : 12, weight: .semibold, design: .rounded))
        }
        .lineLimit(1)
        .minimumScaleFactor(0.75)
        .foregroundStyle(DuoWidgetPalette.accent)
        .padding(.horizontal, family == .systemSmall ? 8 : 12)
        .padding(.vertical, family == .systemSmall ? 5 : 8)
        .background {
            if renderingMode == .fullColor {
                RoundedRectangle(cornerRadius: 14, style: .continuous).fill(DuoWidgetPalette.canvas)
            }
        }
        .overlay {
            if renderingMode == .fullColor {
                RoundedRectangle(cornerRadius: 14, style: .continuous).strokeBorder(DuoWidgetPalette.line)
            }
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(entry.name) · \(entry.mood)")
    }

    private var portrait: Image {
        if let portrait = entry.portrait { return Image(uiImage: portrait) }
        // The bundled portrait is a rabbit. Never show it for another species
        // while waiting for the matching wardrobe image.
        if entry.species == "cat" { return Image(systemName: "cat.fill") }
        if entry.species == "dog" { return Image(systemName: "dog.fill") }
        return Image(entry.sleeping ? "PetDefaultSleep" : "PetDefaultAwake")
    }
}
