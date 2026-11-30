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
    var room: PetWidgetRoom?

    init?(json: [String: Any]) {
        guard let name = json["name"] as? String, let mood = json["mood"] as? String,
              let animation = json["animation"] as? Int, (0...260).contains(animation),
              let sleeping = json["sleeping"] as? Bool else { return nil }
        self.name = name
        self.mood = mood
        self.animation = animation
        self.sleeping = sleeping
        room = (json["room"] as? String).flatMap(PetWidgetRoom.init(rawValue:))
    }
}

struct PetWidgetPose: Codable, Equatable {
    let key: String
    let animation: Int
    let image: Data
}

struct PetWidgetState: Codable {
    var details: PetWidgetDetails?
    var awake: PetWidgetPose?
    var asleep: PetWidgetPose?
}
