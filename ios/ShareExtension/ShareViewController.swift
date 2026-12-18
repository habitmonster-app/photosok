import UIKit
import UniformTypeIdentifiers

/// 사진 앱 등에서 "공유 → 사진집사"를 누르면 열리는 작은 창(1.37).
/// 고른 사진·PDF(최대 20개) 또는 동영상(1개)을 앱 그룹 폴더(Inbox)에 복사해 두고,
/// 사진집사 앱을 열면(또는 "사진집사 열기"를 누르면) 앱이 그 파일을 바로 담는다. 파일은 휴대폰 밖으로 보내지 않는다.
final class ShareViewController: UIViewController {
    static let group = "group.com.habitmonster.photosok"
    private let card = UIView()
    private let label = UILabel()
    private let openButton = UIButton(type: .system)
    private let closeButton = UIButton(type: .system)
    private let spinner = UIActivityIndicatorView(style: .medium)

    private var ko: Bool { (Locale.preferredLanguages.first ?? "").hasPrefix("ko") }
    private func t(_ k: String, _ e: String) -> String { ko ? k : e }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor.black.withAlphaComponent(0.35)
        card.backgroundColor = .secondarySystemBackground
        card.layer.cornerRadius = 22
        card.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(card)

        label.numberOfLines = 0
        label.textAlignment = .center
        label.font = .systemFont(ofSize: 17, weight: .semibold)
        label.text = t("사진집사에 담는 중…", "Adding to Photo Butler…")

        openButton.setTitle(t("사진집사 열기", "Open Photo Butler"), for: .normal)
        openButton.titleLabel?.font = .systemFont(ofSize: 17, weight: .bold)
        openButton.backgroundColor = UIColor(red: 0xC8 / 255, green: 0xF0 / 255, blue: 0x4A / 255, alpha: 1)
        openButton.setTitleColor(.black, for: .normal)
        openButton.layer.cornerRadius = 14
        openButton.isHidden = true
        openButton.addTarget(self, action: #selector(openApp), for: .touchUpInside)

        closeButton.setTitle(t("닫기", "Close"), for: .normal)
        closeButton.addTarget(self, action: #selector(close), for: .touchUpInside)

        let stack = UIStackView(arrangedSubviews: [spinner, label, openButton, closeButton])
        stack.axis = .vertical
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        card.addSubview(stack)
        NSLayoutConstraint.activate([
            card.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            card.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 28),
            card.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -28),
            stack.topAnchor.constraint(equalTo: card.topAnchor, constant: 24),
            stack.bottomAnchor.constraint(equalTo: card.bottomAnchor, constant: -16),
            stack.leadingAnchor.constraint(equalTo: card.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: card.trailingAnchor, constant: -20),
            openButton.heightAnchor.constraint(equalToConstant: 52),
        ])
        spinner.startAnimating()
        Task { await receive() }
    }

    private func inbox() -> URL? {
        guard let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Self.group) else { return nil }
        return root.appendingPathComponent("Inbox", isDirectory: true)
    }

    private func receive() async {
        guard let inbox = inbox() else { return finish(t("사진집사를 먼저 한 번 열어 주세요.", "Please open Photo Butler once first."), ok: false) }
        try? FileManager.default.removeItem(at: inbox)
        try? FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true)
        let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
        var count = 0, index = 0
        for p in providers {
            guard count < 20 else { break }
            let type: UTType? = [UTType.movie, .pdf, .image].first { p.hasItemConformingToTypeIdentifier($0.identifier) }
            guard let type else { continue }
            if type == .movie && count > 0 { continue }
            if let url = await load(p, type) {
                index += 1
                let name = "\(index)_" + url.lastPathComponent.replacingOccurrences(of: "/", with: "_")
                if (try? FileManager.default.copyItem(at: url, to: inbox.appendingPathComponent(name))) != nil { count += 1 }
                if type == .movie { break }
            }
        }
        if count == 0 { return finish(t("담을 수 있는 사진이 없어요.", "Nothing to add."), ok: false) }
        finish(t("\(count)개를 담았어요.\n사진집사를 열면 바로 보여요.", "Added \(count).\nOpen Photo Butler to continue."), ok: true)
    }

    private func load(_ p: NSItemProvider, _ type: UTType) async -> URL? {
        await withCheckedContinuation { cont in
            p.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url else { return cont.resume(returning: nil) }
                // 받은 파일은 이 안에서만 쓸 수 있어서 임시 폴더로 복사해 둔다.
                let tmp = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                try? FileManager.default.createDirectory(at: tmp, withIntermediateDirectories: true)
                let dest = tmp.appendingPathComponent(url.lastPathComponent)
                cont.resume(returning: (try? FileManager.default.copyItem(at: url, to: dest)) != nil ? dest : nil)
            }
        }
    }

    private func finish(_ text: String, ok: Bool) {
        DispatchQueue.main.async {
            self.spinner.stopAnimating(); self.spinner.isHidden = true
            self.label.text = text
            self.openButton.isHidden = !ok
        }
    }

    /// 사진집사 앱 열기(sajinjipsa://shared). 공유 창에서 다른 앱을 여는 공식 방법이 없어서
    /// 화면 사슬에서 UIApplication 을 찾아 연다. 안 되면 안내 글대로 사람이 직접 열면 된다.
    @objc private func openApp() {
        guard let url = URL(string: "sajinjipsa://shared") else { return }
        var r: UIResponder? = self
        while let next = r {
            if let app = next as? UIApplication {
                app.open(url, options: [:], completionHandler: nil)
                break
            }
            r = next.next
        }
        close()
    }

    @objc private func close() {
        extensionContext?.completeRequest(returningItems: nil)
    }
}
