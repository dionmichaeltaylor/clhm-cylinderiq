import UIKit

/// Each company keeps its own look on its own reports.
struct ReportBrand {
    let name: String
    let logo: String
    let band: UIColor
    let accent: UIColor
    let page: UIColor
    let line: UIColor
    let muted: UIColor

    static let clhm = ReportBrand(name: "Carol Lake Hydraulics & Machining", logo: "CarolLakeHydraulicsMachiningLogo",
                                  band: .black, accent: rgb(0x00735E), page: rgb(0xEDF4F4),
                                  line: rgb(0xD2DFE0), muted: rgb(0x4A6269))
    static let clmw = ReportBrand(name: "Carol Lake Metal Works", logo: "CarolLakeMetalWorksLogo",
                                  band: rgb(0x231F20), accent: rgb(0xCD1F3B), page: rgb(0xF3F3F4),
                                  line: rgb(0xD9DADC), muted: rgb(0x64656B))

    private static func rgb(_ hex: Int) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
}

@MainActor
enum ReportPDF {
    static func render(_ markup: String, job: String, kind: String, revision: Int, sample: Bool,
                       brand: ReportBrand = .clhm) -> Data? {
        let title: String
        switch kind {
        case "disassembly": title = "Disassembly inspection"
        case "assembly": title = "Assembly report"
        case "package": title = "Complete job package"
        default: return nil
        }
        let formatter = UIMarkupTextPrintFormatter(markupText: """
            <!doctype html><html><head><meta charset="utf-8"><style>
            html,body{margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}
            </style></head><body>\(markup)</body></html>
            """)
        let pages = Pages(reference: "E2 \(job)", title: "\(title), revision \(revision)", sample: sample, brand: brand)
        pages.addPrintFormatter(formatter, startingAtPageAt: 0)
        let count = pages.numberOfPages
        guard (1...150).contains(count) else { return nil }
        pages.pageTotal = count
        pages.prepare(forDrawingPages: NSRange(location: 0, length: count))
        return UIGraphicsPDFRenderer(bounds: pages.paperRect).pdfData { context in
            for page in 0..<count {
                context.beginPage()
                pages.drawPage(at: page, in: pages.paperRect)
            }
        }
    }

    private final class Pages: UIPrintPageRenderer {
        let reference: String
        let title: String
        let sample: Bool
        let brand: ReportBrand
        let logo: UIImage?
        var pageTotal = 1

        init(reference: String, title: String, sample: Bool, brand: ReportBrand) {
            self.reference = reference
            self.title = title
            self.sample = sample
            self.brand = brand
            logo = UIImage(named: brand.logo)
            super.init()
        }

        override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 612, height: 792) }
        override var printableRect: CGRect { CGRect(x: 36, y: 88, width: 540, height: 656) }

        override func drawPage(at pageIndex: Int, in printableRect: CGRect) {
            // Background first: the report's cards are drawn on top of it.
            brand.page.setFill()
            UIRectFill(paperRect)
            super.drawPage(at: pageIndex, in: printableRect)
            brand.band.setFill()
            UIRectFill(CGRect(x: 0, y: 0, width: 612, height: 70))
            brand.accent.setFill()
            UIRectFill(CGRect(x: 0, y: 70, width: 612, height: 3))
            if let logo { logo.draw(in: CGRect(x: 28, y: 5, width: 150, height: 60)) }
            else { label(brand.name, x: 36, y: 27, size: 13, colour: .white) }
            label(reference, x: 576, y: 17, size: 15, colour: .white, right: true)
            label(title, x: 576, y: 38, size: 9, colour: UIColor(white: 0.82, alpha: 1), right: true)
            brand.line.setFill()
            UIRectFill(CGRect(x: 36, y: 756, width: 540, height: 0.7))
            label(brand.name, x: 36, y: 764, size: 8, colour: brand.muted)
            label(sample ? "Sample data. Not a production or release record." : "Inspection record. Not a release authorization.",
                  x: 306, y: 764, size: 7.5, colour: brand.muted, centred: true)
            label("\(pageIndex + 1) of \(pageTotal)", x: 576, y: 764, size: 8, colour: brand.accent, right: true)
        }

        private func label(_ value: String, x: CGFloat, y: CGFloat, size: CGFloat, colour: UIColor,
                           right: Bool = false, centred: Bool = false) {
            let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: size), .foregroundColor: colour]
            let width = (value as NSString).size(withAttributes: attributes).width
            (value as NSString).draw(at: CGPoint(x: right ? x - width : centred ? x - width / 2 : x, y: y), withAttributes: attributes)
        }
    }
}
