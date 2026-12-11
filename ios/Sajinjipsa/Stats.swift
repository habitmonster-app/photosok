import FirebaseAnalytics
import FirebaseCore
import Foundation

/// 사용 기록(파이어베이스 애널리틱스). 앱 안에 GoogleService-Info.plist 가 있을 때만 켜진다. 없으면 아무것도 보내지 않는다.
/// 사진·파일 이름·내용은 보내지 않고, "어떤 기능을 몇 번 썼는지" 같은 이벤트 이름과 숫자만 보낸다.
enum Stats {
    private(set) static var on = false

    static func start() {
        guard Bundle.main.path(forResource: "GoogleService-Info", ofType: "plist") != nil else { return }
        FirebaseApp.configure()
        on = true
    }

    /// 웹 화면에서 온 이벤트. paramsJson 은 {"tool":"compress","count":3} 같은 모양.
    static func log(_ name: String, _ paramsJson: String) {
        guard on else { return }
        let clean = String(name.lowercased().map { $0.isLetter || $0.isNumber ? $0 : "_" }.prefix(40))
        guard let first = clean.first, first.isLetter else { return }
        var params: [String: Any] = [:]
        if let obj = (try? JSONSerialization.jsonObject(with: Data(paramsJson.utf8))) as? [String: Any] {
            for (k, v) in obj {
                let key = String(k.lowercased().map { $0.isLetter || $0.isNumber ? $0 : "_" }.prefix(40))
                if let n = v as? NSNumber { params[key] = n } else { params[key] = String("\(v)".prefix(100)) }
            }
        }
        Analytics.logEvent(clean, parameters: params.isEmpty ? nil : params)
    }
}
