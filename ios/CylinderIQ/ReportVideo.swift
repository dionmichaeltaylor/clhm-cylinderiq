import AVFoundation
import AVKit
import UIKit
import UniformTypeIdentifiers

/// Records or picks one short clip, shrinks it for email, keeps the file on the device,
/// and returns stills for the report. PDF viewers cannot be relied on to play video.
@MainActor
final class ReportVideoPicker: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    struct Clip {
        let seconds: Double
        /// JPEG data URLs: one large still, then three small ones.
        let frames: [String]
    }
    enum Outcome { case saved(Clip), cancelled, failed(String) }

    private static let longest = 30.0
    private let destination: URL
    private let done: (Outcome) -> Void

    init(destination: URL, done: @escaping (Outcome) -> Void) {
        self.destination = destination
        self.done = done
    }

    func start(camera: Bool, from presenter: UIViewController) {
        let picker = UIImagePickerController()
        if camera {
            guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
                done(.failed("This device has no camera available.")); return
            }
            let status = AVCaptureDevice.authorizationStatus(for: .video)
            guard status != .denied, status != .restricted else {
                done(.failed("Camera access is off. Turn it on in Settings, then try again.")); return
            }
            picker.sourceType = .camera
        } else {
            picker.sourceType = .photoLibrary
            picker.allowsEditing = true
        }
        picker.mediaTypes = [UTType.movie.identifier]
        if camera { picker.cameraCaptureMode = .video }
        picker.videoMaximumDuration = Self.longest
        picker.videoQuality = .typeHigh
        picker.delegate = self
        // Swiping the sheet away sends no cancel message, which would leave the video buttons waiting.
        picker.isModalInPresentation = true
        presenter.present(picker, animated: true)
    }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) {
        picker.dismiss(animated: true)
        done(.cancelled)
    }

    func imagePickerController(_ picker: UIImagePickerController,
                               didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
        let source = info[.mediaURL] as? URL
        picker.dismiss(animated: true)
        guard let source else { done(.failed("That video could not be opened.")); return }
        Task {
            do { done(.saved(try await Self.save(source, to: destination))) }
            catch { done(.failed("That video could not be saved. Try a shorter one.")) }
        }
    }

    private struct ExportFailed: Error {}

    private static func save(_ source: URL, to destination: URL) async throws -> Clip {
        let asset = AVURLAsset(url: source)
        guard let export = AVAssetExportSession(asset: asset, presetName: AVAssetExportPreset960x540) else { throw ExportFailed() }
        let full = try await asset.load(.duration)
        export.outputURL = destination
        export.outputFileType = .mp4
        export.shouldOptimizeForNetworkUse = true
        export.timeRange = CMTimeRange(start: .zero, duration: CMTimeMinimum(full, CMTime(seconds: longest, preferredTimescale: 600)))
        await export.export()
        guard export.status == .completed else {
            try? FileManager.default.removeItem(at: destination)
            throw ExportFailed()
        }
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: destination.path)
        let saved = AVURLAsset(url: destination)
        let seconds = try await saved.load(.duration).seconds
        let generator = AVAssetImageGenerator(asset: saved)
        generator.appliesPreferredTrackTransform = true
        var frames: [String] = []
        // The ends are skipped: they are usually the camera being raised or lowered.
        for (index, point) in [0.5, 0.15, 0.35, 0.8].enumerated() {
            generator.maximumSize = index == 0 ? CGSize(width: 960, height: 960) : CGSize(width: 480, height: 480)
            let image = try await generator.image(at: CMTime(seconds: seconds * point, preferredTimescale: 600)).image
            guard let jpeg = UIImage(cgImage: image).jpegData(compressionQuality: 0.72) else { throw ExportFailed() }
            frames.append("data:image/jpeg;base64," + jpeg.base64EncodedString())
        }
        return Clip(seconds: seconds, frames: frames)
    }
}

extension UIViewController {
    /// The screen currently on top, so a sheet that is already open does not block a new one.
    var topmost: UIViewController { presentedViewController?.topmost ?? self }

    func playVideo(_ url: URL) {
        let player = AVPlayerViewController()
        player.player = AVPlayer(url: url)
        topmost.present(player, animated: true) { player.player?.play() }
    }
}
