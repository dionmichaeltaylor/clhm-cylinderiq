import SwiftUI
import UIKit
import WebKit
import VisionKit

@main
struct CylinderIQApp: App {
    @State private var scanRequest = false
    var body: some Scene {
        WindowGroup {
            CylinderWorkbench(scanRequest: $scanRequest)
                .safeAreaInset(edge: .top, spacing: 0) {
                    HStack {
                        Text("CylinderIQ").font(.headline).foregroundStyle(.white)
                        Spacer()
                        Button { scanRequest = true } label: {
                            Label("Scan QR", systemImage: "qrcode.viewfinder")
                                .padding(.vertical, 5)
                        }
                        .tint(Color(red: 0.48, green: 0.89, blue: 0.77))
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 5)
                    .background(Color(red: 0.063, green: 0.106, blue: 0.133))
                }
                .background(Color(red: 0.063, green: 0.106, blue: 0.133))
                .statusBarHidden(false)
        }
    }
}

struct CylinderWorkbench: UIViewRepresentable {
    @Binding var scanRequest: Bool
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "CylinderIQ-Demo"
        let bridge = config.userContentController
        bridge.add(context.coordinator, name: "printCylinderIQ")
        bridge.add(context.coordinator, name: "shareCylinderIQ")
        bridge.addUserScript(WKUserScript(source: """
            window.print = function() {
                const report = document.getElementById('print');
                if (report && report.innerHTML.trim()) {
                    window.webkit.messageHandlers.printCylinderIQ.postMessage(report.innerHTML);
                }
            };
            """, injectionTime: .atDocumentEnd, forMainFrameOnly: true))

        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.uiDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = UIColor(red: 0.063, green: 0.106, blue: 0.133, alpha: 1)
        if let page = Bundle.main.url(forResource: "index", withExtension: "html") {
            context.coordinator.bundleRoot = page.deletingLastPathComponent().standardizedFileURL
            context.coordinator.reportWebView = view
            view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        } else {
            view.loadHTMLString("<h1>Prototype resources are missing</h1>", baseURL: nil)
        }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        guard scanRequest else { return }
        DispatchQueue.main.async {
            guard scanRequest else { return }
            scanRequest = false
            context.coordinator.presentScanner(from: view)
        }
    }
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "printCylinderIQ")
        view.configuration.userContentController.removeScriptMessageHandler(forName: "shareCylinderIQ")
        view.stopLoading()
        view.uiDelegate = nil
        view.navigationDelegate = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler, DataScannerViewControllerDelegate {
        var bundleRoot: URL?
        weak var scannerWebView: WKWebView?
        weak var reportWebView: WKWebView?

        private class PDFPages: UIPrintPageRenderer {
            override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 612, height: 792) }
            override var printableRect: CGRect { paperRect.insetBy(dx: 36, dy: 36) }
        }

        private func sharePDF(_ formatter: UIPrintFormatter) {
            guard let webView = reportWebView, let vc = webView.window?.rootViewController else { return }
            let pages = PDFPages()
            pages.addPrintFormatter(formatter, startingAtPageAt: 0)
            let count = pages.numberOfPages
            guard (1...60).contains(count) else { return }
            pages.prepare(forDrawingPages: NSRange(location: 0, length: count))
            let pdf = UIGraphicsPDFRenderer(bounds: pages.paperRect).pdfData { context in
                for i in 0..<count {
                    context.beginPage()
                    pages.drawPage(at: i, in: pages.paperRect)
                }
            }
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
            let url = folder.appendingPathComponent("CylinderIQ-DEMO-report.pdf")
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                try pdf.write(to: url, options: [.atomic, .completeFileProtection])
            } catch {
                try? FileManager.default.removeItem(at: folder)
                let alert = UIAlertController(title: "Couldn’t prepare PDF", message: "Try Print report instead.", preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                vc.present(alert, animated: true)
                return
            }
            let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
            share.popoverPresentationController?.sourceView = webView
            share.popoverPresentationController?.sourceRect = CGRect(x: webView.bounds.midX, y: webView.bounds.midY, width: 1, height: 1)
            share.completionWithItemsHandler = { _, _, _, _ in try? FileManager.default.removeItem(at: folder) }
            vc.present(share, animated: true)
        }

        func presentScanner(from webView: WKWebView) {
            guard let presenter = webView.window?.rootViewController,
                  presenter.presentedViewController == nil else { return }
            guard DataScannerViewController.isSupported && DataScannerViewController.isAvailable else {
                let alert = UIAlertController(title: "QR scanning unavailable", message: "Use Start manually or Simulate QR launch in the workbench.", preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                presenter.present(alert, animated: true)
                return
            }
            scannerWebView = webView
            let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], qualityLevel: .balanced, recognizesMultipleItems: false, isGuidanceEnabled: true, isHighlightingEnabled: true)
            scanner.delegate = self
            let controller = UINavigationController(rootViewController: scanner)
            scanner.navigationItem.title = "Scan the CylinderIQ sample tag"
            scanner.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak controller] _ in controller?.dismiss(animated: true) })
            presenter.present(controller, animated: true) { [weak scanner] in try? scanner?.startScanning() }
        }
        func dataScanner(_ dataScanner: DataScannerViewController, didTapOn item: RecognizedItem) {
            guard case .barcode(let barcode) = item, let payload = barcode.payloadStringValue else { return }
            let demoTags: Set<String> = ["cylinderiq://job/CLHM-DEMO-EX17", "https://clhm-inspect-device-demo.clmw-6888.chatgpt.site/?tag=CLHM-DEMO-EX17"]
            guard demoTags.contains(payload) else {
                let alert = UIAlertController(title: "Tag not recognized", message: "Only the fictional CylinderIQ tag is enabled in this build. Try manual start.", preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                dataScanner.present(alert, animated: true)
                return
            }
            dataScanner.stopScanning()
            dataScanner.dismiss(animated: true) { [weak self] in self?.scannerWebView?.evaluateJavaScript("act('scan')") }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let target = action.request.url else { decisionHandler(.cancel); return }
            if target.absoluteString == "about:blank" { decisionHandler(.allow); return }
            // Restrict the prototype to bundled resources. No remote job or customer data.
            let isLocal = target.isFileURL && target.deletingLastPathComponent().standardizedFileURL == bundleRoot
            decisionHandler(isLocal ? .allow : .cancel)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard ["printCylinderIQ", "shareCylinderIQ"].contains(message.name), message.frameInfo.isMainFrame,
                  message.frameInfo.request.url?.isFileURL == true,
                  let html = message.body as? String, html.utf8.count < 4_000_000 else { return }
            let printer = UIPrintInteractionController.shared
            let info = UIPrintInfo(dictionary: nil)
            info.jobName = "CylinderIQ — Demo report"
            info.outputType = .general
            printer.printInfo = info
            let formatter = UIMarkupTextPrintFormatter(markupText: """
                <html><head><meta charset="utf-8"><style>
                body{font:11pt -apple-system;color:#14232b}h1,h2{color:#0a5d4c}table{width:100%;border-collapse:collapse}
                td{padding:4pt;border-bottom:1px solid #ddd}.reportBreak{page-break-before:always}
                </style></head><body>\(html)</body></html>
                """)
            if message.name == "shareCylinderIQ" { sharePDF(formatter); return }
            printer.printFormatter = formatter
            printer.present(animated: true)
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            guard frame.isMainFrame, let presenter = webView.window?.rootViewController else {
                completionHandler(false); return
            }
            let dialog = UIAlertController(title: "CylinderIQ", message: message, preferredStyle: .alert)
            dialog.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            dialog.addAction(UIAlertAction(title: "Reset demo", style: .destructive) { _ in completionHandler(true) })
            presenter.present(dialog, animated: true)
        }
    }
}
