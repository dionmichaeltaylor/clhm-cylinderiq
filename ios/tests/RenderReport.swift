import PDFKit
import UIKit

/// Draws sample reports with the app's own PDF code, and one PNG per page to look at.
@main
struct RenderReport {
    @MainActor static func main() {
        let folder = URL(fileURLWithPath: CommandLine.arguments[1])
        for (name, brand) in [("package", ReportBrand.clhm), ("clmw", .clmw)] {
            guard let markup = try? String(contentsOf: folder.appendingPathComponent(name + ".html"), encoding: .utf8),
                  let data = ReportPDF.render(markup, job: "91001-01", kind: name == "clmw" ? "disassembly" : name,
                                              revision: 1, sample: true, brand: brand),
                  let pdf = PDFDocument(data: data) else { print("FAIL: \(name)"); exit(1) }
            try! data.write(to: folder.appendingPathComponent(name + ".pdf"))
            print("PASS: \(name) report, \(pdf.pageCount) pages, \(data.count / 1024) KB")
            for index in 0..<pdf.pageCount {
                let image = pdf.page(at: index)!.thumbnail(of: CGSize(width: 1224, height: 1584), for: .mediaBox)
                try! image.jpegData(compressionQuality: 0.8)!.write(to: folder.appendingPathComponent(String(format: "%@-%02d.jpg", name, index + 1)))
            }
        }
        exit(0)
    }
}
