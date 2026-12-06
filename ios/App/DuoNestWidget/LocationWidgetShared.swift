import Foundation

enum LocationWidgetConfig {
    static let kind = "DuoPartnerLocationWidget"
    static let lockScreenKind = "DuoPartnerLocationLockScreenWidget"
    static let kinds = [kind, lockScreenKind]
}

struct PartnerLocation: Codable, Equatable {
    let latitude: Double
    let longitude: Double
    let accuracy: Double
    let captured_at: Double
    let expires_at: Double?
    let address: [String: String]

    func sameMapArea(latitude: Double, longitude: Double) -> Bool {
        (self.latitude * 10_000).rounded() == (latitude * 10_000).rounded() &&
            (self.longitude * 10_000).rounded() == (longitude * 10_000).rounded()
    }

    var date: Date { Date(timeIntervalSince1970: captured_at / 1000) }
    var expires: Date {
        let maxAge = date.addingTimeInterval(24 * 60 * 60)
        guard let expires_at, expires_at.isFinite else { return .distantPast }
        return min(maxAge, Date(timeIntervalSince1970: expires_at / 1000))
    }

    var isVisible: Bool {
        abs(latitude) <= 90 && abs(longitude) <= 180 && accuracy >= 0 &&
            captured_at.isFinite && expires > Date()
    }
    var label: String {
        let street = [address["street"], address["number"]].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
        let parts = [street, address["city"] ?? "", address["country"] ?? ""].filter { !$0.isEmpty }
        return parts.isEmpty ? "Adres niedostępny" : parts.joined(separator: ", ")
    }
}

struct PartnerLocationRequest: Codable {
    let status: String
    let expiresAt: Double
    let requestId: String

    var pendingUntil: Date? {
        guard status == "pending", expiresAt.isFinite else { return nil }
        return Date(timeIntervalSince1970: expiresAt / 1000)
    }

    func message(at date: Date) -> String? {
        switch status {
        case "pending": return pendingUntil.map { $0 > date } == true ? "Czeka na pozycję" : "Brak odpowiedzi"
        case "timeout": return "Brak odpowiedzi"
        case "permission-denied": return "Brak dostępu do lokalizacji"
        case "services-disabled": return "Usługi lokalizacji wyłączone"
        case "unavailable": return "Nie udało się pobrać pozycji"
        default: return nil
        }
    }
}

enum LocationWidgetSync {
    private static let endpoint = "https://duonestapp.pl/api/widget/location"
    private static let network: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForResource = 8
        return URLSession(configuration: configuration)
    }()

    private struct Response: Decodable {
        let readAt: Int64
        let partnerName: String?
        let location: PartnerLocation?
        let request: PartnerLocationRequest?
        let distanceMeters: Double?
        let distanceExpiresAt: Double?

        private enum CodingKeys: String, CodingKey {
            case readAt, partnerName, location, request, distanceMeters, distanceExpiresAt
        }

        init(from decoder: Decoder) throws {
            let body = try decoder.container(keyedBy: CodingKeys.self)
            readAt = try body.decode(Int64.self, forKey: .readAt)
            partnerName = try body.decodeIfPresent(String.self, forKey: .partnerName)
            location = try body.decode(PartnerLocation?.self, forKey: .location)
            request = try? body.decode(PartnerLocationRequest.self, forKey: .request)
            distanceMeters = try? body.decode(Double.self, forKey: .distanceMeters)
            distanceExpiresAt = try? body.decode(Double.self, forKey: .distanceExpiresAt)
        }
    }

    static func refreshInstalledTimeline() async {
        let store = DoodleWidgetStore.shared
        let previous = store.locationSnapshot()
        guard let session = previous.session, let credential = session.credential else { return }
        var request = URLRequest(url: URL(string: endpoint + "?refresh=1")!,
                                 cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        do {
            let (data, response) = try await network.data(for: request)
            let status = (response as? HTTPURLResponse)?.statusCode
            if status == 401 || status == 403 || status == 426 {
                store.invalidateReadAccess(session)
                return
            }
            guard status == 200 else {
                store.markLocationRefreshFailed(session: session, previousReadAt: previous.state.locationReadAt)
                return
            }
            let body = try JSONDecoder().decode(Response.self, from: data)
            store.applyLocation(body.location, name: body.partnerName, request: body.request,
                                distanceMeters: body.distanceMeters, distanceExpiresAt: body.distanceExpiresAt,
                                session: session, readAt: body.readAt)
        } catch {
            store.markLocationRefreshFailed(session: session, previousReadAt: previous.state.locationReadAt)
        }
    }

    static func deactivate(_ session: DoodleWidgetSession) async {
        guard let credential = session.credential, DoodleWidgetStore.shared.session() == session else { return }
        var request = URLRequest(url: URL(string: endpoint + "/subscription")!, timeoutInterval: 8)
        request.httpMethod = "POST"
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        _ = try? await network.data(for: request)
    }
}
