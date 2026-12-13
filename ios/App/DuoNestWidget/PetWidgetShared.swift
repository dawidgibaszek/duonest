import Foundation

enum PetWidgetConfig {
    static let kind = "DuoPetWidget"
    static let sleepAnimation = 20
    static let portraitSize = 384
}

enum PetWidgetRoom: String, Codable {
    case diningRoom = "dining-room"
    case bathroom
    case bedroom
    case gameRoom = "game-room"

    var imageName: String {
        switch self {
        case .diningRoom: return "PetRoomDining"
        case .bathroom: return "PetRoomBathroom"
        case .bedroom: return "PetRoomBedroom"
        case .gameRoom: return "PetRoomGame"
        }
    }
}

struct PetWidgetDetails: Codable, Equatable {
    let name: String
    let mood: String
    let animation: Int
    let sleeping: Bool
    let species: String?
    let revision: Int?
    var room: PetWidgetRoom?

    init?(json: [String: Any]) {
        guard let name = json["name"] as? String, let mood = json["mood"] as? String,
              let animation = json["animation"] as? Int, (0...260).contains(animation),
              let sleeping = json["sleeping"] as? Bool else { return nil }
        self.name = name
        self.mood = mood
        self.animation = animation
        self.sleeping = sleeping
        species = json["species"] as? String
        revision = json["revision"] as? Int
        room = (json["room"] as? String).flatMap(PetWidgetRoom.init(rawValue:))
    }
}

struct PetWidgetPose: Codable, Equatable {
    let key: String
    let animation: Int
    let image: Data
    var fromScreen: Bool? = nil

    private var appearance: (species: String, revision: Int)? {
        if key.hasPrefix("remote:") {
            let parts = key.split(separator: ":")
            guard (4...5).contains(parts.count), let revision = Int(parts[2]) else { return nil }
            return (String(parts[1]), revision)
        }
        guard let fields = (try? JSONSerialization.jsonObject(with: Data(key.utf8))) as? [Any],
              fields.count > 3, let species = fields[2] as? String, let revision = fields[3] as? Int else { return nil }
        return (species, revision)
    }

    var wardrobeRevision: Int? { appearance?.revision }

    func matches(_ details: PetWidgetDetails) -> Bool {
        guard let species = details.species, let revision = details.revision else { return true }
        guard let appearance else { return false }
        return species == appearance.species && revision == appearance.revision
    }
}

struct PetWidgetState: Codable, Equatable {
    var details: PetWidgetDetails?
    var awake: PetWidgetPose?
    var asleep: PetWidgetPose?
    var localUpdateAt: Date?
}
