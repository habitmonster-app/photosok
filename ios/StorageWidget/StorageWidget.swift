import WidgetKit
import SwiftUI

// 사진집사 홈 화면 위젯(1.34): 아이폰에 남은 저장공간을 보여 준다. 누르면 사진집사가 열린다.
// 권한이 필요 없고, 인터넷도 쓰지 않는다. 숫자는 30분마다, 그리고 앱을 나갈 때 새로 맞춘다.

struct StorageEntry: TimelineEntry {
    let date: Date
    let free: Int64
    let total: Int64
}

struct StorageProvider: TimelineProvider {
    static func read() -> StorageEntry {
        let url = URL(fileURLWithPath: NSHomeDirectory())
        let v = try? url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeTotalCapacityKey])
        let free = v?.volumeAvailableCapacityForImportantUsage ?? 0
        let total = Int64(v?.volumeTotalCapacity ?? 0)
        return StorageEntry(date: Date(), free: free, total: total)
    }
    func placeholder(in context: Context) -> StorageEntry { StorageEntry(date: Date(), free: 42_000_000_000, total: 128_000_000_000) }
    func getSnapshot(in context: Context, completion: @escaping (StorageEntry) -> Void) {
        completion(context.isPreview ? placeholder(in: context) : Self.read())
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<StorageEntry>) -> Void) {
        let entry = Self.read()
        completion(Timeline(entries: [entry], policy: .after(Date().addingTimeInterval(30 * 60))))
    }
}

/// 위젯 글자(폰 언어를 따름).
enum WL {
    static let lang: String = {
        let raw = (Locale.preferredLanguages.first ?? "en").lowercased()
        if raw.hasPrefix("zh") { return (raw.contains("hant") || raw.contains("tw") || raw.contains("hk") || raw.contains("mo")) ? "zh" : "en" }
        return String(raw.prefix(2))
    }()
    // 제목, "전체 X 중", 아래 안내, 위젯 고르는 화면의 이름·설명
    static let T: [String: [String]] = [
        "ko": ["남은 저장공간", "전체 %@ 중", "눌러서 사진집사 열기", "남은 저장공간", "아이폰에 남은 저장공간을 홈 화면에서 바로 봐요."],
        "en": ["Storage left", "of %@", "Tap to open Photo Butler", "Storage left", "See how much storage is left on your iPhone."],
        "ja": ["空き容量", "全体 %@ 中", "タップしてPhoto Butlerを開く", "空き容量", "iPhoneの空き容量をホーム画面で確認できます。"],
        "zh": ["剩餘空間", "共 %@", "點一下開啟 Photo Butler", "剩餘空間", "在主畫面查看 iPhone 剩餘的儲存空間。"],
        "es": ["Espacio libre", "de %@", "Toca para abrir Photo Butler", "Espacio libre", "Mira cuánto almacenamiento le queda a tu iPhone."],
        "pt": ["Espaço livre", "de %@", "Toque para abrir o Photo Butler", "Espaço livre", "Veja quanto armazenamento resta no seu iPhone."],
        "de": ["Freier Speicher", "von %@", "Tippen, um Photo Butler zu öffnen", "Freier Speicher", "Zeigt, wie viel Speicher auf deinem iPhone noch frei ist."],
        "fr": ["Espace libre", "sur %@", "Touchez pour ouvrir Photo Butler", "Espace libre", "Voyez l'espace de stockage restant sur votre iPhone."],
        "id": ["Sisa penyimpanan", "dari %@", "Ketuk untuk membuka Photo Butler", "Sisa penyimpanan", "Lihat sisa penyimpanan iPhone Anda."],
        "vi": ["Dung lượng trống", "trên %@", "Chạm để mở Photo Butler", "Dung lượng trống", "Xem dung lượng còn trống trên iPhone."],
        "th": ["พื้นที่ว่าง", "จาก %@", "แตะเพื่อเปิด Photo Butler", "พื้นที่ว่าง", "ดูพื้นที่เก็บข้อมูลที่เหลือใน iPhone"],
        "hi": ["खाली स्टोरेज", "%@ में से", "Photo Butler खोलने के लिए टैप करें", "खाली स्टोरेज", "अपने iPhone में बचा स्टोरेज देखें।"],
        "ar": ["المساحة المتبقية", "من %@", "انقر لفتح Photo Butler", "المساحة المتبقية", "اعرف المساحة المتبقية في iPhone."],
    ]
    static func t(_ i: Int) -> String { (T[lang] ?? T["en"]!)[i] }
}

/// 1.5GB, 820MB처럼 짧게(설정 앱처럼 1000 단위).
func shortSize(_ b: Int64) -> String {
    let d = Double(b)
    if d >= 1e9 { let gb = d / 1e9; return gb >= 100 ? String(format: "%.0fGB", gb) : String(format: "%.1fGB", gb).replacingOccurrences(of: ".0GB", with: "GB") }
    if d >= 1e6 { return String(format: "%.0fMB", d / 1e6) }
    return String(format: "%.0fKB", max(1, d / 1e3))
}

private let lime = Color(red: 0xC8 / 255, green: 0xF0 / 255, blue: 0x4A / 255)

struct StorageWidgetView: View {
    let entry: StorageEntry
    @Environment(\.widgetFamily) var family
    @Environment(\.colorScheme) var scheme

    var used: Double { entry.total > 0 ? Double(entry.total - entry.free) / Double(entry.total) : 0 }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(WL.t(0)).font(.caption).fontWeight(.semibold).foregroundStyle(.secondary).lineLimit(1)
            Text(shortSize(entry.free)).font(.system(size: family == .systemSmall ? 30 : 34, weight: .heavy)).minimumScaleFactor(0.6).lineLimit(1)
            Text(String(format: WL.t(1), shortSize(entry.total))).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
            GeometryReader { g in
                ZStack(alignment: .leading) {
                    Capsule().fill(Color.secondary.opacity(0.25))
                    Capsule().fill(lime).frame(width: max(6, g.size.width * used))
                }
            }.frame(height: 6).padding(.top, 4)
            if family != .systemSmall {
                Text(WL.t(2)).font(.caption).fontWeight(.bold).foregroundStyle(scheme == .dark ? lime : Color(red: 0.3, green: 0.42, blue: 0)).padding(.top, 4).lineLimit(1)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .widgetBackground()
    }
}

extension View {
    /// iOS 17부터는 위젯 배경을 이렇게 지정해야 한다. 16에서는 패딩만.
    @ViewBuilder func widgetBackground() -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            self.containerBackground(for: .widget) { Color(UIColor.systemBackground) }
        } else {
            self.padding().background(Color(UIColor.systemBackground))
        }
    }
}

@main
struct StorageWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "StorageWidget", provider: StorageProvider()) { entry in
            StorageWidgetView(entry: entry)
        }
        .configurationDisplayName(WL.t(3))
        .description(WL.t(4))
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}
