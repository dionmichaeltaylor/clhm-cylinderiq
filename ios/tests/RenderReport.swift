import PDFKit
import UIKit
import WebKit

/// A tiny app that draws sample reports with the app's own PDF code, then one picture per page to look at.
@main
final class RenderReport: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        window?.rootViewController = UIViewController()
        window?.makeKeyAndVisible()
        Task { @MainActor in await draw() }
        return true
    }

    private func withCameraPhotos(_ markup: String) -> String {
        let parts = markup.components(separatedBy: "data:image/jpeg;base64,")
        return parts[0] + parts.dropFirst().enumerated().map { index, part in
            "data:image/jpeg;base64," + cameraPhoto(index) + part.drop { $0.isLetter || $0.isNumber || "+/=".contains($0) }
        }.joined()
    }

    /// Texture at every scale, like steel and grease, at the size and quality the app stores.
    private func cameraPhoto(_ seed: Int) -> String {
        let size = CGSize(width: 1400, height: 1050), format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: size, format: format).image { output in
            UIColor(hue: CGFloat(seed % 12) / 12, saturation: 0.25, brightness: 0.5, alpha: 1).setFill()
            output.fill(CGRect(origin: .zero, size: size))
            for width in [6, 24, 90, 350, 1400] {
                let height = width * 3 / 4
                var pixels = (0..<(width * height)).map { _ in UInt8.random(in: 0...255) }
                let layer = CGContext(data: &pixels, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width,
                                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!.makeImage()!
                output.cgContext.interpolationQuality = .high
                UIImage(cgImage: layer).draw(in: CGRect(origin: .zero, size: size), blendMode: .normal, alpha: width > 300 ? 0.1 : 0.3)
            }
        }
        let quality = [0.76, 0.6, 0.45, 0.3, 0.2].first { image.jpegData(compressionQuality: $0)!.count < 247_000 } ?? 0.1
        return image.jpegData(compressionQuality: quality)!.base64EncodedString()
    }

    /// The app takes its photos from a web canvas, so the same route is used here.
    @MainActor private func throughCanvas(_ markup: String) async -> String {
        let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300))
        view.loadHTMLString("<!doctype html><body></body>", baseURL: nil)
        while view.isLoading { try? await Task.sleep(nanoseconds: 20_000_000) }
        let result = try? await view.callAsyncJavaScript("""
            const parts = html.split(/(data:image\\/jpeg;base64,[A-Za-z0-9+\\/=]+)/);
            for (let i = 1; i < parts.length; i += 2) {
              const img = new Image(); img.src = parts[i]; await img.decode();
              const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
              c.getContext('2d').drawImage(img, 0, 0); parts[i] = c.toDataURL('image/jpeg', 0.5);
            }
            return parts.join('');
            """, arguments: ["html": markup], in: nil, contentWorld: .page)
        guard let html = result as? String else { print("FAIL: the canvas photos were not made"); exit(1) }
        return html
    }

    private func filters(_ data: Data) -> String {
        let text = String(decoding: data, as: Unicode.ASCII.self)
        return "\(text.components(separatedBy: "/DCTDecode").count - 1) JPEG"
    }

    /// A report saved by an earlier version must be small enough to email, and keep its text.
    @MainActor private func checkOlderReport(_ markup: String) async {
        let canvas = await throughCanvas(markup)
        guard let old = await ReportPDF.render(canvas, job: "91001-01", kind: "package", revision: 1, sample: true, compressed: false),
              let before = PDFDocument(data: old) else { print("FAIL: older report did not render"); exit(1) }
        let small = await ReportPDF.compact(old), again = await ReportPDF.compact(small)
        print("PASS: older sizes, \(old.count / 1024) KB (\(filters(old))) to \(small.count / 1024) KB (\(filters(small)))")
        guard small.count < 14_000_000, again == small, let after = PDFDocument(data: small),
              after.pageCount == before.pageCount, after.string == before.string else { print("FAIL: older report was not shrunk safely"); exit(1) }
        let started = Date()
        guard let pictures = await ReportPDF.pictures(old, under: 6_000_000), pictures.count <= 6_000_000,
              let sheets = PDFDocument(data: pictures), sheets.pageCount == before.pageCount else { print("FAIL: page pictures"); exit(1) }
        print(String(format: "PASS: older report as page pictures, %d KB, %.1f s", pictures.count / 1024, Date().timeIntervalSince(started)))
        // On a real iPad the photos can stay uncompressed, so a new report must also come out under its limit.
        guard let fresh = await ReportPDF.render(canvas, job: "91001-01", kind: "package", revision: 1, sample: true, limit: 6_000_000),
              fresh.count <= 6_000_000, PDFDocument(data: fresh)?.pageCount == before.pageCount else { print("FAIL: new report over its limit"); exit(1) }
        print("PASS: older and new reports both stay under the limit, \(fresh.count / 1024) KB")
        let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        for index in [0, 4] {
            try! sheets.page(at: index)!.thumbnail(of: CGSize(width: 1224, height: 1584), for: .mediaBox).jpegData(compressionQuality: 0.85)!
                .write(to: folder.appendingPathComponent("pictures-\(index + 1).jpg"))
        }
    }

    @MainActor private func draw() async {
        let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        for (name, brand) in [("package", ReportBrand.clhm), ("clmw", .clmw)] {
            guard let source = Bundle.main.url(forResource: name, withExtension: "html"),
                  let samples = try? String(contentsOf: source, encoding: .utf8) else { print("FAIL: \(name) is missing"); exit(1) }
            // Drawn samples compress far better than camera photos, so sizes are checked with detailed pictures.
            let markup = name == "package" ? withCameraPhotos(samples) : samples
            let started = Date()
            guard let data = await ReportPDF.render(markup, job: "91001-01", kind: name == "clmw" ? "disassembly" : name,
                                                    revision: 1, sample: true, brand: brand),
                  let pdf = PDFDocument(data: data) else { print("FAIL: \(name) did not render"); exit(1) }
            // A blank photo area would still make a valid PDF, so check that the pictures are really there.
            let photos = markup.components(separatedBy: "<img ").count - 1
            guard data.count < 14_000_000 else { print("FAIL: \(name) is \(data.count / 1024) KB, too large to email"); exit(1) }
            guard data.count > 200_000 else { print("FAIL: \(name) has \(photos) photos but is only \(data.count) bytes"); exit(1) }
            if name == "package" { await checkOlderReport(markup) }
            try! data.write(to: folder.appendingPathComponent(name + ".pdf"))
            print(String(format: "PASS: %@ report, %d pages, %d photos, %d KB, %.1f s", name, pdf.pageCount, photos,
                         data.count / 1024, Date().timeIntervalSince(started)))
            for index in 0..<pdf.pageCount {
                let image = pdf.page(at: index)!.thumbnail(of: CGSize(width: 1224, height: 1584), for: .mediaBox)
                try! image.jpegData(compressionQuality: 0.8)!.write(to: folder.appendingPathComponent(String(format: "%@-%02d.jpg", name, index + 1)))
            }
        }
        print("DONE")
        exit(0)
    }
}
