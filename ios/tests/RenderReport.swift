import PDFKit
import UIKit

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

    @MainActor private func draw() async {
        let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        for (name, brand) in [("package", ReportBrand.clhm), ("clmw", .clmw)] {
            guard let source = Bundle.main.url(forResource: name, withExtension: "html"),
                  let markup = try? String(contentsOf: source, encoding: .utf8) else { print("FAIL: \(name) is missing"); exit(1) }
            let started = Date()
            guard let data = await ReportPDF.render(markup, job: "91001-01", kind: name == "clmw" ? "disassembly" : name,
                                                    revision: 1, sample: true, brand: brand),
                  let pdf = PDFDocument(data: data) else { print("FAIL: \(name) did not render"); exit(1) }
            // A blank photo area would still make a valid PDF, so check that the pictures are really there.
            let photos = markup.components(separatedBy: "<img ").count - 1
            guard data.count > 200_000 else { print("FAIL: \(name) has \(photos) photos but is only \(data.count) bytes"); exit(1) }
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
