import CryptoKit
import Photos
import UIKit
import UserNotifications
import WebKit

/// 공간 확보·오늘의 정리(아이폰, 1.37부터). 안드로이드 앱과 같은 웹 화면(cleanup.js, daily.js)을 그대로 쓰도록
/// 같은 이름의 함수(mediaStatus, requestMedia, trash …)와 같은 주소(app://localhost/media/…)를 아이폰 사진 보관함으로 만든다.
///
/// - 사진 번호: 웹 화면은 사진 번호를 숫자로 다룬다. 아이폰 사진 이름(localIdentifier)을 해시해서 48비트 숫자로 바꾸고,
///   목록을 줄 때 숫자 → 이름 표를 만들어 둔다(앱을 다시 켜도 같은 사진은 같은 숫자 → '이미 본 사진' 기록이 유지된다).
/// - 지우기: 아이폰이 확인 창을 띄우고, 지운 사진은 '최근 삭제된 항목'에 30일 동안 남는다.
/// - 사진은 휴대폰 밖으로 보내지 않는다. 아이클라우드에만 있는 사진은 원본을 받아 올 때만 아이클라우드에서 내려받는다.
final class PhotoLibrary {
    private weak var host: WebViewController?
    private let queue = DispatchQueue(label: "photosok.media", qos: .userInitiated, attributes: .concurrent)
    private let lock = NSLock()
    private var ids: [Int64: String] = [:]
    private var sizes: [String: Int64] = [:]
    private var made: [Int64: String] = [:]

    init(host: WebViewController) { self.host = host }

    // MARK: 권한

    /// granted / partial(고른 사진만) / denied / unsupported
    func status() -> String {
        switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
        case .authorized: return "granted"
        case .limited: return "partial"
        default: return "denied"
        }
    }

    /// 한 번 거절하면 아이폰은 다시 묻지 않는다 → 설정 화면으로 안내.
    private var blocked: Bool {
        let s = PHPhotoLibrary.authorizationStatus(for: .readWrite)
        return s == .denied || s == .restricted
    }

    func request() {
        PHPhotoLibrary.requestAuthorization(for: .readWrite) { [weak self] _ in
            DispatchQueue.main.async {
                guard let self else { return }
                let s = self.status(), b = self.blocked
                self.host?.runJS("window.PhotoSokCleanup && PhotoSokCleanup.onPermission('\(s)', \(b), '\(s)', \(b))")
            }
        }
    }

    func openSettings() {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        }
    }

    private var allowed: Bool { let s = status(); return s == "granted" || s == "partial" }

    // MARK: 사진 번호

    static func number(_ localId: String) -> Int64 {
        let d = SHA256.hash(data: Data(localId.utf8))
        var n: Int64 = 0
        for b in d.prefix(6) { n = (n << 8) | Int64(b) }
        return max(n, 1)
    }

    @discardableResult
    private func remember(_ localId: String) -> Int64 {
        let n = Self.number(localId)
        lock.lock(); ids[n] = localId; lock.unlock()
        return n
    }

    private func asset(_ n: Int64) -> PHAsset? {
        lock.lock(); let id = ids[n]; lock.unlock()
        guard let id else { return nil }
        return PHAsset.fetchAssets(withLocalIdentifiers: [id], options: nil).firstObject
    }

    private func assets(_ numbers: [Int64]) -> [PHAsset] {
        lock.lock(); let names = numbers.compactMap { ids[$0] }; lock.unlock()
        guard !names.isEmpty else { return [] }
        var out: [PHAsset] = []
        PHAsset.fetchAssets(withLocalIdentifiers: names, options: nil).enumerateObjects { a, _, _ in out.append(a) }
        return out
    }

    /// 파일 크기(바이트). 아이폰은 사진 크기를 따로 알려 주지 않아서 원본 파일 정보에서 읽고, 한 번 읽은 값은 기억한다.
    private func size(_ a: PHAsset) -> Int64 {
        lock.lock(); let cached = sizes[a.localIdentifier]; lock.unlock()
        if let cached { return cached }
        let resources = PHAssetResource.assetResources(for: a)
        let main = resources.first { $0.type == .photo || $0.type == .video || $0.type == .fullSizePhoto || $0.type == .fullSizeVideo } ?? resources.first
        let s = (main?.value(forKey: "fileSize") as? NSNumber)?.int64Value ?? Int64(a.pixelWidth * a.pixelHeight / 3)
        lock.lock(); sizes[a.localIdentifier] = s; lock.unlock()
        return s
    }

    private func millis(_ d: Date?) -> Int64 { Int64((d ?? Date(timeIntervalSince1970: 0)).timeIntervalSince1970 * 1000) }

    private func item(_ a: PHAsset) -> [String: Any] {
        let n = remember(a.localIdentifier)
        lock.lock(); let mine = made[n] != nil; lock.unlock()
        let res = PHAssetResource.assetResources(for: a).first
        let name = res?.originalFilename ?? ""
        let uti = res?.uniformTypeIdentifier ?? ""
        let mime = uti.contains("heic") ? "image/heic" : uti.contains("png") ? "image/png" : "image/jpeg"
        var o: [String: Any] = ["id": n, "size": size(a), "w": a.pixelWidth, "h": a.pixelHeight, "date": millis(a.creationDate ?? a.modificationDate),
                                "mime": mime, "name": name, "path": "", "album": "", "mine": mine]
        if a.mediaType == .video { o["duration"] = Int64(a.duration * 1000) }
        return o
    }

    /// 용량·파일 이름을 읽지 않는 가벼운 항목(성장 앨범처럼 사진이 많을 때). 스크린샷 여부는 shot 으로 알린다.
    private func liteItem(_ a: PHAsset) -> [String: Any] {
        let n = remember(a.localIdentifier)
        lock.lock(); let mine = made[n] != nil; lock.unlock()
        let shot = a.mediaSubtypes.contains(.photoScreenshot)
        return ["id": n, "size": 0, "w": a.pixelWidth, "h": a.pixelHeight, "date": millis(a.creationDate ?? a.modificationDate),
                "mime": "image/jpeg", "name": "", "path": "", "album": shot ? "Screenshots" : "", "mine": mine, "shot": shot]
    }

    // MARK: 목록 (안드로이드 /media/list/… 와 같은 모양의 JSON)

    private func fetch(_ type: PHAssetMediaType, _ predicate: NSPredicate? = nil, newestFirst: Bool = true, limit: Int = 0) -> [PHAsset] {
        let o = PHFetchOptions()
        o.predicate = predicate
        o.sortDescriptors = [NSSortDescriptor(key: "creationDate", ascending: !newestFirst)]
        if limit > 0 { o.fetchLimit = limit }
        var out: [PHAsset] = []
        PHAsset.fetchAssets(with: type, options: o).enumerateObjects { a, _, _ in out.append(a) }
        return out
    }

    func listImages(mode: String, n: Int64) -> [[String: Any]] {
        switch mode {
        case "big":
            // 크기 순서로: 모든 사진의 크기를 읽어야 해서 처음 한 번은 조금 걸린다(그 뒤로는 기억해 둔 값).
            let all = fetch(.image)
            var withSize: [(PHAsset, Int64)] = []
            withSize.reserveCapacity(all.count)
            for a in all { let s = size(a); if s >= n { withSize.append((a, s)) } }
            withSize.sort { $0.1 > $1.1 }
            return withSize.prefix(3000).map { item($0.0) }
        case "shots":
            let p = NSPredicate(format: "(mediaSubtypes & %d) != 0", PHAssetMediaSubtype.photoScreenshot.rawValue)
            return fetch(.image, p, limit: 5000).map(item)
        case "onthisday":
            let cal = Calendar.current
            let today = cal.startOfDay(for: Date())
            var parts: [NSPredicate] = []
            for ago in 1...20 {
                guard let start = cal.date(byAdding: .year, value: -ago, to: today), let end = cal.date(byAdding: .day, value: 1, to: start) else { continue }
                parts.append(NSPredicate(format: "creationDate >= %@ AND creationDate < %@", start as NSDate, end as NSDate))
            }
            return fetch(.image, NSCompoundPredicate(orPredicateWithSubpredicates: parts), limit: 400).map(item)
        case "since":
            // 아이 성장 앨범: 생일(n, 밀리초) 뒤에 찍은 사진을 오래된 순서로. 용량은 안 읽는다(많아도 빠르게).
            let from = Date(timeIntervalSince1970: TimeInterval(n) / 1000)
            let p = NSPredicate(format: "creationDate >= %@", from as NSDate)
            return fetch(.image, p, newestFirst: false, limit: 15000).map(liteItem)
        default: // recent
            return fetch(.image, limit: Int(max(1, min(n, 5000)))).map(item)
        }
    }

    func listVideos(min: Int64) -> [[String: Any]] {
        var withSize: [(PHAsset, Int64)] = []
        for a in fetch(.video) { let s = size(a); if s >= min { withSize.append((a, s)) } }
        withSize.sort { $0.1 > $1.1 }
        return withSize.prefix(1000).map { item($0.0) }
    }

    // MARK: 그림

    private func thumbnail(_ a: PHAsset, px: Int) -> Data? {
        let o = PHImageRequestOptions()
        o.isSynchronous = true
        o.deliveryMode = .highQualityFormat
        o.resizeMode = .fast
        o.isNetworkAccessAllowed = true
        var out: Data?
        PHImageManager.default().requestImage(for: a, targetSize: CGSize(width: px, height: px), contentMode: .aspectFill, options: o) { image, _ in
            out = image?.jpegData(compressionQuality: 0.85)
        }
        return out
    }

    /// 원본(줄여 바꾸기용). JPG·PNG는 그대로, HEIC 등은 웹 화면이 읽을 수 있게 고화질 JPG로 바꿔서 준다.
    private func full(_ a: PHAsset) -> (Data, String)? {
        let o = PHImageRequestOptions()
        o.isSynchronous = true
        o.deliveryMode = .highQualityFormat
        o.version = .current
        o.isNetworkAccessAllowed = true
        var out: (Data, String)?
        PHImageManager.default().requestImageDataAndOrientation(for: a, options: o) { data, uti, orientation, _ in
            guard let data else { return }
            let t = (uti ?? "").lowercased()
            if (t.contains("jpeg") || t.contains("jpg")) && orientation == .up { out = (data, "image/jpeg"); return }
            if t.contains("png") && orientation == .up { out = (data, "image/png"); return }
            if let image = UIImage(data: data), let jpeg = Self.upright(image).jpegData(compressionQuality: 0.95) { out = (jpeg, "image/jpeg") }
        }
        return out
    }

    private static func upright(_ image: UIImage) -> UIImage {
        if image.imageOrientation == .up { return image }
        let format = UIGraphicsImageRendererFormat.default()
        format.scale = 1
        return UIGraphicsImageRenderer(size: image.size, format: format).image { _ in image.draw(in: CGRect(origin: .zero, size: image.size)) }
    }

    // MARK: app://localhost/media/… 주소 (AppFiles가 넘겨준다)

    func handle(path: String, url: URL, task: WKURLSchemeTaskBox) {
        queue.async { [weak self] in
            guard let self else { return }
            let parts = path.split(separator: "/").map(String.init)
            func send(_ data: Data, _ mime: String) { task.respond(url: url, status: 200, mime: mime, data: data) }
            func fail(_ code: Int) { task.respond(url: url, status: code, mime: "text/plain", data: Data("error".utf8)) }
            guard self.allowed else { return fail(403) }
            let head = parts.first ?? ""
            switch head {
            case "list":
                let mode = parts.count > 1 ? parts[1] : "big"
                let n = Int64((parts.count > 2 ? parts[2] : "0").replacingOccurrences(of: ".json", with: "")) ?? 0
                send(Data(Files.json(self.listImages(mode: mode, n: n)).utf8), "application/json")
            case "vlist":
                let n = Int64((parts.count > 1 ? parts[1] : "0").replacingOccurrences(of: ".json", with: "")) ?? 0
                send(Data(Files.json(self.listVideos(min: n)).utf8), "application/json")
            case "thumb", "vthumb":
                guard parts.count > 1, let n = Int64(parts[1]), let a = self.asset(n) else { return fail(404) }
                let px = min(max(Int(parts.count > 2 ? parts[2] : "160") ?? 160, 32), 512)
                guard let data = self.thumbnail(a, px: px) else { return fail(404) }
                send(data, "image/jpeg")
            case "full":
                guard parts.count > 1, let n = Int64(parts[1]), let a = self.asset(n), let r = self.full(a) else { return fail(404) }
                send(r.0, r.1)
            default:
                fail(404)
            }
        }
    }

    // MARK: 지우기·바꾸기

    /// 사진(또는 동영상)을 지운다. 아이폰이 확인 창을 띄우고, 결과는 PhotoSokCleanup.onTrash(true/false).
    func trash(_ idsJson: String) -> String {
        let numbers = Self.numbers(idsJson)
        let list = assets(numbers)
        guard !list.isEmpty else { return "failed" }
        PHPhotoLibrary.shared().performChanges({
            PHAssetChangeRequest.deleteAssets(list as NSArray)
        }) { [weak self] ok, _ in
            DispatchQueue.main.async { self?.host?.runJS("window.PhotoSokCleanup && PhotoSokCleanup.onTrash(\(ok))") }
        }
        return "asked"
    }

    /// 줄인 사진(uploadId)을 원본(originalId) 옆에 새 사진으로 넣는다. 찍은 날짜·위치는 원본에서 옮긴다. 원본은 아직 그대로다.
    func storeReplacement(uploadId: String, originalId: String, done: @escaping (String) -> Void) {
        guard let file = Files.take(uploadId), let n = Int64(originalId), let orig = asset(n) else {
            return done(Files.json(["status": "failed"]))
        }
        let bytes = (try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.int64Value ?? 0
        var newId: String?
        PHPhotoLibrary.shared().performChanges({
            let req = PHAssetCreationRequest.forAsset()
            let o = PHAssetResourceCreationOptions()
            o.shouldMoveFile = true
            req.addResource(with: .photo, fileURL: file, options: o)
            req.creationDate = orig.creationDate
            req.location = orig.location
            req.isFavorite = orig.isFavorite
            newId = req.placeholderForCreatedAsset?.localIdentifier
        }) { [weak self] ok, _ in
            guard let self, ok, let newId else { return DispatchQueue.main.async { done(Files.json(["status": "failed"])) } }
            let m = self.remember(newId)
            self.lock.lock(); self.made[m] = newId; self.sizes[newId] = bytes; self.lock.unlock()
            DispatchQueue.main.async { done(Files.json(["status": "saved", "id": m, "size": bytes])) }
        }
    }

    /// 원본 지우기를 취소했을 때 방금 만든 사본을 지운다(사진이 두 벌로 남지 않게). 아이폰이 한 번 더 물어본다.
    func deleteOwn(_ idsJson: String) -> Int {
        let numbers = Self.numbers(idsJson)
        lock.lock(); let mine = numbers.filter { made[$0] != nil }; lock.unlock()
        let list = assets(mine)
        guard !list.isEmpty else { return 0 }
        PHPhotoLibrary.shared().performChanges({ PHAssetChangeRequest.deleteAssets(list as NSArray) }, completionHandler: nil)
        return list.count
    }

    /// 공간 확보 → 큰 동영상에서 고른 동영상을 '동영상 용량 줄이기' 화면으로 보낸다.
    func shrinkVideo(_ id: String, into video: VideoShrink) -> String {
        guard let n = Int64(id), let a = asset(n), a.mediaType == .video else { return "failed" }
        video.load(asset: a)
        return "ok"
    }

    private static func numbers(_ json: String) -> [Int64] {
        let arr = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [Any] ?? []
        return arr.compactMap { ($0 as? NSNumber)?.int64Value ?? Int64("\($0)") }
    }
}

/// 주간 정리 알림(아이폰). 일요일 저녁 7시에 "이번 주 사진 정리" 알림 하나를 반복한다.
/// 안드로이드처럼 그때그때 사진 수를 세지는 못해서(아이폰은 백그라운드 작업이 제한됨) 정해진 글로 알린다. 기본은 꺼짐.
enum Weekly {
    private static let key = "weeklyOn"
    private static let id = "photosok.weekly"
    private static var cached: UNAuthorizationStatus = .notDetermined
    static var authorization: UNAuthorizationStatus { cached }

    static func refresh(_ done: (() -> Void)? = nil) {
        UNUserNotificationCenter.current().getNotificationSettings { s in
            cached = s.authorizationStatus
            if let done { DispatchQueue.main.async(execute: done) }
        }
    }

    /// on / off / blocked (안드로이드와 같은 값)
    static func status() -> String {
        if !UserDefaults.standard.bool(forKey: key) { return "off" }
        return (cached == .denied) ? "blocked" : "on"
    }

    /// 켜기: 처음이면 아이폰이 알림 허용을 묻는다. 끝나면 PhotoSokDaily.onWeekly() 로 알린다. 물었으면 asked.
    static func set(_ on: Bool, host: WebViewController?) -> String {
        UserDefaults.standard.set(on, forKey: key)
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [id])
        guard on else { return "off" }
        center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            if granted { schedule() } else { UserDefaults.standard.set(false, forKey: key) }
            refresh { host?.runJS("window.PhotoSokDaily && PhotoSokDaily.onWeekly()") }
        }
        return "asked"
    }

    static func schedule() {
        let content = UNMutableNotificationContent()
        content.title = Lang.t("이번 주 사진 정리할 시간", "Time for this week's photo cleanup")
        content.body = Lang.t("스크린샷과 비슷한 사진, 5분이면 정리돼요.", "Clear screenshots and look-alike photos in 5 minutes.")
        content.sound = .default
        content.userInfo = ["launch": "daily"]
        var when = DateComponents()
        when.weekday = 1; when.hour = 19; when.minute = 0
        let req = UNNotificationRequest(identifier: id, content: content, trigger: UNCalendarNotificationTrigger(dateMatching: when, repeats: true))
        UNUserNotificationCenter.current().add(req)
    }

    static func openSettings() -> String {
        DispatchQueue.main.async {
            let s: String
            if #available(iOS 16.0, *) { s = UIApplication.openNotificationSettingsURLString } else { s = UIApplication.openSettingsURLString }
            if let url = URL(string: s) { UIApplication.shared.open(url) }
        }
        return "asked"
    }
}

/// 다시 오기 알림(1.39). 사용자가 '내일 오면 이걸 받아요' 카드에서 켰을 때만 보낸다(처음엔 꺼짐).
/// 언제·무슨 글을 보낼지는 웹 화면(comeback.js)이 정해서 넘긴다: 다음 날·3일째·7일째 저녁 7시, 광고 없는 시간이 가득 찬 때.
/// 앱을 나갈 때마다 새 계획으로 바꾸므로 그날 이미 앱을 연 날의 알림은 빠진다. 밤(오후 9시 ~ 오전 9시) 시각은 웹이 넣지 않는다.
enum Comeback {
    private static let key = "comebackOn"
    private static let planKey = "comebackPlan"
    private static let ids = (0..<8).map { "photosok.comeback.\($0)" }

    static func status() -> String {
        if !UserDefaults.standard.bool(forKey: key) { return "off" }
        return (Weekly.authorization == .denied) ? "blocked" : "on"
    }

    /// 켜기·끄기(사용자가 눌렀을 때만). 처음이면 아이폰이 알림 허용을 묻는다. 끝나면 PhotoSokComeback.onNotify().
    static func set(_ on: Bool, plan: String, host: WebViewController?) -> String {
        UserDefaults.standard.set(on, forKey: key)
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: ids)
        guard on else { return "off" }
        UserDefaults.standard.set(plan, forKey: planKey)
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, _ in
            if granted { schedule() } else { UserDefaults.standard.set(false, forKey: key) }
            Weekly.refresh { host?.runJS("window.PhotoSokComeback && PhotoSokComeback.onNotify()") }
        }
        return "asked"
    }

    /// 앱을 나가고 들어올 때마다 새 계획으로(켜져 있을 때만, 묻지 않음).
    static func plan(_ json: String) {
        guard UserDefaults.standard.bool(forKey: key) else { return }
        UserDefaults.standard.set(json, forKey: planKey)
        schedule()
    }

    private static func schedule() {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: ids)
        guard UserDefaults.standard.bool(forKey: key),
              let data = (UserDefaults.standard.string(forKey: planKey) ?? "[]").data(using: .utf8),
              let arr = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else { return }
        let now = Date()
        for (i, o) in arr.prefix(ids.count).enumerated() {
            let ms = (o["at"] as? NSNumber)?.doubleValue ?? 0
            let when = Date(timeIntervalSince1970: ms / 1000)
            let title = (o["title"] as? String) ?? ""
            guard when > now, !title.isEmpty else { continue }
            let content = UNMutableNotificationContent()
            content.title = String(title.prefix(120))
            content.body = String(((o["body"] as? String) ?? "").prefix(240))
            content.sound = .default
            if let launch = o["launch"] as? String, !launch.isEmpty { content.userInfo = ["launch": launch] }
            let comps = Calendar.current.dateComponents([.year, .month, .day, .hour, .minute], from: when)
            center.add(UNNotificationRequest(identifier: ids[i], content: content, trigger: UNCalendarNotificationTrigger(dateMatching: comps, repeats: false)))
        }
    }
}
