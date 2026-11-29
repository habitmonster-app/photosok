import UIKit

/// 앱이 직접 그리는 글자(저장 카드, 확인 창, 저장 안내)의 언어.
/// 웹 화면이 언어를 바꿀 때마다 PhotoSokNative.setLang(코드)로 알려 준다. 처음 값은 폰 언어.
enum Lang {
    static let supported: Set<String> = ["ko", "en", "ja", "zh", "es", "pt", "de", "fr", "id", "vi", "th", "hi", "ar"]
    static var current: String = fromPhone()
    static var isEnglish: Bool { current == "en" }
    /// 한국어면 ko, 아니면 영어 문장을 그 나라 말로(NativeL10n). {0}이 있으면 arg로 바꾼다.
    static func t(_ ko: String, _ en: String, _ arg: String? = nil) -> String {
        if current == "ko" { return ko }
        let s = current == "en" ? en : NativeL10n.t(current, en)
        if let arg = arg { return s.replacingOccurrences(of: "{0}", with: arg) }
        return s
    }
    /// 웹에서 받은 코드를 앱이 아는 코드로
    static func normalize(_ code: String) -> String { supported.contains(code) ? code : "ko" }
    static func fromPhone() -> String {
        let first = (Locale.preferredLanguages.first ?? "ko").lowercased()
        if first.hasPrefix("zh") { return (first.contains("hant") || first.contains("tw") || first.contains("hk") || first.contains("mo")) ? "zh" : "en" }
        let base = String(first.split(separator: "-").first ?? "en")
        return supported.contains(base) ? base : "en"
    }
    /// 아이패드에서는 "나의 iPad"
    static var deviceName: String { UIDevice.current.userInterfaceIdiom == .pad ? "iPad" : "iPhone" }
}
