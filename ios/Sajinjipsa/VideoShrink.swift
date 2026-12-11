import AVFoundation
import Photos
import PhotosUI
import UIKit
import UniformTypeIdentifiers

/// 동영상 용량 줄이기(아이폰). 휴대폰 안에서 AVFoundation으로 MP4(H.264 + AAC)를 새로 만든다.
/// 몇 픽셀·몇 비트로 만들지는 웹 화면(video.js)이 정해서 보내고, 결과 용량을 보고 다시 만들지도 웹이 정한다.
/// 결과는 window.PhotoSokVideo.onPicked / onProgress / onDone / onError 로 알린다.
final class VideoShrink: NSObject, PHPickerViewControllerDelegate {
    private weak var host: WebViewController?
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent("video", isDirectory: true)
    private var source: URL?
    private var output: URL?
    private var job: Job?

    init(host: WebViewController) { self.host = host }

    private func emit(_ call: String) {
        DispatchQueue.main.async { self.host?.runJS("window.PhotoSokVideo && PhotoSokVideo.\(call)") }
    }

    // ---- 고르기 (사진 접근 권한 없이 고르는 아이폰 기본 창) ----
    func pick() {
        var config = PHPickerConfiguration()
        config.filter = .videos
        config.selectionLimit = 1
        config.preferredAssetRepresentationMode = .current // 고를 때 미리 변환하지 않게(빠름)
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = self
        host?.topController.present(picker, animated: true)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        picker.dismiss(animated: true)
        guard let provider = results.first?.itemProvider, provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) else {
            emit("onPicked(null)"); return
        }
        emit("onLoading()")
        let suggested = provider.suggestedName
        provider.loadFileRepresentation(forTypeIdentifier: UTType.movie.identifier) { [weak self] url, _ in
            guard let self else { return }
            guard let url else { self.emit("onError('read')"); return }
            // 받은 파일은 이 안에서만 쓸 수 있어서 바로 복사해 둔다.
            let dir = self.root.appendingPathComponent("src", isDirectory: true)
            try? FileManager.default.removeItem(at: dir)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension
            let name = Files.safeName((suggested ?? url.deletingPathExtension().lastPathComponent) + "." + ext)
            let dest = dir.appendingPathComponent(name)
            do { try FileManager.default.copyItem(at: url, to: dest) } catch { self.emit("onError('read')"); return }
            Task { await self.probe(dest) }
        }
    }

    /// 공간 확보 → 큰 동영상에서 고른 동영상(사진 보관함 권한이 있을 때). 아이클라우드에만 있으면 내려받는다.
    func load(asset: PHAsset) {
        emit("onLoading()")
        let o = PHVideoRequestOptions()
        o.isNetworkAccessAllowed = true
        o.version = .current
        o.deliveryMode = .highQualityFormat
        let original = PHAssetResource.assetResources(for: asset).first?.originalFilename
        PHImageManager.default().requestAVAsset(forVideo: asset, options: o) { [weak self] av, _, _ in
            guard let self else { return }
            guard let url = (av as? AVURLAsset)?.url else { self.emit("onError('read')"); return }
            let dir = self.root.appendingPathComponent("src", isDirectory: true)
            try? FileManager.default.removeItem(at: dir)
            try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let ext = url.pathExtension.isEmpty ? "mov" : url.pathExtension
            let stem = (original as NSString?)?.deletingPathExtension ?? url.deletingPathExtension().lastPathComponent
            let dest = dir.appendingPathComponent(Files.safeName(stem + "." + ext))
            do { try FileManager.default.copyItem(at: url, to: dest) } catch { self.emit("onError('read')"); return }
            Task { await self.probe(dest) }
        }
    }

    /// 다른 앱에서 "공유 → 사진집사"로 받은 동영상(앱 그룹 폴더에서 옮겨 온 파일).
    func receive(file: URL) {
        emit("onLoading()")
        let dir = root.appendingPathComponent("src", isDirectory: true)
        try? FileManager.default.removeItem(at: dir)
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let dest = dir.appendingPathComponent(Files.safeName(file.lastPathComponent.replacingOccurrences(of: #"^\d+_"#, with: "", options: .regularExpression)))
        do { try FileManager.default.moveItem(at: file, to: dest) } catch { emit("onError('read')"); return }
        Task { await probe(dest) }
    }

    private func probe(_ url: URL) async {
        do {
            let asset = AVURLAsset(url: url)
            guard let track = try await asset.loadTracks(withMediaType: .video).first else { emit("onError('novideo')"); return }
            let hasAudio = !(try await asset.loadTracks(withMediaType: .audio)).isEmpty
            let duration = try await asset.load(.duration)
            let (natural, transform, fps) = try await track.load(.naturalSize, .preferredTransform, .nominalFrameRate)
            let shown = natural.applying(transform)
            let size = (try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber)?.int64Value ?? 0
            let seconds = max(duration.seconds, 0.001)
            let generator = AVAssetImageGenerator(asset: asset)
            generator.appliesPreferredTrackTransform = true
            generator.maximumSize = CGSize(width: 360, height: 360)
            var thumb = ""
            if let image = try? await generator.image(at: CMTime(seconds: min(1, seconds / 2), preferredTimescale: 600)).image,
               let jpeg = UIImage(cgImage: image).jpegData(compressionQuality: 0.8) {
                thumb = "data:image/jpeg;base64," + jpeg.base64EncodedString()
            }
            let meta: [String: Any] = [
                "name": url.lastPathComponent, "size": size, "durationMs": Int(seconds * 1000),
                "width": Int(abs(shown.width).rounded()), "height": Int(abs(shown.height).rounded()),
                "fps": Int(fps.rounded()), "bitrate": Int(Double(size) * 8 / seconds), "hasAudio": hasAudio, "thumb": thumb,
            ]
            await MainActor.run {
                self.cancel()
                self.source = url
                self.emit("onPicked(\(Files.json(meta)))")
            }
        } catch {
            emit("onError('read')")
        }
    }

    // ---- 만들기 ----
    private final class Job {
        var cancelled = false
        var reader: AVAssetReader?
        var writer: AVAssetWriter?
        var background: UIBackgroundTaskIdentifier = .invalid
    }

    func encode(_ specJson: String) -> String {
        guard let source,
              let obj = try? JSONSerialization.jsonObject(with: Data(specJson.utf8)) as? [String: Any],
              let width = obj["width"] as? Int, let height = obj["height"] as? Int,
              let videoBitrate = obj["videoBitrate"] as? Int else { return Files.json("failed") }
        let audioBitrate = max(64000, obj["audioBitrate"] as? Int ?? 96000)
        let keepAudio = obj["keepAudio"] as? Bool ?? true
        var name = Files.safeName(obj["name"] as? String ?? "video.mp4")
        if !name.lowercased().hasSuffix(".mp4") { name += ".mp4" }
        cancel()
        let job = Job()
        self.job = job
        UIApplication.shared.isIdleTimerDisabled = true
        job.background = UIApplication.shared.beginBackgroundTask { [weak job] in job?.cancelled = true }
        Task.detached { [weak self] in
            guard let self else { return }
            do {
                let out = try await self.run(job: job, source: source, name: name, width: width, height: height,
                                             videoBitrate: videoBitrate, audioBitrate: audioBitrate, keepAudio: keepAudio)
                let size = (try? FileManager.default.attributesOfItem(atPath: out.path)[.size] as? NSNumber)?.int64Value ?? 0
                await MainActor.run {
                    if let old = self.output, old != out { try? FileManager.default.removeItem(at: old.deletingLastPathComponent()) }
                    self.output = out
                    self.finish(job)
                    self.emit("onDone(\(Files.json(["size": size])))")
                }
            } catch {
                await MainActor.run {
                    self.finish(job)
                    self.emit(job.cancelled ? "onError('cancelled')" : "onError('encode')")
                }
            }
        }
        return Files.json("started")
    }

    private func finish(_ job: Job) {
        if self.job === job { self.job = nil }
        UIApplication.shared.isIdleTimerDisabled = false
        if job.background != .invalid { UIApplication.shared.endBackgroundTask(job.background); job.background = .invalid }
    }

    private static var stereoLayout: Data {
        var layout = AudioChannelLayout()
        layout.mChannelLayoutTag = kAudioChannelLayoutTag_Stereo
        return Data(bytes: &layout, count: MemoryLayout<AudioChannelLayout>.size)
    }

    private func run(job: Job, source: URL, name: String, width: Int, height: Int, videoBitrate: Int, audioBitrate: Int, keepAudio: Bool) async throws -> URL {
        let asset = AVURLAsset(url: source)
        guard let videoTrack = try await asset.loadTracks(withMediaType: .video).first else { throw CocoaError(.fileReadCorruptFile) }
        let audioTrack = keepAudio ? try await asset.loadTracks(withMediaType: .audio).first : nil
        let duration = try await asset.load(.duration).seconds
        let fps = try await videoTrack.load(.nominalFrameRate)

        let dir = root.appendingPathComponent("job-\(Int(Date().timeIntervalSince1970 * 1000))", isDirectory: true)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let out = dir.appendingPathComponent(name)

        // 회전 정보를 반영하고, HDR 영상은 어디서나 보이는 보통 색(BT.709)으로 바꾼다.
        let composition = try await AVMutableVideoComposition.videoComposition(withPropertiesOf: asset)
        composition.colorPrimaries = AVVideoColorPrimaries_ITU_R_709_2
        composition.colorTransferFunction = AVVideoTransferFunction_ITU_R_709_2
        composition.colorYCbCrMatrix = AVVideoYCbCrMatrix_ITU_R_709_2

        let reader = try AVAssetReader(asset: asset)
        let videoOut = AVAssetReaderVideoCompositionOutput(videoTracks: [videoTrack], videoSettings: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange,
        ])
        videoOut.videoComposition = composition
        videoOut.alwaysCopiesSampleData = false
        guard reader.canAdd(videoOut) else { throw CocoaError(.fileReadCorruptFile) }
        reader.add(videoOut)

        let pcm: [String: Any] = [
            AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2,
            AVChannelLayoutKey: Self.stereoLayout, AVLinearPCMBitDepthKey: 16,
            AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
        ]
        var audioOut: AVAssetReaderAudioMixOutput?
        if let audioTrack {
            let o = AVAssetReaderAudioMixOutput(audioTracks: [audioTrack], audioSettings: pcm)
            o.alwaysCopiesSampleData = false
            if reader.canAdd(o) { reader.add(o); audioOut = o }
        }

        let writer = try AVAssetWriter(outputURL: out, fileType: .mp4)
        writer.shouldOptimizeForNetworkUse = true
        let videoIn = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264,
            AVVideoWidthKey: width,
            AVVideoHeightKey: height,
            AVVideoScalingModeKey: AVVideoScalingModeResizeAspectFill,
            AVVideoColorPropertiesKey: [
                AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
                AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
                AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
            ],
            AVVideoCompressionPropertiesKey: [
                AVVideoAverageBitRateKey: videoBitrate,
                AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
                AVVideoMaxKeyFrameIntervalDurationKey: 2,
                AVVideoExpectedSourceFrameRateKey: max(1, Int(fps.rounded())),
            ],
        ])
        videoIn.expectsMediaDataInRealTime = false
        guard writer.canAdd(videoIn) else { throw CocoaError(.fileWriteUnknown) }
        writer.add(videoIn)
        var audioIn: AVAssetWriterInput?
        if audioOut != nil {
            let i = AVAssetWriterInput(mediaType: .audio, outputSettings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 44100, AVNumberOfChannelsKey: 2,
                AVChannelLayoutKey: Self.stereoLayout, AVEncoderBitRateKey: audioBitrate,
            ])
            i.expectsMediaDataInRealTime = false
            if writer.canAdd(i) { writer.add(i); audioIn = i }
        }

        job.reader = reader; job.writer = writer
        guard reader.startReading(), writer.startWriting() else { throw reader.error ?? writer.error ?? CocoaError(.fileWriteUnknown) }
        writer.startSession(atSourceTime: .zero)

        var lastReport = Date.distantPast
        let report: (CMTime) -> Void = { [weak self] time in
            guard duration > 0, Date().timeIntervalSince(lastReport) > 0.3 else { return }
            lastReport = Date()
            let p = min(0.99, max(0, time.seconds / duration))
            self?.emit("onProgress(\(p))")
        }
        async let videoDone: Void = Self.pump(job: job, reader: reader, from: videoOut, to: videoIn, queue: DispatchQueue(label: "video.v"), report: report)
        if let audioOut, let audioIn {
            async let audioDone: Void = Self.pump(job: job, reader: reader, from: audioOut, to: audioIn, queue: DispatchQueue(label: "video.a"), report: nil)
            _ = await (videoDone, audioDone)
        } else {
            _ = await videoDone
        }

        if job.cancelled || reader.status == .failed || writer.status == .failed {
            reader.cancelReading()
            writer.cancelWriting()
            try? FileManager.default.removeItem(at: dir)
            throw reader.error ?? writer.error ?? CancellationError()
        }
        await writer.finishWriting()
        guard writer.status == .completed else {
            try? FileManager.default.removeItem(at: dir)
            throw writer.error ?? CocoaError(.fileWriteUnknown)
        }
        return out
    }

    private static func pump(job: Job, reader: AVAssetReader, from output: AVAssetReaderOutput, to input: AVAssetWriterInput,
                             queue: DispatchQueue, report: ((CMTime) -> Void)?) async {
        await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
            var finished = false
            input.requestMediaDataWhenReady(on: queue) {
                while input.isReadyForMoreMediaData && !finished {
                    if job.cancelled || reader.status != .reading {
                        finished = true; input.markAsFinished(); cont.resume(); return
                    }
                    guard let buffer = output.copyNextSampleBuffer() else {
                        finished = true; input.markAsFinished(); cont.resume(); return
                    }
                    report?(CMSampleBufferGetPresentationTimeStamp(buffer))
                    if !input.append(buffer) {
                        finished = true; input.markAsFinished(); cont.resume(); return
                    }
                }
            }
        }
    }

    func cancel() {
        guard let job else { return }
        job.cancelled = true
        job.reader?.cancelReading()
        self.job = nil
        finish(job)
    }

    func clear() {
        cancel()
        source = nil
        output = nil
        try? FileManager.default.removeItem(at: root)
    }

    // ---- 저장 / 보내기 ----
    func save(done: @escaping (String) -> Void) {
        guard let output else {
            return done(Files.json(["status": "failed", "message": Lang.t("저장할 파일이 없어요. 다시 처리해주세요.", "Nothing to save. Please process the file again.")]))
        }
        PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
            guard status == .authorized || status == .limited else {
                DispatchQueue.main.async {
                    done(Files.json(["status": "failed", "message": Lang.t("사진 앱에 저장하려면 설정 → 사진집사 → 사진에서 '사진 추가만'을 허용해주세요.", "To save to Photos, allow 'Add Photos Only' in Settings › Photo Butler › Photos.")]))
                }
                return
            }
            PHPhotoLibrary.shared().performChanges({
                let options = PHAssetResourceCreationOptions()
                options.originalFilename = output.lastPathComponent
                PHAssetCreationRequest.forAsset().addResource(with: .video, fileURL: output, options: options)
            }) { ok, _ in
                DispatchQueue.main.async {
                    done(ok ? Files.json(["status": "saved", "where": Lang.t("사진 앱", "Photos")])
                            : Files.json(["status": "failed", "message": Lang.t("사진 앱에 저장하지 못했어요. 다시 시도해주세요.", "Couldn't save to Photos. Please try again.")]))
                }
            }
        }
    }

    func share() -> String {
        guard let output, let host else { return Files.json(["status": "failed", "message": Lang.t("보낼 파일이 없어요.", "Nothing to send.")]) }
        DispatchQueue.main.async {
            let sheet = UIActivityViewController(activityItems: [output], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = host.view
            sheet.popoverPresentationController?.sourceRect = CGRect(x: host.view.bounds.midX, y: host.view.bounds.maxY - 80, width: 1, height: 1)
            host.topController.present(sheet, animated: true)
        }
        return Files.json(["status": "shared"])
    }
}
