import PDFKit
import UIKit
import WebKit

/// Each company keeps its own look on its own reports.
struct ReportBrand {
    let name: String
    let logo: String
    let band: UIColor
    let accent: UIColor
    let page: UIColor
    let pageHex: String
    let line: UIColor
    let muted: UIColor

    static let clhm = ReportBrand(name: "Carol Lake Hydraulics & Machining", logo: "CarolLakeHydraulicsMachiningLogo",
                                  band: .black, accent: rgb(0x00735E), page: rgb(0xEDF4F4), pageHex: "#edf4f4",
                                  line: rgb(0xD2DFE0), muted: rgb(0x4A6269))
    static let clmw = ReportBrand(name: "Carol Lake Metal Works", logo: "CarolLakeMetalWorksLogo",
                                  band: rgb(0x231F20), accent: rgb(0xCD1F3B), page: rgb(0xF3F3F4), pageHex: "#f3f3f4",
                                  line: rgb(0xD9DADC), muted: rgb(0x64656B))

    private static func rgb(_ hex: Int) -> UIColor {
        UIColor(red: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1)
    }
}

/// Turns report markup into a finished PDF. A web view is used because the system print formatter
/// leaves photos blank and breaks pages through the middle of a card.
@MainActor
final class ReportPDF: NSObject, WKNavigationDelegate {
    private static let paper = CGRect(x: 0, y: 0, width: 612, height: 792)
    private static let content = CGRect(x: 36, y: 88, width: 540, height: 655.5)
    /// The report is laid out in CSS pixels, 96 to the inch. PDF points are 72 to the inch.
    private static let layout = CGSize(width: 720, height: 874)
    private static let longest: UInt64 = 60_000_000_000

    static func render(_ markup: String, job: String, kind: String, revision: Int, sample: Bool,
                       brand: ReportBrand = .clhm, compressed: Bool = true, limit: Int = ReportPDF.largestReport) async -> Data? {
        let title: String
        switch kind {
        case "disassembly": title = "Disassembly inspection"
        case "assembly": title = "Assembly report"
        case "package": title = "Complete job package"
        default: return nil
        }
        guard let script = Bundle.main.url(forResource: "report-pages", withExtension: "js"),
              let layoutCode = try? String(contentsOf: script, encoding: .utf8) else { return nil }
        let renderer = ReportPDF()
        guard let pages = await renderer.pages(markup, layoutCode: layoutCode, brand: brand) else { return nil }
        let drawn = UIGraphicsPDFRenderer(bounds: paper).pdfData { output in
            for (index, page) in pages.enumerated() {
                output.beginPage()
                drawFrame(brand, reference: "E2 \(job)", title: "\(title), revision \(revision)", sample: sample,
                          page: index + 1, of: pages.count)
                let context = output.cgContext
                context.saveGState()
                // PDF pages are drawn from the bottom left, so the page is flipped into place.
                context.translateBy(x: content.minX, y: content.maxY)
                context.scaleBy(x: content.width / layout.width, y: -content.height / layout.height)
                context.clip(to: CGRect(origin: .zero, size: layout))
                context.drawPDFPage(page)
                context.restoreGState()
            }
        }
        return compressed ? await fitted(drawn, under: limit) : drawn
    }

    /// The system can store photos uncompressed, several megabytes each. This stores them as JPEG, so a full report can be emailed.
    /// Reports saved by earlier versions go through here when they leave the app. A small saving is not worth
    /// compressing the photos again, so those are returned as they are.
    static func compact(_ data: Data) async -> Data {
        await Task.detached(priority: .userInitiated) {
            guard let document = PDFDocument(data: data),
                  let smaller = document.dataRepresentation(options: [PDFDocumentWriteOption.saveImagesAsJPEGOption: true]),
                  smaller.count < data.count / 10 * 7, PDFDocument(data: smaller)?.pageCount == document.pageCount else { return data }
            return smaller
        }.value
    }

    /// Leaves room for videos in an email, and is well under what the report archive will store.
    static let largestReport = 15 * 1024 * 1024

    /// The smallest faithful copy: compressed photos when the system manages that, otherwise pages as pictures.
    static func fitted(_ data: Data, under limit: Int = ReportPDF.largestReport) async -> Data {
        let smaller = await compact(data)
        guard smaller.count > limit else { return smaller }
        return await pictures(smaller, under: limit) ?? smaller
    }

    /// Last resort for a report that is still too large to email: each page becomes one sharp picture.
    static func pictures(_ data: Data, under limit: Int) async -> Data? {
        await Task.detached(priority: .userInitiated) { () -> Data? in
            guard let provider = CGDataProvider(data: data as CFData), let document = CGPDFDocument(provider),
                  document.numberOfPages > 0 else { return nil }
            for (scale, quality) in [(2.6, 0.75), (2.1, 0.7), (1.7, 0.6), (1.4, 0.5)] {
                let output = PDFDocument()
                for number in 1...document.numberOfPages {
                    let added: Bool = autoreleasepool {
                        guard let page = document.page(at: number) else { return false }
                        let box = page.getBoxRect(.mediaBox), format = UIGraphicsImageRendererFormat()
                        format.scale = scale
                        format.opaque = true
                        let picture = UIGraphicsImageRenderer(size: box.size, format: format).jpegData(withCompressionQuality: quality) { canvas in
                            UIColor.white.setFill()
                            canvas.fill(CGRect(origin: .zero, size: box.size))
                            canvas.cgContext.translateBy(x: 0, y: box.height)
                            canvas.cgContext.scaleBy(x: 1, y: -1)
                            canvas.cgContext.drawPDFPage(page)
                        }
                        let options: [PDFPage.ImageInitializationOption: Any] = [.mediaBox: CGRect(origin: .zero, size: box.size), .compressionQuality: quality]
                        guard let image = UIImage(data: picture), let sheet = PDFPage(image: image, options: options) else { return false }
                        output.insert(sheet, at: output.pageCount)
                        return true
                    }
                    if !added { return nil }
                }
                if let result = output.dataRepresentation(options: [PDFDocumentWriteOption.saveImagesAsJPEGOption: true]), result.count <= limit { return result }
            }
            return nil
        }.value
    }

    private let view: WKWebView
    private var loaded: CheckedContinuation<Bool, Never>?

    override init() {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        // Only this file's layout code runs. Report content can never run as script.
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        view = WKWebView(frame: CGRect(origin: .zero, size: Self.layout), configuration: configuration)
        super.init()
        view.navigationDelegate = self
    }

    private func pages(_ markup: String, layoutCode: String, brand: ReportBrand) async -> [CGPDFPage]? {
        let limit = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.longest)
            if !Task.isCancelled { self?.stop() }
        }
        defer { limit.cancel() }
        let ready = await withCheckedContinuation { continuation in
            loaded = continuation
            view.loadHTMLString("""
                <!doctype html><html><head><meta charset="utf-8">
                <meta name="viewport" content="width=\(Int(Self.layout.width)), initial-scale=1">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
                <style>html,body{margin:0;padding:0;background:\(brand.pageHex);-webkit-text-size-adjust:100%}</style>
                </head><body>\(markup)</body></html>
                """, baseURL: nil)
        }
        guard ready else { return nil }
        let result = try? await view.callAsyncJavaScript(layoutCode + "\nreturn await layoutReportPages(width, height);",
                                                         arguments: ["width": Self.layout.width, "height": Self.layout.height],
                                                         in: nil, contentWorld: .defaultClient)
        guard let count = (result as? NSNumber)?.intValue, (1...200).contains(count) else { return nil }
        var pages: [CGPDFPage] = []
        for index in 0..<count {
            let configuration = WKPDFConfiguration()
            configuration.rect = CGRect(x: 0, y: CGFloat(index) * Self.layout.height, width: Self.layout.width, height: Self.layout.height)
            guard let data = try? await view.pdf(configuration: configuration),
                  let provider = CGDataProvider(data: data as CFData),
                  let page = CGPDFDocument(provider)?.page(at: 1) else { return nil }
            pages.append(page)
        }
        return pages
    }

    private func finishLoading(_ ready: Bool) {
        loaded?.resume(returning: ready)
        loaded = nil
    }

    private func stop() {
        view.stopLoading()
        finishLoading(false)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finishLoading(true) }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finishLoading(false) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { finishLoading(false) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { finishLoading(false) }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
    }

    private static func drawFrame(_ brand: ReportBrand, reference: String, title: String, sample: Bool, page: Int, of total: Int) {
        func label(_ value: String, x: CGFloat, y: CGFloat, size: CGFloat, colour: UIColor, right: Bool = false, centred: Bool = false) {
            let attributes: [NSAttributedString.Key: Any] = [.font: UIFont.boldSystemFont(ofSize: size), .foregroundColor: colour]
            let width = (value as NSString).size(withAttributes: attributes).width
            (value as NSString).draw(at: CGPoint(x: right ? x - width : centred ? x - width / 2 : x, y: y), withAttributes: attributes)
        }
        brand.page.setFill()
        UIRectFill(paper)
        brand.band.setFill()
        UIRectFill(CGRect(x: 0, y: 0, width: 612, height: 70))
        brand.accent.setFill()
        UIRectFill(CGRect(x: 0, y: 70, width: 612, height: 3))
        if let logo = UIImage(named: brand.logo) { logo.draw(in: CGRect(x: 28, y: 5, width: 150, height: 60)) }
        else { label(brand.name, x: 36, y: 27, size: 13, colour: .white) }
        label(reference, x: 576, y: 17, size: 15, colour: .white, right: true)
        label(title, x: 576, y: 38, size: 9, colour: UIColor(white: 0.82, alpha: 1), right: true)
        brand.line.setFill()
        UIRectFill(CGRect(x: 36, y: 756, width: 540, height: 0.7))
        label(brand.name, x: 36, y: 764, size: 8, colour: brand.muted)
        label(sample ? "Sample data. Not a production or release record." : "Inspection record. Not a release authorization.",
              x: 306, y: 764, size: 7.5, colour: brand.muted, centred: true)
        label("\(page) of \(total)", x: 576, y: 764, size: 8, colour: brand.accent, right: true)
    }
}
