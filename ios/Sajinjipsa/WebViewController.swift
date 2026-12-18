import UIKit
import WebKit
import AVFoundation

/// 앱 화면: 위는 웹앱, 아래는 광고 배너 자리(웹 화면을 덮지 않음).
final class WebViewController: UIViewController, WKUIDelegate, WKNavigationDelegate {
    static let start = URL(string: "app://localhost/index.html")!
    private static let bridgeMark = "__photosok_bridge__"
    private let selfTest = ProcessInfo.processInfo.arguments.contains("-selftest")

    private(set) var web: WKWebView!
    let bannerBox = UIView()
    private let stack = UIStackView()
    private(set) var theme: Theme = .dark
    private(set) lazy var ads = Ads(host: self)
    private(set) lazy var video = VideoShrink(host: self)
    private(set) lazy var photos = PhotoLibrary(host: self)
    /// 알림을 눌러 앱을 열었을 때 열 화면(daily). 웹 화면이 takeLaunch 로 한 번 가져간다.
    var pendingLaunch = ""

    override var preferredStatusBarStyle: UIStatusBarStyle { theme == .dark ? .lightContent : .darkContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(AppFiles(host: self), forURLScheme: "app")
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        if let url = Bundle.main.url(forResource: "bridge", withExtension: "js"), let source = try? String(contentsOf: url, encoding: .utf8) {
            config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }

        web = WKWebView(frame: .zero, configuration: config)
        web.uiDelegate = self
        web.navigationDelegate = self
        web.isOpaque = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.allowsBackForwardNavigationGestures = false
        #if DEBUG
        if #available(iOS 16.4, *) { web.isInspectable = true }
        #endif

        stack.axis = .vertical
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.addArrangedSubview(web)
        stack.addArrangedSubview(bannerBox)
        bannerBox.isHidden = true
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
        ])

        // 화면 왼쪽 끝에서 밀면 뒤로: 열린 창(꾸미기·자르기 등)부터 닫는다.
        let back = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(edgeBack(_:)))
        back.edges = .left
        view.addGestureRecognizer(back)

        applyTheme(.dark)
        web.load(URLRequest(url: Self.start))
        if !selfTest { ads.setup() } else { ads.setupForSelfTest() }
    }

    func didBecomeActive() { ads.applyBannerVisibility(); checkInbox() }

    // ---- 공유받기 (사진 앱 등 → 공유 → 사진집사, 1.37) ----
    // 공유 확장이 앱 그룹 폴더(Inbox)에 넣어 둔 파일을 임시 폴더(shared/)로 옮기고 웹 화면에 담게 한다.
    static let group = "group.com.habitmonster.photosok"
    static var sharedDir: URL { FileManager.default.temporaryDirectory.appendingPathComponent("shared", isDirectory: true) }
    private var pendingShared = "[]"

    func checkInbox() {
        let fm = FileManager.default
        guard let inbox = fm.containerURL(forSecurityApplicationGroupIdentifier: Self.group)?.appendingPathComponent("Inbox", isDirectory: true),
              let files = try? fm.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil).sorted(by: { $0.lastPathComponent.localizedStandardCompare($1.lastPathComponent) == .orderedAscending }),
              !files.isEmpty else { return }
        if let movie = files.first(where: { ["mov", "mp4", "m4v", "3gp"].contains($0.pathExtension.lowercased()) }) {
            runJS("window.PhotoSokVideo && PhotoSokVideo.open()")
            video.receive(file: movie)
            try? fm.removeItem(at: inbox)
            return
        }
        try? fm.removeItem(at: Self.sharedDir)
        try? fm.createDirectory(at: Self.sharedDir, withIntermediateDirectories: true)
        var list: [[String: String]] = []
        for (i, f) in files.prefix(20).enumerated() {
            let stored = "\(i)_" + f.lastPathComponent.replacingOccurrences(of: "[^\\p{L}\\p{N}._-]", with: "_", options: .regularExpression)
            guard (try? fm.moveItem(at: f, to: Self.sharedDir.appendingPathComponent(stored))) != nil else { continue }
            let name = f.lastPathComponent.replacingOccurrences(of: #"^\d+_"#, with: "", options: .regularExpression)
            list.append(["url": "app://localhost/shared/" + (stored.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? stored), "name": name, "type": AppFiles.mime(f.pathExtension).components(separatedBy: ";")[0]])
        }
        try? fm.removeItem(at: inbox)
        guard !list.isEmpty else { return }
        pendingShared = Files.json(list)
        runJS("window.PhotoSokApp && PhotoSokApp.receiveShared(\(files.count > 20))")
    }

    @objc private func edgeBack(_ g: UIScreenEdgePanGestureRecognizer) {
        guard g.state == .ended else { return }
        web.evaluateJavaScript("(window.PhotoSokBack ? window.PhotoSokBack() : false)") { [weak self] handled, _ in
            if (handled as? Bool) != true, self?.web.canGoBack == true { self?.web.goBack() }
        }
    }

    func applyTheme(_ theme: Theme) {
        self.theme = theme
        view.backgroundColor = theme.background
        view.window?.backgroundColor = theme.background
        web.backgroundColor = theme.background
        web.scrollView.backgroundColor = theme.background
        bannerBox.backgroundColor = theme.background
        setNeedsStatusBarAppearanceUpdate()
    }

    func runJS(_ script: String) {
        web.evaluateJavaScript(script, completionHandler: nil)
    }

    // ---- 웹 ↔ 앱 연결 (bridge.js 의 prompt) ----
    private func handleBridge(_ payload: String, reply: @escaping (String?) -> Void) {
        guard let data = payload.data(using: .utf8),
              let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let method = obj["m"] as? String else { return reply(nil) }
        let args = obj["a"] as? [Any] ?? []
        func str(_ i: Int) -> String { args.count > i ? (args[i] as? String ?? "\(args[i])") : "" }
        switch method {
        case "begin": reply(Files.json(Files.begin(name: str(0))))
        case "append": reply(Files.json(Files.append(id: str(0), base64: str(1))))
        case "save": Files.save(id: str(0), mime: str(1)) { result in reply(Files.json(result)) }
        case "share": reply(Files.json(share(idsJson: str(0))))
        case "setLang": Lang.current = Lang.normalize(str(0)); reply(nil)
        case "setTheme": applyTheme(str(0) == "light" ? .light : .dark); reply(nil)
        case "takeShared": let v = pendingShared; pendingShared = "[]"; reply(v)
        case "setBanner": ads.bannerWanted = (args.first as? Bool) ?? true; ads.applyBannerVisibility(); reply(nil)
        case "adBreak": let w = str(0); reply(nil); DispatchQueue.main.async { self.ads.adBreak(where: w) }
        case "showRewarded": reply(nil); DispatchQueue.main.async { self.ads.showRewarded() }
        case "adFreeUntil": reply(Files.json(ads.adFreeUntil))
        case "adsAvailable": reply(Files.json(ads.started))
        case "adPrivacyRequired": reply(Files.json(ads.privacyRequired))
        case "showAdPrivacy": reply(nil); DispatchQueue.main.async { self.ads.showPrivacy() }
        case "shutter": reply(nil); DispatchQueue.main.async { self.playShutter() }
        case "videoPick": reply(Files.json("asked")); DispatchQueue.main.async { self.video.pick() }
        case "videoEncode": reply(video.encode(str(0)))
        case "videoCancel": video.cancel(); reply(nil)
        case "videoSave": video.save { result in reply(result) }
        case "videoShare": reply(video.share())
        case "videoTakeShared": reply(Files.json(""))
        case "videoClear": video.clear(); reply(nil)
        case "askReview": reply(Files.json(ads.askReview() ? "asked" : "skip"))
        case "setFreedTotal": reply(nil)
        case "takeLaunch": let v = pendingLaunch; pendingLaunch = ""; reply(Files.json(v))
        // ---- 공간 확보·오늘의 정리 (1.37부터 아이폰도) ----
        case "mediaStatus", "videoStatus": reply(Files.json(photos.status()))
        case "requestMedia": reply(nil); photos.request()
        case "openAppSettings": reply(nil); photos.openSettings()
        case "trash", "trashVideos": reply(Files.json(photos.trash(str(0))))
        case "storeReplacement": photos.storeReplacement(uploadId: str(0), originalId: str(1)) { reply($0) }
        case "deleteOwn": reply(Files.json(photos.deleteOwn(str(0))))
        case "videoShrinkFromGallery": reply(Files.json(photos.shrinkVideo(str(0), into: video)))
        case "setDaily": reply(nil)
        case "weeklyStatus": reply(Files.json(Weekly.status()))
        case "setWeekly": reply(Files.json(Weekly.set(str(0) == "on", host: self)))
        case "openNotifySettings": reply(Files.json(Weekly.openSettings()))
        // ---- 1.39 다시 오기: 알림(켠 사람만), 광고 없는 시간 더하기 ----
        case "comebackStatus": reply(Files.json(Comeback.status()))
        case "setComeback": reply(Files.json(Comeback.set(str(0) == "on", plan: str(1), host: self)))
        case "planComeback": Comeback.plan(str(0)); reply(nil)
        case "grantAdFree": reply(Files.json(ads.grantAdFree(ms: Double(str(0)) ?? 0)))
        // ---- 의견 보내기·친구에게 알려주기·사용 기록 ----
        case "appVersion": reply(Files.json(Self.appVersion))
        case "deviceInfo": reply(Files.json("\(Self.machine) · iOS \(UIDevice.current.systemVersion)"))
        case "shareText": reply(Files.json(shareText(str(0))))
        case "logEvent": Stats.log(str(0), str(1)); reply(nil)
        case "statsOn": reply(Files.json(Stats.on))
        default: reply(nil)
        }
    }

    // 사진을 찍을 때마다 셔터음을 낸다. 무음 스위치·설정과 상관없이 항상 울리고, 끄는 방법은 없다
    // (App Store 심사 지침 2.5.14: 촬영 중임을 주변에 알려야 함).
    private var shutterPlayer: AVAudioPlayer?
    private func playShutter() {
        let session = AVAudioSession.sharedInstance()
        try? session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
        try? session.setActive(true)
        if shutterPlayer == nil {
            let url = Bundle.main.resourceURL!.appendingPathComponent("www/sounds/shutter.wav")
            shutterPlayer = try? AVAudioPlayer(contentsOf: url)
            shutterPlayer?.prepareToPlay()
        }
        if let p = shutterPlayer {
            p.volume = 1
            p.currentTime = 0
            p.play()
        } else {
            AudioServicesPlaySystemSound(1108) // 파일을 못 읽으면 시스템 카메라 셔터음
        }
    }

    private func share(idsJson: String) -> String {
        let ids = (try? JSONSerialization.jsonObject(with: Data(idsJson.utf8))) as? [String] ?? []
        let urls = ids.compactMap { Files.take($0) }
        guard !urls.isEmpty else { return Files.json(["status": "failed", "message": Lang.t("보낼 파일이 없어요.", "Nothing to send.")]) }
        DispatchQueue.main.async {
            let sheet = UIActivityViewController(activityItems: urls, applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = self.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: self.view.bounds.midX, y: self.view.bounds.maxY - 80, width: 1, height: 1)
            self.topController.present(sheet, animated: true)
        }
        return Files.json(["status": "shared"])
    }

    static var appVersion: String {
        let v = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? ""
        let b = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? ""
        return b.isEmpty ? v : "\(v) (\(b))"
    }

    /// 기종 이름(예: iPhone16,2). 의견 보내기 메일에만 쓴다.
    static var machine: String {
        var info = utsname(); uname(&info)
        return withUnsafePointer(to: &info.machine) { $0.withMemoryRebound(to: CChar.self, capacity: 1) { String(cString: $0) } }
    }

    /// 친구에게 알려주기: 앱 소개 글과 스토어 주소를 공유 창으로.
    private func shareText(_ text: String) -> String {
        guard !text.isEmpty else { return "failed" }
        DispatchQueue.main.async {
            let sheet = UIActivityViewController(activityItems: [text], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = self.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: self.view.bounds.midX, y: self.view.bounds.maxY - 80, width: 1, height: 1)
            self.topController.present(sheet, animated: true)
        }
        return "shared"
    }

    /// 알림(주간 정리)을 눌러 들어왔을 때: 오늘의 정리를 연다.
    func openLaunch(_ to: String) {
        pendingLaunch = to
        runJS("window.PhotoSokLaunch && PhotoSokLaunch.run()")
    }

    var topController: UIViewController {
        var top: UIViewController = self
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }

    // ---- WKUIDelegate: 알림창·확인창·입력창, 새 창, 카메라 ----
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        if prompt == Self.bridgeMark, frame.securityOrigin.protocol == "app" {
            handleBridge(defaultText ?? "", reply: completionHandler)
            return
        }
        let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: Lang.t("취소", "Cancel"), style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: Lang.t("확인", "OK"), style: .default) { _ in completionHandler(alert.textFields?.first?.text) })
        topController.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Lang.t("확인", "OK"), style: .default) { _ in completionHandler() })
        topController.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Lang.t("취소", "Cancel"), style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: Lang.t("확인", "OK"), style: .default) { _ in completionHandler(true) })
        topController.present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url { openOutside(url) }
        return nil
    }

    /// 얼굴 맞춰 찍기·앱 안 카메라(웹 카메라). 앱 화면에서만 허용하고, 처음 한 번은 아이폰이 권한을 묻는다.
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.protocol == "app" && type == .camera ? .grant : .deny)
    }

    // ---- WKNavigationDelegate: 앱 밖 링크는 사파리로 ----
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { return decisionHandler(.cancel) }
        switch url.scheme?.lowercased() {
        case "app", "about", "blob", "data": decisionHandler(.allow)
        default:
            if navigationAction.targetFrame?.isMainFrame != false { openOutside(url) }
            decisionHandler(.cancel)
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // 사진이 아주 크면 웹 화면이 메모리 부족으로 꺼질 수 있다. 처음 화면으로 다시 연다.
        webView.load(URLRequest(url: Self.start))
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if selfTest { runSelfTest() }
        checkInbox()
    }

    private func openOutside(_ url: URL) {
        guard let scheme = url.scheme?.lowercased(), ["http", "https", "mailto", "tel"].contains(scheme) else { return }
        UIApplication.shared.open(url)
    }

    // ---- 자동 점검 (깃허브 빌드 서버의 시뮬레이터에서만, -selftest) ----
    private func runSelfTest() {
        let body = """
        const r = {};
        try {
          await new Promise(res => setTimeout(res, 1500));
          r.secure = window.isSecureContext;
          r.camera = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
          r.bridge = typeof (window.PhotoSokNative && PhotoSokNative.begin);
          r.app = !!window.PhotoSokApp;
          r.inApp = document.documentElement.classList.contains('in-app');
          r.adFreeCard = !!document.getElementById('adFreeCard');
          const clean = document.getElementById('cleanTile');
          r.cleanTile = clean ? getComputedStyle(clean).display : 'none';
          const vt = document.getElementById('videoTile'); r.videoTile = vt ? (vt.hidden ? 'hidden' : 'shown') : 'none';
          r.wasm = typeof WebAssembly;
          r.indexedDB = await new Promise(res => { try { const q = indexedDB.open('selftest'); q.onsuccess = () => res('ok'); q.onerror = () => res('error'); } catch (e) { res('throw ' + e); } });
          r.worker = await new Promise(res => { try { const w = new Worker('heic-worker.js', { type: 'module' }); w.onerror = e => res('error ' + (e.message || '')); setTimeout(() => { w.terminate(); res('ok'); }, 1500); } catch (e) { res('throw ' + e); } });
          r.fetch = (await fetch('vendor/CHECKSUMS.json')).status;
          r.fonts = document.fonts ? document.fonts.status : '';
          const pdf = new Blob(['%PDF-1.4 selftest'], { type: 'application/pdf' });
          r.save = await PhotoSokApp.save(pdf, 'selftest.pdf');
          // 1.37 공간 확보(사진 보관함): 권한·목록·썸네일·원본
          try {
            r.media = PhotoSokNative.mediaStatus();
            const recent = await (await fetch('media/list/recent/10.json')).json();
            const big = await (await fetch('media/list/big/0.json')).json();
            r.mediaRecent = recent.length; r.mediaBig = big.length; r.mediaSize = recent[0] && recent[0].size;
            if (recent[0]) {
              r.thumb = (await fetch('media/thumb/' + recent[0].id + '/200')).status;
              r.full = (await fetch('media/full/' + recent[0].id)).status;
            }
          } catch (e) { r.mediaError = String(e); }
          r.errors = (window.__selftestErrors || []).slice(0, 5);
        } catch (e) { r.error = String(e && e.stack || e); }
        return JSON.stringify(r);
        """
        web.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value): print("SELFTEST_RESULT \(value)")
            case .failure(let error): print("SELFTEST_RESULT {\"error\":\"\(error.localizedDescription)\"}")
            }
            fflush(stdout)
            // 화면 사진용: 3초 뒤 첫 소개를 건너뛰어 처음 화면을 보인다.
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
                self.runJS("document.getElementById('obSkip') && document.getElementById('obSkip').click()")
            }
        }
    }
}

/// 시간이 걸리는 응답(사진 보관함)을 다른 줄에서 만들어 돌려줄 때 쓴다. 웹 화면이 그새 요청을 멈췄으면 아무것도 하지 않는다.
final class WKURLSchemeTaskBox {
    private let task: WKURLSchemeTask
    private(set) var stopped = false
    var finished: (() -> Void)?
    init(_ task: WKURLSchemeTask) { self.task = task }
    func stop() { stopped = true }
    func respond(url: URL, status: Int, mime: String, data: Data) {
        DispatchQueue.main.async {
            guard !self.stopped else { return }
            let headers = ["Content-Type": mime, "Content-Length": "\(data.count)", "Cache-Control": "no-cache"]
            self.task.didReceive(HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!)
            self.task.didReceive(data)
            self.task.didFinish()
            self.stopped = true
            self.finished?(); self.finished = nil
        }
    }
}

/// 앱 안의 웹 파일(www/)을 app://localhost/ 주소로 준다. 모듈 스크립트·wasm 이 동작하도록 형식(MIME)을 정확히 붙인다.
/// app://localhost/media/… 는 사진 보관함(공간 확보·오늘의 정리, PhotoLibrary)이 답한다.
final class AppFiles: NSObject, WKURLSchemeHandler {
    private let root = Bundle.main.resourceURL!.appendingPathComponent("www", isDirectory: true)
    private weak var host: WebViewController?
    private var running: [ObjectIdentifier: WKURLSchemeTaskBox] = [:]

    init(host: WebViewController) { self.host = host }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        var path = url.path
        while path.hasPrefix("/") { path.removeFirst() }
        if path.hasPrefix("shared/") {
            let name = String(path.dropFirst("shared/".count))
            let file = WebViewController.sharedDir.appendingPathComponent(name).standardizedFileURL
            guard file.path.hasPrefix(WebViewController.sharedDir.standardizedFileURL.path), let data = try? Data(contentsOf: file) else {
                task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!)
                task.didReceive(Data("Not Found".utf8)); task.didFinish(); return
            }
            task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": Self.mime(file.pathExtension), "Content-Length": "\(data.count)"])!)
            task.didReceive(data); task.didFinish(); return
        }
        if path.hasPrefix("media/"), let host {
            let box = WKURLSchemeTaskBox(task)
            let key = ObjectIdentifier(task)
            running[key] = box
            box.finished = { [weak self] in self?.running.removeValue(forKey: key) }
            host.photos.handle(path: String(path.dropFirst("media/".count)), url: url, task: box)
            return
        }
        if path.isEmpty || path.hasSuffix("/") { path += "index.html" }
        let file = root.appendingPathComponent(path).standardizedFileURL
        guard file.path.hasPrefix(root.standardizedFileURL.path),
              let data = try? Data(contentsOf: file, options: .mappedIfSafe) else {
            let response = HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "text/plain"])!
            task.didReceive(response); task.didReceive(Data("Not Found".utf8)); task.didFinish()
            return
        }
        let headers = ["Content-Type": Self.mime(file.pathExtension), "Content-Length": "\(data.count)", "Cache-Control": "no-cache"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        running.removeValue(forKey: ObjectIdentifier(task))?.stop()
    }

    static func mime(_ ext: String) -> String {
        switch ext.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "webmanifest": return "application/json"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "webp": return "image/webp"
        case "heic": return "image/heic"
        case "heif": return "image/heif"
        case "gif": return "image/gif"
        case "wasm": return "application/wasm"
        case "pdf": return "application/pdf"
        case "zip": return "application/zip"
        case "otf": return "font/otf"
        case "ttf": return "font/ttf"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "md", "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}
