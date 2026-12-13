import Darwin
import Foundation
import UIKit
import WidgetKit

// Compiled into both the app and the DuoNestWidget extension; they share state through the App Group.

enum DoodleWidgetConfig {
    static let appGroup = "group.com.belka.duonest"
    static let kind = "DuoDoodleWidget"
    static let lockScreenKind = "DuoDoodleLockScreenWidget"
    static let kinds = [kind, lockScreenKind]
}

/// One saved stroke with normalized x,y pairs in 0...1 (same shape as DuoDoodleStroke).
struct DoodleStroke: Codable, Equatable {
    var points: [Double]
    var color: String
    var width: Double
    var isEraser: Bool

    /// Mirrors normalizeStroke() in useRealtimeSync.ts.
    init?(json: Any?) {
        guard let raw = json as? [String: Any],
              let rawPoints = raw["points"] as? [Any],
              let color = raw["color"] as? String,
              let width = ((raw["width"] ?? raw["size"]) as? NSNumber)?.doubleValue else { return nil }
        guard rawPoints.count >= 2, rawPoints.count <= 100_000, rawPoints.count % 2 == 0,
              color.range(of: "^#[0-9a-fA-F]{6}$", options: .regularExpression) != nil,
              width.isFinite, width > 0, width <= 100 else { return nil }
        var points: [Double] = []
        points.reserveCapacity(rawPoints.count)
        for value in rawPoints {
            guard let number = (value as? NSNumber)?.doubleValue, number.isFinite, number >= 0, number <= 1 else { return nil }
            points.append(number)
        }
        self.points = points
        self.color = color
        self.width = width
        self.isEraser = (raw["isEraser"] as? Bool) == true
    }
}

struct DoodleWidgetDoodle: Codable, Equatable {
    var id: String
    var updatedAt: String
    var authorName: String
    var strokes: [DoodleStroke]

    /// Accepts the saved drawing payload shared by the web app and widget endpoint.
    init?(json: [String: Any]?) {
        guard let json else { return nil }
        id = json["id"] as? String ?? ""
        updatedAt = json["updated_at"] as? String ?? ""
        authorName = json["author_name"] as? String ?? ""
        strokes = (json["strokes"] as? [Any] ?? []).compactMap { DoodleStroke(json: $0) }
    }

    func belongsToPartner(of session: DoodleWidgetSession) -> Bool {
        // Daily IDs carry the nest and author even in the compact widget response.
        let parts = id.split(separator: "~", omittingEmptySubsequences: false)
        return parts.count == 3 && parts[0] == session.partnershipId &&
            parts[1].range(of: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$", options: .regularExpression) != nil &&
            !parts[2].isEmpty && parts[2] != session.profileId
    }
}

struct DoodleWidgetSession: Codable, Hashable {
    var uid: String
    var profileId: String
    var partnershipId: String
    var credential: String?

    init?(json: [String: Any]) {
        uid = json["uid"] as? String ?? ""
        profileId = json["profileId"] as? String ?? ""
        partnershipId = json["partnershipId"] as? String ?? ""
        credential = json["credential"] as? String
        if uid.isEmpty || profileId.isEmpty || partnershipId.isEmpty { return nil }
    }

    var accountIdentity: [String] { [uid, profileId, partnershipId] }

    func sameAccount(_ other: DoodleWidgetSession?) -> Bool {
        accountIdentity == other?.accountIdentity
    }
}

struct DoodleWidgetState: Codable {
    // A new cache key skips shared drawings saved by older builds.
    var partnerDoodle: DoodleWidgetDoodle?
    var partnerDoodleRevision: UUID?
    var location: PartnerLocation?
    var locationReadAt: Int64?
    var locationAccount: [String]?
    var locationStatus: String?
    var locationRequest: PartnerLocationRequest?
    var locationDistanceMeters: Double?
    var locationDistanceExpiry: Date?
    var partnerName = ""
}

/// WidgetKit APNs token (iOS 26+); the app uploads it because only the app can pass App Check.
struct DoodleWidgetPushToken: Codable, Equatable {
    var token: String
    var environment: String
}

/// File-backed state shared by the app and WidgetKit.
final class DoodleWidgetStore {
    static let shared = DoodleWidgetStore()

    private let queue = DispatchQueue(label: "com.belka.duonest.widget-store")
    private let directory: URL?

    init(directory: URL? = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: DoodleWidgetConfig.appGroup)) {
        self.directory = directory
    }

    private var locationMapURL: URL? { directory?.appendingPathComponent("partner_location_map.json") }
    private struct MapImage: Codable {
        let latitude: Double
        let longitude: Double
        let size: CGSize
        let png: Data
    }

    private func readLocationMaps() -> [MapImage] {
        if let maps = read([MapImage].self, from: locationMapURL) { return maps }
        if let legacy = read(MapImage.self, from: locationMapURL) { return [legacy] }
        return []
    }

    func cachedMap(for location: PartnerLocation, size: CGSize, session: DoodleWidgetSession) -> UIImage? {
        withSharedLock {
            guard location.isVisible, read(DoodleWidgetSession.self, from: sessionURL) == session,
                  let state = read(DoodleWidgetState.self, from: stateURL),
                  state.locationAccount == session.accountIdentity, state.location == location else { return nil }
            guard let cached = readLocationMaps().first(where: {
                $0.size == size && location.sameMapArea(latitude: $0.latitude, longitude: $0.longitude)
            }) else { return nil }
            return UIImage(data: cached.png, scale: 2)
        }
    }

    func saveMap(_ image: UIImage, for location: PartnerLocation, size: CGSize, session: DoodleWidgetSession) {
        guard let data = image.pngData() else { return }
        withSharedLock {
            guard location.isVisible, read(DoodleWidgetSession.self, from: sessionURL) == session,
                  let state = read(DoodleWidgetState.self, from: stateURL),
                  state.locationAccount == session.accountIdentity, state.location == location else { return }
            let current = MapImage(latitude: location.latitude, longitude: location.longitude, size: size, png: data)
            let otherSizes = readLocationMaps().filter {
                $0.size != size && location.sameMapArea(latitude: $0.latitude, longitude: $0.longitude)
            }
            write([current] + Array(otherSizes.prefix(2)), to: locationMapURL)
        }
    }

    private var stateURL: URL? { directory?.appendingPathComponent("doodle_widget_state.json") }
    private var sessionURL: URL? { directory?.appendingPathComponent("doodle_widget_session.json") }
    private var pushTokenURL: URL? { directory?.appendingPathComponent("doodle_widget_push.json") }
    private var petURL: URL? { directory?.appendingPathComponent("pet_widget_state.json") }

    func state() -> DoodleWidgetState {
        withSharedLock { read(DoodleWidgetState.self, from: stateURL) ?? DoodleWidgetState() }
    }

    func locationSnapshot() -> (session: DoodleWidgetSession?, state: DoodleWidgetState) {
        withSharedLock {
            let session = read(DoodleWidgetSession.self, from: sessionURL)
            var state = read(DoodleWidgetState.self, from: stateURL) ?? DoodleWidgetState()
            let sameAccount = state.locationAccount == session?.accountIdentity
            if let location = state.location, session?.credential == nil ||
                !sameAccount || !location.isVisible {
                state.location = nil
                state.locationStatus = "unavailable"
                state.locationDistanceMeters = nil
                state.locationDistanceExpiry = nil
                remove(locationMapURL)
                write(state, to: stateURL)
            }
            if !sameAccount || session?.credential == nil {
                state.locationRequest = nil
                state.locationDistanceMeters = nil
                state.locationDistanceExpiry = nil
            }
            return (session, state)
        }
    }

    func doodleSnapshot() -> (connected: Bool, doodle: DoodleWidgetDoodle?) {
        withSharedLock {
            guard let session = read(DoodleWidgetSession.self, from: sessionURL) else { return (false, nil) }
            let doodle = read(DoodleWidgetState.self, from: stateURL)?.partnerDoodle
            return (true, doodle?.belongsToPartner(of: session) == true ? doodle : nil)
        }
    }

    func pushToken() -> DoodleWidgetPushToken? {
        queue.sync { read(DoodleWidgetPushToken.self, from: pushTokenURL) }
    }

    func setPushToken(_ token: DoodleWidgetPushToken) {
        _ = queue.sync { write(token, to: pushTokenURL) }
    }

    func session() -> DoodleWidgetSession? {
        queue.sync { read(DoodleWidgetSession.self, from: sessionURL) }
    }

    /// A local session update does not replace an existing read credential for the same nest.
    func setSession(_ next: DoodleWidgetSession?, partnerName: String?) -> (sessionChanged: Bool, accountChanged: Bool, locationChanged: Bool) {
        withSharedLock {
            let current = read(DoodleWidgetSession.self, from: sessionURL)
            guard var next else {
                remove(sessionURL)
                remove(stateURL)
                remove(locationMapURL)
                remove(petURL)
                return (current != nil, current != nil, false)
            }
            let accountChanged = !next.sameAccount(current)
            if !accountChanged {
                next.credential = next.credential ?? current?.credential
            }
            let sessionChanged = next != current
            if sessionChanged, !write(next, to: sessionURL) { return (false, false, false) }
            if accountChanged {
                remove(stateURL)
                remove(locationMapURL)
                remove(petURL)
            }
            var state = read(DoodleWidgetState.self, from: stateURL) ?? DoodleWidgetState()
            let nameChanged = partnerName.map { state.partnerName != $0 } ?? false
            let hasLegacyLocation = state.location != nil && state.locationAccount != next.accountIdentity
            if nameChanged, let partnerName {
                state.partnerName = partnerName
                write(state, to: stateURL)
            }
            return (sessionChanged, accountChanged, nameChanged || hasLegacyLocation)
        }
    }

    func petSnapshot() -> PetWidgetState? {
        withSharedLock {
            guard read(DoodleWidgetSession.self, from: sessionURL) != nil else { return nil }
            return read(PetWidgetState.self, from: petURL)
        }
    }

    func setPet(_ details: PetWidgetDetails?, session: DoodleWidgetSession) -> Bool {
        withSharedLock {
            guard session.sameAccount(read(DoodleWidgetSession.self, from: sessionURL)) else { return false }
            let previous = read(PetWidgetState.self, from: petURL)
            guard var details else {
                remove(petURL)
                return previous?.details != nil
            }
            var pet = previous ?? PetWidgetState()
            details.room = details.room ?? pet.details?.room
            guard details != pet.details else { return false }
            pet.details = details
            pet.localUpdateAt = Date()
            return write(pet, to: petURL)
        }
    }

    func setPetPose(_ pose: PetWidgetPose, session: DoodleWidgetSession) -> (saved: Bool, reload: Bool) {
        withSharedLock {
            guard directory != nil, session.sameAccount(read(DoodleWidgetSession.self, from: sessionURL)) else {
                return (false, false)
            }
            var pet = read(PetWidgetState.self, from: petURL) ?? PetWidgetState()
            let sleeping = pose.animation == PetWidgetConfig.sleepAnimation
            // The portrait and the current mood can arrive in either order.
            let old = sleeping ? pet.asleep : pet.awake
            if let current = old?.wardrobeRevision, let next = pose.wardrobeRevision, current > next {
                return (false, false)
            }
            if old?.key == pose.key && (old?.fromScreen == true || pose.fromScreen != true) { return (true, false) }
            if sleeping { pet.asleep = pose }
            else { pet.awake = pose }
            let reload = (pet.details?.sleeping ?? false) == sleeping
            if reload { pet.localUpdateAt = Date() }
            guard write(pet, to: petURL) else { return (false, false) }
            return (true, reload)
        }
    }

    func applyPetRefresh(_ details: PetWidgetDetails?, pose: PetWidgetPose?, session: DoodleWidgetSession,
                         previous: PetWidgetState?) {
        withSharedLock {
            guard read(DoodleWidgetSession.self, from: sessionURL) == session,
                  read(PetWidgetState.self, from: petURL) == previous else { return }
            guard var details else {
                remove(petURL)
                return
            }
            var pet = previous ?? PetWidgetState()
            guard (details.revision ?? 0) >= (pet.details?.revision ?? 0) else { return }
            details.room = pet.details?.room
            pet.details = details
            pet.localUpdateAt = nil
            if let pose {
                let active = details.sleeping ? pet.asleep : pet.awake
                let olderRevision = (active?.wardrobeRevision ?? -1) > (pose.wardrobeRevision ?? -1)
                if !olderRevision && active?.key != pose.key && !matchesPetAppearance(active?.key, remote: pose.key) {
                    if details.sleeping { pet.asleep = pose }
                    else { pet.awake = pose }
                }
            }
            if pet != previous { write(pet, to: petURL) }
        }
    }

    private func matchesPetAppearance(_ local: String?, remote: String) -> Bool {
        let appearance = remote.split(separator: ":")
        guard appearance.count == 4, let local,
              let fields = (try? JSONSerialization.jsonObject(with: Data(local.utf8))) as? [Any],
              fields.count > 3, let species = fields[2] as? String, let revision = fields[3] as? Int else { return false }
        return species == String(appearance[1]) && String(revision) == String(appearance[2])
    }

    func applyRefresh(_ doodle: DoodleWidgetDoodle?, session: DoodleWidgetSession, previousRevision: UUID?) -> DoodleWidgetState? {
        withSharedLock {
            guard read(DoodleWidgetSession.self, from: sessionURL) == session else { return nil }
            var state = read(DoodleWidgetState.self, from: stateURL) ?? DoodleWidgetState()
            // An in-flight request must not overwrite a save or a clear from the app.
            guard state.partnerDoodleRevision == previousRevision else { return state }
            if state.partnerDoodle != doodle {
                state.partnerDoodle = doodle
                state.partnerDoodleRevision = UUID()
                write(state, to: stateURL)
            }
            return state
        }
    }

    func setDoodle(_ doodle: DoodleWidgetDoodle?, session: DoodleWidgetSession) -> Bool {
        withSharedLock {
            guard session.sameAccount(read(DoodleWidgetSession.self, from: sessionURL)),
                  doodle?.belongsToPartner(of: session) != false else { return false }
            var state = read(DoodleWidgetState.self, from: stateURL) ?? DoodleWidgetState()
            guard state.partnerDoodle != doodle else { return false }
            state.partnerDoodle = doodle
            state.partnerDoodleRevision = UUID()
            write(state, to: stateURL)
            return true
        }
    }

    func applyLocation(_ location: PartnerLocation?, name: String?, request: PartnerLocationRequest?,
                       distanceMeters: Double?, distanceExpiresAt: Double?, session: DoodleWidgetSession, readAt: Int64) {
        withSharedLock {
            guard read(DoodleWidgetSession.self, from: sessionURL) == session else { return }
            var state = read(DoodleWidgetState.self, from: stateURL) ?? DoodleWidgetState()
            // A delayed response must not overwrite a newer fix or revocation.
            let sameAccount = state.locationAccount == session.accountIdentity
            guard readAt > (sameAccount ? state.locationReadAt ?? 0 : 0) else { return }
            let visible = location.flatMap { $0.isVisible ? $0 : nil }
            if !sameAccount || visible == nil ||
                state.location.map({ visible?.sameMapArea(latitude: $0.latitude, longitude: $0.longitude) != true }) == true {
                remove(locationMapURL)
            }
            state.locationReadAt = readAt
            state.locationAccount = session.accountIdentity
            state.location = visible
            state.locationStatus = visible == nil ? "unavailable" : "available"
            state.locationRequest = request
            state.locationDistanceMeters = nil
            state.locationDistanceExpiry = nil
            if let visible, let distanceMeters, (0...20_100_000).contains(distanceMeters),
               let distanceExpiresAt, distanceExpiresAt.isFinite {
                let expiry = Date(timeIntervalSince1970: distanceExpiresAt / 1000)
                let distanceExpiry = min(expiry, visible.date.addingTimeInterval(15 * 60), visible.expires)
                if distanceExpiry > Date() {
                    state.locationDistanceMeters = distanceMeters
                    state.locationDistanceExpiry = distanceExpiry
                }
            }
            if let name { state.partnerName = name }
            write(state, to: stateURL)
        }
    }

    func markLocationRefreshFailed(session: DoodleWidgetSession, previousReadAt: Int64?) {
        withSharedLock {
            guard read(DoodleWidgetSession.self, from: sessionURL) == session else { return }
            var state = read(DoodleWidgetState.self, from: stateURL) ?? DoodleWidgetState()
            guard state.locationReadAt == previousReadAt, state.locationStatus != "failed" else { return }
            state.locationStatus = "failed"
            write(state, to: stateURL)
        }
    }

    func invalidateReadAccess(_ session: DoodleWidgetSession) {
        let changed = withSharedLock {
            guard read(DoodleWidgetSession.self, from: sessionURL) == session else { return false }
            remove(sessionURL)
            remove(stateURL)
            remove(locationMapURL)
            remove(petURL)
            return true
        }
        if changed {
            WidgetCenter.shared.reloadTimelines(ofKind: PetWidgetConfig.kind)
            for kind in DoodleWidgetConfig.kinds + LocationWidgetConfig.kinds {
                WidgetCenter.shared.reloadTimelines(ofKind: kind)
            }
        }
    }

    private func withSharedLock<T>(_ operation: () -> T) -> T {
        queue.sync {
            guard let lockFile = directory?.appendingPathComponent("doodle_widget.lock") else { return operation() }
            let fd = open(lockFile.path, O_CREAT | O_RDWR, S_IRUSR | S_IWUSR)
            guard fd >= 0 else { return operation() }
            defer { close(fd) }
            while flock(fd, LOCK_EX) != 0 {
                if errno != EINTR { return operation() }
            }
            defer { flock(fd, LOCK_UN) }
            return operation()
        }
    }

    private func read<T: Decodable>(_ type: T.Type, from url: URL?) -> T? {
        guard let url, let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    @discardableResult
    private func write<T: Encodable>(_ value: T, to url: URL?) -> Bool {
        guard let url, let data = try? JSONEncoder().encode(value) else { return false }
        do {
            try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return true
        } catch { return false }
    }

    private func remove(_ url: URL?) {
        guard let url else { return }
        try? FileManager.default.removeItem(at: url)
    }
}

enum DoodleRenderer {
    // Matches the board in utils/duoDoodle.ts.
    private static let boardSize = CGSize(width: 768, height: 384)

    static func image(strokes: [DoodleStroke], size: CGSize, monochrome: Bool = false) -> UIImage? {
        guard size.width > 0, size.height > 0 else { return nil }
        let board = CGRect(origin: .zero, size: boardSize)
        // Fill the widget while retaining edge marks on the original 2:1 board.
        var ink = CGRect.null
        for stroke in strokes where !stroke.isEraser {
            var bounds = CGRect.null
            for i in stride(from: 0, to: stroke.points.count - 1, by: 2) {
                let point = CGPoint(x: stroke.points[i] * board.width, y: stroke.points[i + 1] * board.height)
                bounds = bounds.union(CGRect(origin: point, size: .zero))
            }
            let radius = lineWidth(stroke) / 2
            ink = ink.union(bounds.insetBy(dx: -radius, dy: -radius).intersection(board))
        }
        if ink.isNull { ink = board }
        let fill = max(size.width / board.width, size.height / board.height)
        // Center the marks in the tile. Limit magnification for dots and very short strokes.
        let scale = min(2 * fill, size.width / ink.width, size.height / ink.height)
        let x = size.width / 2 - ink.midX * scale
        let y = size.height / 2 - ink.midY * scale
        let format = UIGraphicsImageRendererFormat.default()
        format.opaque = false
        return UIGraphicsImageRenderer(size: size, format: format).image { context in
            let cg = context.cgContext
            cg.saveGState()
            cg.translateBy(x: x, y: y)
            cg.scaleBy(x: scale, y: scale)
            cg.clip(to: board)
            for stroke in strokes {
                draw(stroke, in: cg, monochrome: monochrome, minimumWidth: monochrome ? 1.2 / scale : 0)
            }
            cg.restoreGState()
            if !monochrome {
                // Fill behind the strokes after applying the eraser for the Home Screen.
                cg.setBlendMode(.destinationOver)
                cg.setFillColor(UIColor.white.cgColor)
                cg.fill(CGRect(origin: .zero, size: size))
            }
        }
    }

    private static func lineWidth(_ stroke: DoodleStroke) -> CGFloat {
        max(1.5, stroke.width * boardSize.height / 400)
    }

    private static func draw(_ stroke: DoodleStroke, in cg: CGContext, monochrome: Bool, minimumWidth: CGFloat) {
        let pts = stroke.points
        guard pts.count >= 2 else { return }
        func point(_ i: Int) -> CGPoint { CGPoint(x: pts[i] * boardSize.width, y: pts[i + 1] * boardSize.height) }

        cg.saveGState()
        defer { cg.restoreGState() }
        let color = monochrome || stroke.isEraser
            ? UIColor.black : UIColor(hex: stroke.color.lowercased() == "#ffffff" ? "#0f172a" : stroke.color)
        cg.setBlendMode(stroke.isEraser ? .clear : .normal)
        cg.setStrokeColor(color.cgColor)
        cg.setFillColor(color.cgColor)
        let lineWidth = max(Self.lineWidth(stroke), minimumWidth)
        cg.setLineWidth(lineWidth)
        cg.setLineCap(.round)
        cg.setLineJoin(.round)

        if pts.count == 2 {
            let center = point(0)
            cg.fillEllipse(in: CGRect(x: center.x - lineWidth / 2, y: center.y - lineWidth / 2, width: lineWidth, height: lineWidth))
            return
        }

        cg.move(to: point(0))
        var i = 2
        while i < pts.count {
            let prev = point(i - 2)
            let curr = point(i)
            cg.addQuadCurve(to: CGPoint(x: (prev.x + curr.x) / 2, y: (prev.y + curr.y) / 2), control: prev)
            i += 2
        }
        cg.addLine(to: point(pts.count - 2))
        cg.strokePath()
    }
}

extension UIColor {
    convenience init(hex: String) {
        let value = UInt32(hex.dropFirst(), radix: 16) ?? 0
        self.init(red: CGFloat((value >> 16) & 0xff) / 255, green: CGFloat((value >> 8) & 0xff) / 255,
                  blue: CGFloat(value & 0xff) / 255, alpha: 1)
    }
}

/// A home and lock screen timeline can start together. Share only concurrent reads
/// for the exact same session, so later push notifications still make a fresh request.
actor WidgetRead {
    static let shared = WidgetRead()
    private struct Key: Hashable {
        let url: URL
        let session: DoodleWidgetSession
    }

    private var pending: [Key: Task<Data?, Never>] = [:]
    private let network: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForResource = 8
        configuration.urlCache = nil
        return URLSession(configuration: configuration)
    }()

    func fetch(_ url: URL, session: DoodleWidgetSession) async -> Data? {
        guard let credential = session.credential else { return nil }
        let key = Key(url: url, session: session)
        if let task = pending[key] { return await task.value }
        let task = Task<Data?, Never> {
            var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
            request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
            guard let (data, response) = try? await network.data(for: request),
                  let http = response as? HTTPURLResponse else { return nil }
            switch http.statusCode {
            case 200: return data
            case 401, 403, 426: DoodleWidgetStore.shared.invalidateReadAccess(session)
            default: break
            }
            return nil
        }
        pending[key] = task
        defer { pending.removeValue(forKey: key) }
        return await task.value
    }
}

/// The extension has read-only access to the latest saved drawing from the other account.
enum DoodleWidgetSync {
    private static let endpoint = URL(string: "https://duonestapp.pl/api/widget/doodle")!

    static func refresh() async -> DoodleWidgetState? {
        let store = DoodleWidgetStore.shared
        guard let session = store.session(), session.credential != nil else { return nil }
        let previousRevision = store.state().partnerDoodleRevision
        do {
            guard let data = await WidgetRead.shared.fetch(endpoint, session: session),
                  let body = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let raw = body["doodle"] else { return nil }
            let doodle = DoodleWidgetDoodle(json: raw as? [String: Any])
            guard raw is NSNull || (doodle?.belongsToPartner(of: session) == true && doodle?.strokes.isEmpty == false)
            else { return nil }
            return store.applyRefresh(doodle, session: session, previousRevision: previousRevision)
        } catch {
            return nil
        }
    }
}
