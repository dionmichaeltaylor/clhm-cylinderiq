import SwiftUI
import UIKit
import WebKit

@main
struct CylinderIQApp: App {
    var body: some Scene {
        WindowGroup {
            CylinderWorkbench()
                .background(Color(red: 0.063, green: 0.106, blue: 0.133))
                .statusBarHidden(false)
        }
    }
}

struct CylinderWorkbench: UIViewRepresentable {
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "CylinderIQ-Demo"
        let bridge = config.userContentController
        bridge.add(context.coordinator, name: "printCylinderIQ")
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
            view.loadFileURL(page, allowingReadAccessTo: page.deletingLastPathComponent())
        } else {
            view.loadHTMLString("<h1>Prototype resources are missing</h1>", baseURL: nil)
        }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "printCylinderIQ")
        view.stopLoading()
        view.uiDelegate = nil
        view.navigationDelegate = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var bundleRoot: URL?

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let target = action.request.url else { decisionHandler(.cancel); return }
            if target.absoluteString == "about:blank" { decisionHandler(.allow); return }
            // Restrict the prototype to bundled resources. No remote job or customer data.
            let isLocal = target.isFileURL && target.deletingLastPathComponent().standardizedFileURL == bundleRoot
            decisionHandler(isLocal ? .allow : .cancel)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "printCylinderIQ", message.frameInfo.isMainFrame,
                  message.frameInfo.request.url?.isFileURL == true,
                  let html = message.body as? String, html.utf8.count < 4_000_000 else { return }
            let printer = UIPrintInteractionController.shared
            let info = UIPrintInfo(dictionary: nil)
            info.jobName = "CylinderIQ — Demo report"
            info.outputType = .general
            printer.printInfo = info
            printer.printFormatter = UIMarkupTextPrintFormatter(markupText: """
                <html><head><meta charset="utf-8"><style>
                body{font:11pt -apple-system;color:#14232b}h1,h2{color:#0a5d4c}table{width:100%;border-collapse:collapse}
                td{padding:4pt;border-bottom:1px solid #ddd}.reportBreak{page-break-before:always}
                </style></head><body>\(html)</body></html>
                """)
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
