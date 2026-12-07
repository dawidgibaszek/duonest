import Foundation

// Delegate callbacks and state changes run on the main queue.
final class DuoHistorySync: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    static let sessionIdentifier = "com.belka.duonest.location-history.upload"
    private var grant: DuoHistoryGrant?
    private var inFlight: Int?
    private var restoring = false
    private var recovery = UUID()
    private var replies: [Int: Data] = [:]
    private var completion: (() -> Void)?
    private var liveRetry: DuoHistoryRetry?
    var unauthorized: ((DuoHistoryGrant) -> Void)?
    var freedQueueSlot: (() -> Void)?

    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: Self.sessionIdentifier)
        config.sessionSendsLaunchEvents = true
        config.timeoutIntervalForResource = 6 * 60 * 60
        config.urlCache = nil
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.httpShouldSetCookies = false
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()

    func restore(_ grant: DuoHistoryGrant?) {
        self.grant = grant
        inFlight = nil
        restoring = true
        let recovery = UUID()
        self.recovery = recovery
        session.getAllTasks { tasks in
            DispatchQueue.main.async {
                guard self.recovery == recovery else { return }
                for task in tasks {
                    if task.taskDescription?.hasPrefix("revoke:") == true { continue }
                    if task.state == .completed || task.state == .canceling { continue }
                    if let grant, self.tripId(for: task, grant: grant) != nil, self.inFlight == nil {
                        self.inFlight = task.taskIdentifier
                        if task.state == .suspended { task.resume() }
                    } else {
                        task.cancel()
                    }
                }
                self.restoring = false
                self.sendNext()
            }
        }
    }

    func handleEvents(completion: @escaping () -> Void) {
        self.completion = completion
        _ = session
    }

    func stop(_ previous: DuoHistoryGrant?, revoke: Bool) {
        grant = nil
        inFlight = nil
        restoring = false
        recovery = UUID()
        liveRetry = nil
        replies.removeAll()
        if let previous {
            let prefix = previous.id.uuidString + ":"
            session.getAllTasks { tasks in
                for task in tasks where task.taskDescription?.hasPrefix(prefix) == true {
                    task.cancel()
                }
            }
        }
        if revoke, let previous, previous.isValid {
            guard let file = revocationBody() else { return }
            let url = previous.endpoint.deletingLastPathComponent().appendingPathComponent("revoke")
            let task = session.uploadTask(with: makeRequest(url: url, grant: previous), fromFile: file)
            task.taskDescription = "revoke:" + previous.id.uuidString
            task.resume()
        }
    }

    private func revocationBody() -> URL? {
        guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return nil }
        let file = caches.appendingPathComponent("location-history-revoke.json")
        do {
            try Data("{}".utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return file
        } catch { return nil }
    }

    func sendNext() {
        guard !restoring, inFlight == nil, let grant, grant.isValid,
              let file = (try? DuoHistoryStore.queued(grant))?.first,
              let id = DuoHistoryStore.queuedTripId(file) else { return }
        var request = makeRequest(url: grant.endpoint, grant: grant)
        request.timeoutInterval = 30
        let task = session.uploadTask(with: request, fromFile: file)
        task.taskDescription = grant.id.uuidString + ":v3:" + id
        if let retry = liveRetry ?? DuoHistoryStore.retry(grant), retry.tripId == id, retry.nextAt > Date() {
            task.earliestBeginDate = retry.nextAt
        }
        inFlight = task.taskIdentifier
        task.resume()
    }

    private func makeRequest(url: URL, grant: DuoHistoryGrant) -> URLRequest {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer \(grant.uid):\(grant.token)", forHTTPHeaderField: "Authorization")
        return request
    }

    private func tripId(for task: URLSessionTask, grant: DuoHistoryGrant) -> String? {
        // Only resume tasks staged with the current upload body.
        let prefix = grant.id.uuidString + ":v3:"
        guard let description = task.taskDescription, description.hasPrefix(prefix) else { return nil }
        let id = String(description.dropFirst(prefix.count))
        return UUID(uuidString: id) == nil ? nil : id
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let grant, tripId(for: dataTask, grant: grant) != nil else { return }
        let taskId = dataTask.taskIdentifier
        let remaining = DuoHistoryUploadResult.responseLimit + 1 - (replies[taskId]?.count ?? 0)
        if remaining > 0 { replies[taskId, default: Data()].append(contentsOf: data.prefix(remaining)) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        let data = replies.removeValue(forKey: task.taskIdentifier) ?? Data()
        guard let grant, let id = tripId(for: task, grant: grant) else { return }
        if let inFlight, inFlight != task.taskIdentifier { return }
        inFlight = nil
        let response = task.response as? HTTPURLResponse
        let status = response?.statusCode ?? 0
        let result = error == nil && response?.url == task.originalRequest?.url
            ? DuoHistoryUploadResult(status: status, data: data, payloadBytes: task.countOfBytesExpectedToSend) : .retry
        switch result {
        case .invalidSession:
            unauthorized?(grant)
            return
        case .accepted, .invalidTrip:
            do {
                try DuoHistoryStore.removeTrip(id, grant: grant)
                liveRetry = nil
                freedQueueSlot?()
            }
            catch { scheduleRetry(id, grant: grant) }
        case .retry:
            let seconds = (response?.value(forHTTPHeaderField: "Retry-After")).flatMap { Double($0) }
            scheduleRetry(id, grant: grant, retryAfter: seconds)
        }
        sendNext()
    }

    private func scheduleRetry(_ id: String, grant: DuoHistoryGrant, retryAfter: Double? = nil) {
        let retry = liveRetry ?? DuoHistoryStore.retry(grant)
        let attempts = min(8, (retry?.tripId == id ? retry?.attempts ?? 0 : 0) + 1)
        let backoff = min(30 * 60.0, 15 * pow(2, Double(attempts - 1)))
        let delay = max(backoff, min(retryAfter ?? 0, 3_600))
        let nextAt = Date(timeIntervalSinceNow: delay)
        let next = DuoHistoryRetry(tripId: id, attempts: attempts, nextAt: nextAt)
        liveRetry = next
        try? DuoHistoryStore.saveRetry(next, grant: grant)
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        let callback = completion
        completion = nil
        callback?()
    }

    func urlSession(_ session: URLSession, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let space = challenge.protectionSpace
        if space.authenticationMethod == NSURLAuthenticationMethodServerTrust,
           space.host.lowercased() == "duonestapp.pl", space.port == 443 {
            completionHandler(.performDefaultHandling, nil)
        } else {
            completionHandler(.cancelAuthenticationChallenge, nil)
        }
    }
}
