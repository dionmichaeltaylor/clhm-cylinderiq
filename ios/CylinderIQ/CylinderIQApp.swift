import SwiftUI
import UIKit
import WebKit
import AuthenticationServices
import CryptoKit

@main
struct CylinderIQApp: App {
    private enum Sheet: String, Identifiable {
        case delivery, reportLibrary, voice
        var id: String { rawValue }
    }
    @State private var sheet: Sheet?
    @State private var requestedJob: String?
    @State private var reopenedInspection: String?
    @State private var selectedMondayJob: MondayJobReadout?
    @StateObject private var reportStore = ReportArchiveStore.shared
    @StateObject private var jobDirectory = DeliveryPilot()
    private let navy = Color(red: 0.063, green: 0.106, blue: 0.133)

    var body: some Scene {
        WindowGroup {
            CylinderWorkbench(requestedJob: $requestedJob, reopenedInspection: $reopenedInspection, selectedMondayJob: $selectedMondayJob)
                .safeAreaInset(edge: .top, spacing: 0) {
                    HStack(spacing: 16) {
                        if let mark = UIImage(named: "CylinderIQMark") {
                            Image(uiImage: mark).resizable().frame(width: 28, height: 28)
                                .clipShape(RoundedRectangle(cornerRadius: 6)).accessibilityHidden(true)
                        }
                        Text("CylinderIQ").font(.headline).foregroundStyle(.white)
                        Spacer(minLength: 0)
                        Button { sheet = .reportLibrary } label: {
                            Label("Reports", systemImage: "folder").labelStyle(.iconOnly).frame(minWidth: 42, minHeight: 44)
                        }.accessibilityLabel("Saved reports")
                        Button { sheet = .delivery } label: {
                            Label("Delivery", systemImage: "tray.and.arrow.up").labelStyle(.iconOnly).frame(minWidth: 42, minHeight: 44)
                        }.accessibilityLabel("Report delivery")
                        Button { sheet = .voice } label: {
                            Label("Ask", systemImage: "mic").frame(minHeight: 44)
                        }.accessibilityLabel("Voice lookup")
                    }
                    .tint(Color(red: 0.48, green: 0.89, blue: 0.77))
                    .padding(.horizontal, 14)
                    .background(navy)
                }
                .background(navy)
                .statusBarHidden(false)
                .sheet(item: $sheet) { active in
                    switch active {
                    case .delivery: DeliveryPilotView()
                    case .reportLibrary:
                        ReportLibraryView(store: reportStore, canDeliver: DeliveryConfig.bundled?.productionEnabled == true,
                                          onResume: { snapshot in sheet = nil; reopenedInspection = snapshot })
                    case .voice:
                        JobVoiceLookupView(records: reportStore.reports.filter { !$0.metadata.isSample }.map { report in
                            let m = report.metadata
                            return JobVoiceRecord(id: report.id, jobNumber: m.job, arrivalDate: m.arrival,
                                                  cylinderType: m.cylinderType, unit: m.unit, serial: m.serial, customer: m.customer, savedAt: report.savedAt)
                        }, onOpenJob: { job in
                            sheet = nil
                            requestedJob = job
                        }, onMondayLookup: jobDirectory.config?.mondayLookupEnabled == true ? { job in
                            try await jobDirectory.readMondayJobContext(job)
                        } : nil, onStartFromMonday: { card in
                            sheet = nil
                            selectedMondayJob = card
                        })
                    }
                }
        }
    }
}

struct CylinderWorkbench: UIViewRepresentable {
    @Binding var requestedJob: String?
    @Binding var reopenedInspection: String?
    @Binding var selectedMondayJob: MondayJobReadout?
    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "CylinderIQ"
        let bridge = config.userContentController
        bridge.add(context.coordinator, name: "printCylinderIQ")
        bridge.add(context.coordinator, name: "archiveCylinderIQ")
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
            view.loadHTMLString("<h1>CylinderIQ resources are missing</h1>", baseURL: nil)
        }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        if let snapshot = reopenedInspection {
            DispatchQueue.main.async {
                guard reopenedInspection == snapshot else { return }
                reopenedInspection = nil
                view.callAsyncJavaScript("window.reopenCylinderInspection(snapshot)", arguments: ["snapshot": snapshot],
                                         in: nil, in: .page, completionHandler: nil)
            }
            return
        }
        if let card = selectedMondayJob {
            DispatchQueue.main.async {
                guard selectedMondayJob?.id == card.id else { return }
                selectedMondayJob = nil
                let fields = ["job":card.jobNumber, "customer":card.customer, "unit":card.unit,
                              "serial":card.serial, "cyl":card.cylinderType, "received":card.arrivalDate]
                    .compactMapValues { $0 }
                view.callAsyncJavaScript("window.startCylinderFromMonday(fields)", arguments: ["fields":fields],
                                         in: nil, in: .page, completionHandler: nil)
            }
            return
        }
        guard let e2 = requestedJob,
              e2.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil else { return }
        DispatchQueue.main.async {
            guard requestedJob == e2 else { return }
            requestedJob = nil
            view.callAsyncJavaScript("window.openCylinderJob(e2)", arguments: ["e2": e2], in: nil, in: .page, completionHandler: nil)
        }
    }
    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "printCylinderIQ")
        view.configuration.userContentController.removeScriptMessageHandler(forName: "archiveCylinderIQ")
        view.stopLoading()
        view.uiDelegate = nil
        view.navigationDelegate = nil
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var bundleRoot: URL?
        weak var reportWebView: WKWebView?

        private class PDFPages: UIPrintPageRenderer {
            override var paperRect: CGRect { CGRect(x: 0, y: 0, width: 612, height: 792) }
            override var printableRect: CGRect { paperRect.insetBy(dx: 36, dy: 36) }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let target = action.request.url else { decisionHandler(.cancel); return }
            if target.absoluteString == "about:blank" { decisionHandler(.allow); return }
            // Restrict the prototype to bundled resources. No remote job or customer data.
            let isLocal = target.isFileURL && target.deletingLastPathComponent().standardizedFileURL == bundleRoot
            decisionHandler(isLocal ? .allow : .cancel)
        }

        private func saveArchive(_ payload: [String: Any], view: WKWebView) {
            guard let key = payload["key"] as? String, key.utf8.count <= 180 else { return }
            func finish(_ saved: Bool) {
                view.callAsyncJavaScript("window.archiveCylinderIQResult(key, saved)", arguments: ["key":key,"saved":saved],
                                         in: nil, in: .page, completionHandler: nil)
            }
            guard let html = payload["html"] as? String, !html.isEmpty, html.utf8.count < 16_000_000,
                  let kindName = payload["kind"] as? String, let kind = ArchivedReport.Kind(rawValue: kindName),
                  let revision = payload["revision"] as? Int, revision > 0,
                  let job = payload["job"] as? String, let source = payload["sourceID"] as? String,
                  key == source + ":" + kindName + ":" + String(revision),
                  job.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil else { finish(false); return }
            let formatter = UIMarkupTextPrintFormatter(markupText: """
                <!doctype html><html><head><meta charset="utf-8"><style>
                body{font:10pt -apple-system;color:#14242b}h1,h2{color:#0a5d4c}
                h2{font-size:14pt;page-break-after:avoid}table{width:100%;border-collapse:collapse}
                td{width:50%;padding:4pt;border-bottom:1px solid #ddd}tr{page-break-inside:avoid}
                figure{page-break-inside:avoid}img{max-width:250pt;max-height:170pt}
                .reportBreak{page-break-before:always}
                </style></head><body>\(html)</body></html>
                """)
            let pages = PDFPages()
            pages.addPrintFormatter(formatter, startingAtPageAt: 0)
            let count = pages.numberOfPages
            guard (1...100).contains(count) else { finish(false); return }
            pages.prepare(forDrawingPages: NSRange(location: 0, length: count))
            let pdf = UIGraphicsPDFRenderer(bounds: pages.paperRect).pdfData { context in
                for page in 0..<count { context.beginPage(); pages.drawPage(at: page, in: pages.paperRect) }
            }
            let hash = SHA256.hash(data: Data(html.utf8)).map { String(format: "%02x", $0) }.joined()
            let meta = ArchivedReport.Metadata(job:job,kind:kind,revision:revision,
                arrival:payload["arrival"] as? String,cylinderType:payload["cylinderType"] as? String,
                unit:payload["unit"] as? String,customer:payload["customer"] as? String,serial:payload["serial"] as? String,
                sourceID:source,snapshotDigest:hash,isSample:payload["isSample"] as? Bool ?? false)
            let snapshot = (payload["editorSnapshot"] as? String).flatMap { $0.utf8.count <= 9 * 1024 * 1024 ? Data($0.utf8) : nil }
            do { _ = try ReportArchiveStore.shared.archive(pdf:pdf,metadata:meta,editableSnapshot:snapshot); finish(true) }
            catch { finish(false) }
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let source = message.frameInfo.request.url,
                  source.isFileURL, source.lastPathComponent == "index.html",
                  source.deletingLastPathComponent().standardizedFileURL == bundleRoot else { return }
            if message.name == "archiveCylinderIQ", let payload = message.body as? [String: Any], let view = reportWebView {
                saveArchive(payload, view: view)
                return
            }
            guard message.name == "printCylinderIQ", let html = message.body as? String,
                  html.utf8.count < 16_000_000 else { return }
            let printer = UIPrintInteractionController.shared
            let info = UIPrintInfo(dictionary: nil)
            info.jobName = "CylinderIQ inspection"
            info.outputType = .general
            printer.printInfo = info
            let formatter = UIMarkupTextPrintFormatter(markupText: """
                <html><head><meta charset="utf-8"><style>
                body{font:11pt -apple-system;color:#14232b}h1,h2{color:#0a5d4c}table{width:100%;border-collapse:collapse}
                td{padding:4pt;border-bottom:1px solid #ddd}.reportBreak{page-break-before:always}
                </style></head><body>\(html)</body></html>
                """)
            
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
            dialog.addAction(UIAlertAction(title: "Continue", style: .destructive) { _ in completionHandler(true) })
            presenter.present(dialog, animated: true)
        }
    }
}

private struct DeliveryConfig: Decodable {
    let origin: URL
    let tenant: UUID
    let mobile: UUID
    let api: UUID
    let e2: String
    let productionEnabled: Bool?
    let mondayLookupEnabled: Bool?
    let staffAccessEnabled: Bool?

    static var bundled: Self? {
        guard let url = Bundle.main.url(forResource: "DeliveryPilot", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let value = try? JSONDecoder().decode(Self.self, from: data),
              value.origin.scheme == "https", value.origin.host != nil,
              value.origin.user == nil, value.origin.password == nil,
              ["", "/"].contains(value.origin.path),
              value.origin.query == nil, value.origin.fragment == nil,
              value.e2.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil else { return nil }
        return value
    }

    var redirect: String { "cylinderiq-clhm-auth://oauth/callback" }
    var scope: String { "api://\(api.uuidString.lowercased())/access_as_user" }
    var authOrigin: String { "https://login.microsoftonline.com/\(tenant.uuidString.lowercased())/oauth2/v2.0/" }
}

private struct DeliveryReceipt: Decodable {
    struct Leg: Decodable { let status: String }
    let receiptId: String
    let monday: Leg
    let email: Leg
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
}

private struct PilotJob: Decodable {
    let e2: String
    let id: String
    let title: String
}

private struct PilotAdvisory: Decodable {
    let mode: String
    let noteDraft: String
    let missing: [String]
    let scopeDraft: [String]
}
private struct AdvisoryOption: Identifiable {
    let id: String
    let label: String
    init(_ id: String, _ label: String) { self.id = id; self.label = label }
}
private let advisoryFindings = [
    AdvisoryOption("rod-scoring","Rod scoring"), AdvisoryOption("chrome-damage","Chrome damage"), AdvisoryOption("gland-leakage","Gland leakage"),
    AdvisoryOption("wiper-damage","Wiper damage"), AdvisoryOption("tube-bore-wear","Tube bore wear"), AdvisoryOption("piston-wear","Piston wear"),
    AdvisoryOption("bushing-wear","Bushing wear"), AdvisoryOption("seal-damage","Seal damage"), AdvisoryOption("no-defect-observed","No defect observed")
]
private let advisorySections = [
    AdvisoryOption("identity","Job and cylinder identity"), AdvisoryOption("measurements","Measurements"), AdvisoryOption("photos","Photos"),
    AdvisoryOption("findings","Confirmed findings"), AdvisoryOption("parts","Parts list"), AdvisoryOption("tech-signoff","Technician sign-off")
]

private struct PilotHistory: Decodable {
    let e2: String
    let previousE2: String
    let previousTitle: String
    let source: URL
    let flags: [String]
    let disposition: String
}
private struct DeliveryRoster: Decodable {
    let selected: [String]
    let allowed: [String]
    let version: String
}

private struct StaffAccessRow: Decodable, Identifiable {
    let oid: UUID
    let name: String
    let role: String
    let enabled: Bool
    var id: UUID { oid }
}

@MainActor private final class DeliveryPilot: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
    @Published var busy = false
    @Published var note = ""
    @Published var monday = "Not run"
    @Published var email = "Not run"
    @Published var reference = ""
    @Published var roster: DeliveryRoster?
    @Published var staffAccessRows: [StaffAccessRow] = []
    @Published var staffAccessNote = ""
    private var ownerToken: String?
    @Published var matchedJob: PilotJob?
    @Published var jobInput = ""
    @Published var jobNote = ""
    @Published var previousE2 = ""
    @Published var cylinderSerial = ""
    @Published var historyNote = ""
    @Published var history: PilotHistory?
    @Published var selectedFindings: Set<String> = []
    @Published var completedSections: Set<String> = []
    @Published var dictatedNote = ""
    @Published var localNote = ""
    @Published var advice: PilotAdvisory?
    @Published var adviceMessage = ""
    private var testToken: String?
    @Published var selectedStaff: Set<String> = []
    @Published var rosterNote = ""
    private var rosterToken: String?
    let config = DeliveryConfig.bundled
    private var browser: ASWebAuthenticationSession?
    private let http = URLSession(configuration: .ephemeral, delegate: NoRedirects(), delegateQueue: nil)

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap { $0.windows }.first { $0.isKeyWindow } ?? ASPresentationAnchor(frame: .zero)
    }

    private struct Failure: Error {}
    private func base64url(_ bytes: Data) -> String {
        bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    private func encode(_ items: [URLQueryItem]) -> String {
        var c = URLComponents(); c.queryItems = items
        return (c.percentEncodedQuery ?? "").replacingOccurrences(of: "+", with: "%2B")
    }
    private func authorize(_ config: DeliveryConfig) async throws -> String {
        let verifier = (UUID().uuidString + UUID().uuidString).lowercased()
        let challenge = base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
        let state = UUID().uuidString
        let client = config.mobile.uuidString.lowercased()
        func item(_ n: String, _ v: String) -> URLQueryItem { URLQueryItem(name: n, value: v) }
        guard let auth = URL(string: config.authOrigin + "authorize?" + encode([
            item("client_id",client),item("response_type","code"),item("response_mode","query"),
            item("redirect_uri",config.redirect),item("scope",config.scope),
            item("state",state),item("code_challenge",challenge),item("code_challenge_method","S256")
        ])), let tokenURL = URL(string: config.authOrigin + "token") else { throw Failure() }
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: auth, callbackURLScheme: "cylinderiq-clhm-auth") { url, error in
                if let url { continuation.resume(returning: url) }
                else { continuation.resume(throwing: error ?? Failure()) }
            }
            session.presentationContextProvider = self
            browser = session
            if !session.start() { continuation.resume(throwing: Failure()) }
        }
        browser = nil
        guard callback.scheme == "cylinderiq-clhm-auth", callback.host == "oauth", callback.path == "/callback",
              let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems,
              items.filter({ $0.name == "state" }).map(\.value) == [state],
              items.filter({ $0.name == "code" }).count == 1,
              let code = items.first(where: { $0.name == "code" })?.value else { throw Failure() }
        var request = URLRequest(url: tokenURL, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data(encode([item("client_id",client),item("grant_type","authorization_code"),item("code",code),item("redirect_uri",config.redirect),item("code_verifier",verifier),item("scope",config.scope)]).utf8)
        let (data, response) = try await http.data(for: request)
        struct Token: Decodable { let access_token: String }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
        return try JSONDecoder().decode(Token.self, from: data).access_token
    }
    private func rosterRequest(_ path: String, payload: Data, config: DeliveryConfig, token: String) async throws -> DeliveryRoster {
        let url = config.origin.appendingPathComponent("v1/roster/" + path)
        var request = URLRequest(url: url, timeoutInterval: 30)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        request.httpBody = payload
        let (bytes, response) = try await http.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
        return try JSONDecoder().decode(DeliveryRoster.self, from: bytes)
    }
    func loadRoster() async {
        guard let config, !busy else { return }
        busy = true
        defer { busy = false; browser = nil }
        do {
            let bearer = try await authorize(config)
            let result = try await rosterRequest("read", payload: Data("{}".utf8), config: config, token: bearer)
            rosterToken = bearer
            roster = result
            selectedStaff = Set(result.selected)
            rosterNote = "Only approved CLHM staff are selectable."
        } catch {
            rosterToken = nil; roster = nil
            rosterNote = "Roster unavailable. An approved CLHM administrator must sign in."
        }
    }
    func saveRoster() async {
        guard let config, let old = roster, let token = rosterToken, !busy else { return }
        struct Change: Encodable { let selected: [String]; let version: String }
        busy = true
        defer { busy = false }
        do {
            let payload = try JSONEncoder().encode(Change(selected: selectedStaff.sorted(), version: old.version))
            let result = try await rosterRequest("update", payload: payload, config: config, token: token)
            roster = result; selectedStaff = Set(result.selected)
            rosterNote = "Internal recipients saved. No email was sent."
        } catch {
            rosterToken = nil; roster = nil
            rosterNote = "Save not verified. Reload the roster before trying again."
        }
    }
    var validJobInput: Bool {
        jobInput.trimmingCharacters(in: .whitespacesAndNewlines).range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil
    }
    func findJob() async {
        guard let config, validJobInput, !busy else { return }
        let e2 = jobInput.trimmingCharacters(in: .whitespacesAndNewlines)
        busy = true; matchedJob = nil; history = nil; historyNote = ""
        jobNote = "Checking the approved Monday board…"
        defer { busy = false; browser = nil }
        do {
            let bearer = try await authorize(config)
            var request = URLRequest(url: config.origin.appendingPathComponent("v1").appendingPathComponent("job").appendingPathComponent("lookup"), timeoutInterval: 30)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            request.httpBody = try JSONEncoder().encode(["e2":e2])
            let (data,response) = try await http.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
            let job = try JSONDecoder().decode(PilotJob.self, from: data)
            guard job.e2 == e2 else { throw Failure() }
            testToken = bearer
            matchedJob = job
            jobNote = "Exact match: " + job.title
        } catch {
            testToken = nil
            jobNote = "No approved unique match verified. Nothing was filed or sent."
        }
    }
    func findHistory() async {
        guard let config, let job = matchedJob, !busy else { return }
        let previous = previousE2.trimmingCharacters(in: .whitespacesAndNewlines)
        let serial = cylinderSerial.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !previous.isEmpty, !serial.isEmpty else { return }
        busy = true; history = nil; historyNote = "Verifying the historical report…"
        defer { busy = false; browser = nil }
        do {
            let bearer: String
            if let cached = testToken { bearer = cached } else { bearer = try await authorize(config) }
            var request = URLRequest(url: config.origin.appendingPathComponent("v1").appendingPathComponent("history").appendingPathComponent("read"), timeoutInterval: 35)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            request.httpBody = try JSONEncoder().encode(["e2":job.e2,"previousE2":previous,"serial":serial])
            let (data, response) = try await http.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
            let record = try JSONDecoder().decode(PilotHistory.self, from: data)
            guard record.e2 == job.e2, record.previousE2 == previous,
                  record.source.scheme == "https", record.source.host?.hasSuffix(".monday.com") == true,
                  record.source.user == nil, record.source.password == nil else { throw Failure() }
            history = record; historyNote = record.disposition
        } catch {
            testToken = nil
            historyNote = "No historical match was verified. No information was copied."
        }
    }
    func tidyLocalNote() {
        let raw = dictatedNote.split(whereSeparator: \.isNewline).map {
            $0.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        }.filter { !$0.isEmpty }
        localNote = raw.joined(separator: "\n")
    }

    func reviewAdvisory() async {
        guard let config, !busy else { return }
        let findings = selectedFindings.sorted(), completed = completedSections.sorted()
        busy = true; advice = nil; adviceMessage = "Preparing suggestions for technician review…"
        defer { busy = false; browser = nil }
        do {
            let bearer: String
            if let cached = testToken { bearer = cached } else { bearer = try await authorize(config) }
            var request = URLRequest(url: config.origin.appendingPathComponent("v1").appendingPathComponent("advisory"), timeoutInterval: 35)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            request.httpBody = try JSONEncoder().encode(["findings":findings,"completed":completed])
            let (data,response) = try await http.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
            advice = try JSONDecoder().decode(PilotAdvisory.self, from: data)
            adviceMessage = advice?.mode == "ai-assisted" ? "AI-assisted draft. Check against physical evidence." : "Local rules draft. Live AI is off or unavailable."
        } catch {
            testToken = nil
            adviceMessage = "Online advisory unavailable. The local inspection review is still available."
        }
    }

    func manageStaffAccess(_ change: StaffAccessRow? = nil) async {
        guard let config, config.staffAccessEnabled == true, !busy else { return }
        busy = true
        staffAccessNote = change == nil ? "Checking owner access…" : "Saving access…"
        defer { busy = false; browser = nil }
        do {
            let bearer: String
            if let cached = ownerToken { bearer = cached } else { bearer = try await authorize(config) }
            let url = config.origin.appendingPathComponent("v1").appendingPathComponent("staff")
                .appendingPathComponent("access").appendingPathComponent(change == nil ? "list" : "set")
            var request = URLRequest(url: url, timeoutInterval: 20)
            request.httpMethod = "POST"
            request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            if let change {
                struct Change: Encodable { let oid: UUID; let enabled: Bool }
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = try JSONEncoder().encode(Change(oid: change.oid, enabled: !change.enabled))
            }
            let (data,response) = try await http.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
            struct Staff: Decodable { let staff: [StaffAccessRow] }
            staffAccessRows = try JSONDecoder().decode(Staff.self, from: data).staff
            ownerToken = bearer
            staffAccessNote = change == nil ? "Only verified CLHM staff appear here." : "Access updated."
        } catch {
            ownerToken = nil
            staffAccessRows = []
            staffAccessNote = "Access could not be verified. Sign in as the CylinderIQ owner and reload."
        }
    }

    private func connectMonday(_ config: DeliveryConfig, workToken: String) async throws {
        let endpoint = config.origin.appendingPathComponent("v1").appendingPathComponent("monday")
            .appendingPathComponent("oauth").appendingPathComponent("start")
        var request = URLRequest(url: endpoint, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("Bearer " + workToken, forHTTPHeaderField: "Authorization")
        let (data, response) = try await http.data(for: request)
        struct Start: Decodable { let url: URL }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
        let url = try JSONDecoder().decode(Start.self, from: data).url
        guard url.scheme == "https", url.host == "auth.monday.com", url.port == nil,
              url.user == nil, url.password == nil, url.path == "/oauth2/authorize" else { throw Failure() }
        defer { browser = nil }
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "cylinderiq-clhm-auth") { callback, error in
                if let callback { continuation.resume(returning: callback) }
                else { continuation.resume(throwing: error ?? Failure()) }
            }
            session.presentationContextProvider = self
            browser = session
            if !session.start() { continuation.resume(throwing: Failure()) }
        }
        // This URL only wakes the app. The authenticated retry, not this URL,
        // decides if the staff member has a valid Monday grant.
        guard callback.scheme == "cylinderiq-clhm-auth", callback.host == "oauth",
              callback.path == "/monday-complete", callback.query == nil, callback.fragment == nil else { throw Failure() }
    }

    func readMondayJobContext(_ e2: String) async throws -> [MondayJobReadout] {
        guard let config, config.mondayLookupEnabled == true,
              e2.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil else { throw Failure() }
        let bearer: String
        if let cached = testToken { bearer = cached } else { bearer = try await authorize(config) }
        defer { browser = nil }
        try Task.checkCancellation()
        var request = URLRequest(url:config.origin.appendingPathComponent("v1").appendingPathComponent("job").appendingPathComponent("context"),timeoutInterval:45)
        request.httpMethod = "POST"
        request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        request.setValue("Bearer " + bearer,forHTTPHeaderField:"Authorization")
        request.httpBody = try JSONEncoder().encode(["e2":e2])
        var (data,response) = try await http.data(for:request)
        if (response as? HTTPURLResponse)?.statusCode == 428 {
            try await connectMonday(config, workToken: bearer)
            try Task.checkCancellation()
            (data,response) = try await http.data(for:request)
        }
        struct Reply: Decodable { let query: String; let records: [MondayJobReadout] }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { testToken = nil; throw Failure() }
        let decoded = try JSONDecoder().decode(Reply.self, from:data)
        guard decoded.query == e2, decoded.records.count<=24,
              decoded.records.allSatisfy({ $0.source.scheme == "https" && $0.source.host?.hasSuffix(".monday.com") == true }) else { throw Failure() }
        testToken = bearer
        return decoded.records
    }

    func deliverSavedReport(_ report: ArchivedReport, url: URL) async {
        guard let config, config.productionEnabled == true, !report.metadata.isSample, !busy else { return }
        let m = report.metadata
        let key = "production-receipt-v1|" + config.origin.absoluteString + "|" + report.id
        let receipt = UserDefaults.standard.string(forKey: key) ?? UUID().uuidString.lowercased()
        UserDefaults.standard.set(receipt, forKey: key)
        reference = receipt
        busy = true; monday = "Checking"; email = "Checking"
        note = "Sign in to verify the report’s exact job…"
        defer { busy = false; browser = nil }
        do {
            let bearer = try await authorize(config)
            var lookup = URLRequest(url: config.origin.appendingPathComponent("v1").appendingPathComponent("job").appendingPathComponent("lookup"), timeoutInterval: 30)
            lookup.httpMethod = "POST"
            lookup.setValue("application/json", forHTTPHeaderField: "Content-Type")
            lookup.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            lookup.httpBody = try JSONEncoder().encode(["e2":m.job])
            let (matchData,matchResponse) = try await http.data(for: lookup)
            guard (matchResponse as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
            let job = try JSONDecoder().decode(PilotJob.self, from: matchData)
            guard job.e2 == m.job else { throw Failure() }
            note = "Submitting the archived PDF to the verified internal job…"
            var request = URLRequest(url: config.origin.appendingPathComponent("v1").appendingPathComponent("delivery").appendingPathComponent("report"), timeoutInterval: 120)
            request.httpMethod = "POST"
            request.setValue("application/pdf", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            request.setValue("SEND INTERNAL REPORT", forHTTPHeaderField: "X-CylinderIQ-Confirmation")
            request.setValue(m.job, forHTTPHeaderField: "X-CylinderIQ-E2")
            request.setValue(job.id, forHTTPHeaderField: "X-CylinderIQ-Matched-Item")
            request.setValue(m.kind.rawValue, forHTTPHeaderField: "X-CylinderIQ-Kind")
            request.setValue(String(m.revision), forHTTPHeaderField: "X-CylinderIQ-Revision")
            request.setValue(receipt, forHTTPHeaderField: "X-CylinderIQ-Receipt")
            let (responseData,response) = try await http.upload(for: request, fromFile: url)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
            let status = try JSONDecoder().decode(DeliveryReceipt.self, from: responseData)
            guard status.receiptId == receipt else { throw Failure() }
            monday = ["filed":"Verified in Files", "already-filed":"Already in Files"][status.monday.status] ?? "Verify before retrying"
            email = status.email.status == "accepted-by-outlook" ? "Accepted by Outlook; check the inbox" : "Verify before retrying"
            note = "Re-checking uses the same report receipt, not another send."
        } catch {
            monday = "Not verified"; email = "Not verified"
            note = "Could not verify this delivery. Your local PDF remains saved. Check both destinations before retrying."
        }
    }

    func simulate() {
        reference = "PREVIEW"
        monday = "Simulated file receipt"
        email = "Simulated email receipt"
        note = "No network request. No file was uploaded and no email was sent."
    }
    func send() async {
        guard let config, let job = matchedJob, job.e2 == jobInput.trimmingCharacters(in: .whitespacesAndNewlines), !busy else { return }
        busy = true
        defer { busy = false; browser = nil }
        let key = "delivery-pilot-v1|\(config.origin.absoluteString)|\(job.e2)"
        let receipt = UserDefaults.standard.string(forKey: key) ?? UUID().uuidString.lowercased()
        UserDefaults.standard.set(receipt, forKey: key)
        reference = receipt
        note = "Signing in with your CLHM account…"
        monday = "Waiting"; email = "Waiting"
        do {
            let token: String
            if let cached = testToken { token = cached } else { token = try await authorize(config) }
            note = "Checking the approved job and recording delivery results…"
            var request = URLRequest(url: config.origin.appendingPathComponent("v1").appendingPathComponent("delivery").appendingPathComponent("test"), timeoutInterval: 90)
            request.httpMethod = "POST"
            request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(["e2":job.e2,"receiptId":receipt,"confirmation":"RUN INTERNAL TEST"])
            let (data, response) = try await http.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
            let result = try JSONDecoder().decode(DeliveryReceipt.self, from: data)
            guard result.receiptId == receipt else { throw Failure() }
            monday = ["filed":"Verified in Files", "already-filed":"Already in Files"][result.monday.status] ?? "Not verified. Check Monday."
            switch result.email.status {
            case "accepted-by-outlook": email = "Accepted by Outlook. Check your inbox."
            case "accepted-by-gmail": email = "Accepted by Gmail. Check your inbox."
            default: email = "Not verified. Check the sender mailbox."
            }
            note = "The same receipt is reused if you check again."
        } catch {
            testToken = nil
            monday = "Not verified"; email = "Not verified"
            note = "Sign-in or delivery could not be verified. Check both destinations before trying again."
        }
    }
}

private struct DeliveryPilotView: View {
    @StateObject private var pilot = DeliveryPilot()
    @State private var confirm = false
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        NavigationStack {
            Form {
                if pilot.config?.staffAccessEnabled == true {
                    Section("CylinderIQ staff access") {
                        Button("Manage staff access") { Task { await pilot.manageStaffAccess() } }
                            .disabled(pilot.busy)
                        ForEach(pilot.staffAccessRows) { person in
                            HStack {
                                Text(person.name)
                                Spacer()
                                if person.role == "owner" {
                                    Text("Owner").foregroundStyle(.secondary)
                                } else {
                                    Button(person.enabled ? "Remove access" : "Grant access") {
                                        Task { await pilot.manageStaffAccess(person) }
                                    }.disabled(pilot.busy)
                                }
                            }
                        }
                        if !pilot.staffAccessNote.isEmpty {
                            Text(pilot.staffAccessNote).foregroundStyle(.secondary)
                        }
                    }
                }
                Section("Delivery pilot") {
                    Text("Inspection PDFs are saved in Reports. The connection test is separate and sends only a labelled sample to approved internal recipients.")
                    Button("Preview without sending") { pilot.simulate() }.disabled(pilot.busy)
                    if let config = pilot.config {
                        TextField("E2 job number", text: $pilot.jobInput)
                            .keyboardType(.numbersAndPunctuation)
                            .autocorrectionDisabled()
                            .disabled(pilot.busy)
                            .onAppear { if pilot.jobInput.isEmpty { pilot.jobInput = config.e2 } }
                        Button("Verify Monday job") { Task { await pilot.findJob() } }
                            .disabled(pilot.busy || !pilot.validJobInput)
                        if !pilot.jobNote.isEmpty { Text(pilot.jobNote).font(.footnote) }
                        if let match = pilot.matchedJob, match.e2 == pilot.jobInput.trimmingCharacters(in: .whitespacesAndNewlines) {
                            Button("Run internal test for E2 " + match.e2) { confirm = true }.disabled(pilot.busy)
                        }
                    } else {
                        Label("Not connected. Reports are saved on this device; nothing is sent or filed online.", systemImage: "lock")
                    }
                }
                if pilot.config != nil {
                    Section("Approved internal recipients") {
                        if let roster = pilot.roster {
                            ForEach(roster.allowed, id: \.self) { address in
                                Toggle(address, isOn: Binding(get: { pilot.selectedStaff.contains(address) }, set: { value in
                                    if value { pilot.selectedStaff.insert(address) } else { pilot.selectedStaff.remove(address) }
                                })).disabled(pilot.busy)
                            }
                            Button("Save internal recipients") { Task { await pilot.saveRoster() } }
                                .disabled(pilot.busy || !(1...8).contains(pilot.selectedStaff.count) || pilot.selectedStaff == Set(roster.selected))
                        } else {
                            Button("Manage recipients with work sign-in") { Task { await pilot.loadRoster() } }.disabled(pilot.busy)
                        }
                        if !pilot.rosterNote.isEmpty { Text(pilot.rosterNote).font(.footnote) }
                    }
                }
                if let match = pilot.matchedJob, match.e2 == pilot.jobInput.trimmingCharacters(in: .whitespacesAndNewlines) {
                    Section("Prior GoCanvas inspection · internal only") {
                        TextField("Previous E2", text: $pilot.previousE2).keyboardType(.numbersAndPunctuation).disabled(pilot.busy)
                        TextField("Verified cylinder serial", text: $pilot.cylinderSerial).autocorrectionDisabled().disabled(pilot.busy)
                            .onChange(of: pilot.cylinderSerial) { _, _ in pilot.history = nil; pilot.historyNote = "" }
                        Button("Find verified history") { Task { await pilot.findHistory() } }
                            .disabled(pilot.busy || pilot.previousE2.isEmpty || pilot.cylinderSerial.isEmpty)
                        if !pilot.historyNote.isEmpty { Text(pilot.historyNote).font(.footnote) }
                        if let history = pilot.history, history.e2 == match.e2, history.previousE2 == pilot.previousE2.trimmingCharacters(in: .whitespacesAndNewlines) {
                            Link("Open prior job Documents in Monday", destination: history.source)
                            ForEach(history.flags, id: \.self) { flag in Text("Previously observed: " + flag) }
                        }
                    }
                }
                Section("Inspection assistant") {
                    NavigationLink("Note and readiness assistant") { AdvisoryView(pilot: pilot) }
                        .disabled(pilot.busy)
                }
                Section("Separate delivery receipts") {
                    LabeledContent("Monday Files", value: pilot.monday)
                    LabeledContent("Internal email", value: pilot.email)
                    if !pilot.reference.isEmpty { Text("Receipt: " + pilot.reference).font(.caption).textSelection(.enabled) }
                    if !pilot.note.isEmpty { Text(pilot.note).font(.footnote) }
                }
            }
            .navigationTitle("Report delivery")
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.disabled(pilot.busy) } }
            .interactiveDismissDisabled(pilot.busy)
            .confirmationDialog("File a sample PDF and send to the approved CLHM test recipients?", isPresented: $confirm, titleVisibility: .visible) {
                Button("Run internal test") { Task { await pilot.send() } }
                Button("Cancel", role: .cancel) {}
            }
        }
    }
}


private struct AdvisoryView: View {
    @ObservedObject var pilot: DeliveryPilot
    var body: some View {
        Form {
            Section("Technician note · on device only") {
                Text("Type or use the keyboard’s dictation. This note is never sent to the AI service.")
                    .font(.footnote)
                TextEditor(text: $pilot.dictatedNote).frame(minHeight: 90)
                Button("Tidy spacing") { pilot.tidyLocalNote() }
                if !pilot.localNote.isEmpty { Text(pilot.localNote).textSelection(.enabled) }
            }
            Section("Confirmed observations") {
                ForEach(advisoryFindings) { entry in
                    Toggle(entry.label, isOn: Binding(get: { pilot.selectedFindings.contains(entry.id) }, set: { enabled in
                        if enabled {
                            if entry.id == "no-defect-observed" { pilot.selectedFindings.removeAll() }
                            else { pilot.selectedFindings.remove("no-defect-observed") }
                            pilot.selectedFindings.insert(entry.id)
                        } else {
                            pilot.selectedFindings.remove(entry.id)
                        }
                        pilot.advice = nil
                    })).disabled(pilot.busy)
                }
            }
            Section("What you’ve completed") {
                ForEach(advisorySections) { entry in
                    Toggle(entry.label, isOn: Binding(get: { pilot.completedSections.contains(entry.id) }, set: { enabled in
                        if enabled { pilot.completedSections.insert(entry.id) } else { pilot.completedSections.remove(entry.id) }
                        pilot.advice = nil
                    })).disabled(pilot.busy)
                }
                let incomplete = advisorySections.filter { !pilot.completedSections.contains($0.id) }.map { $0.label }
                if !incomplete.isEmpty { Text("Still to check: " + incomplete.joined(separator: ", ")).font(.footnote) }
                if pilot.config != nil {
                    Button("Draft notes and estimator scope") { Task { await pilot.reviewAdvisory() } }.disabled(pilot.busy)
                } else {
                    Label("Online advisory is not configured in this build.", systemImage: "lock")
                }
                if !pilot.adviceMessage.isEmpty { Text(pilot.adviceMessage).font(.footnote) }
            }
            if let a = pilot.advice {
                Section("Draft for human review only") {
                    Text(a.noteDraft).textSelection(.enabled)
                    ForEach(a.scopeDraft, id: \.self) { Text($0) }
                    ForEach(a.missing, id: \.self) { Text("Still to check: " + $0) }
                    Text("Never sets torque, test pressure, pass/fail, or release. It does not change the report.").font(.footnote)
                }
            }
        }
        .navigationTitle("Inspection assistant")
        .navigationBarBackButtonHidden(pilot.busy)
    }
}


@MainActor
struct ArchivedReportDeliveryView: View {
    let report: ArchivedReport
    let url: URL
    @StateObject private var delivery = DeliveryPilot()
    @State private var confirm = false
    var body: some View {
        Form {
            Section(report.jobLabel) {
                Text(report.metadata.kind.title + " · Revision " + String(report.metadata.revision))
                Text("Files this exact archived PDF on the matching internal Monday job and emails the approved CLHM staff list. It does not send to customers.")
            }
            Section("Delivery receipts") {
                LabeledContent("Monday", value: delivery.monday)
                LabeledContent("Internal email", value: delivery.email)
                if !delivery.note.isEmpty { Text(delivery.note).font(.footnote) }
                if !delivery.reference.isEmpty { Text(delivery.reference).font(.caption).textSelection(.enabled) }
            }
            Button("File and email internally") { confirm = true }
                .disabled(delivery.busy || report.byteCount > 12 * 1024 * 1024)
            if report.byteCount > 12 * 1024 * 1024 {
                Text("This PDF exceeds the online delivery limit. The local copy is unchanged.")
            }
        }
        .navigationTitle("Deliver report")
        .navigationBarBackButtonHidden(delivery.busy)
        .interactiveDismissDisabled(delivery.busy)
        .confirmationDialog("File and email this report internally?", isPresented: $confirm) {
            Button("Confirm delivery") { Task { await delivery.deliverSavedReport(report, url: url) } }
            Button("Cancel", role: .cancel) {}
        }
    }
}
