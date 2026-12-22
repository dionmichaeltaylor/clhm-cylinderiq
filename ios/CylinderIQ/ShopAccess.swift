import Foundation
#if !SHOP_ACCESS_TESTS
import AVFoundation
import Security
import SwiftUI
import UIKit
#endif

/// What the admin site says about the person using this device. It never holds job data.
struct ShopPass: Codable, Equatable {
    struct Person: Codable, Equatable { let id: String, name: String, role: String, roleName: String }
    struct Note: Codable, Equatable { let id: String, cyl: String, brand: String, i: Int, text: String }
    struct Settings: Codable, Equatable {
        let recipients: [String]?
        let limits: [String: String]?
        let watch: [Note]
        let offlineDays: Int
    }
    /// The mailbox set on the admin site. It stays in the Keychain with the rest of this pass.
    struct Sender: Codable, Equatable { let address: String, name: String, password: String, host: String }
    struct View: Codable, Equatable { let person: Person, settings: Settings; var sender: Sender? }

    let site: URL
    let token: String
    var view: View
    var checked: Date
    var off = false

    /// The inspection page never gets the sender.
    var pageView: View { var page = view; page.sender = nil; return page }

    /// Someone who was turned off cannot avoid it by staying offline, or by turning the clock back.
    func needsInternet(now: Date = Date()) -> Bool {
        now.timeIntervalSince(checked) > Double(min(max(view.settings.offlineDays, 1), 30)) * 86_400
            || checked.timeIntervalSince(now) > 86_400
    }
}

/// The link inside the admin site's QR code: https://site/join#CODE
struct ShopInvite: Equatable {
    let site: URL
    let code: String

    init?(_ text: String, only: URL? = nil) {
        guard text.utf8.count <= 300, let parts = URLComponents(string: text.trimmingCharacters(in: .whitespacesAndNewlines)),
              parts.scheme?.lowercased() == "https", let host = parts.host?.lowercased(), !host.isEmpty,
              parts.user == nil, parts.password == nil, parts.query == nil, parts.path == "/join",
              let code = parts.fragment, code.range(of: "^[A-Za-z0-9-]{20,40}$", options: .regularExpression) != nil,
              let site = URL(string: "https://" + host + (parts.port.map { ":\($0)" } ?? "")),
              only == nil || only?.host?.lowercased() == host && only?.port == parts.port else { return nil }
        self.site = site
        self.code = code
    }
}

/// The shop's machine list, kept as the admin site sent it. The site sends it again only after a change.
enum MachineList {
    struct Parts: Decodable { let version: String }
    private static let limit = 8_000_000

    static func version(_ saved: Data?) -> String {
        saved.flatMap { try? JSONDecoder().decode(Parts.self, from: $0).version } ?? ""
    }

    /// The new list in the site's reply, if it sent one.
    static func inReply(_ reply: Data) -> Data? {
        guard let all = try? JSONSerialization.jsonObject(with: reply) as? [String: Any],
              let part = all["machines"] as? [String: Any], part["list"] is [Any], part["version"] is String,
              let data = try? JSONSerialization.data(withJSONObject: part), data.count <= limit else { return nil }
        return data
    }
}

#if !SHOP_ACCESS_TESTS
@MainActor
final class ShopAccess: ObservableObject {
    enum Gate: Equatable { case open, connect, ready, off, stale, unreadable }
    struct Problem: LocalizedError { let text: String; var errorDescription: String? { text } }

    static let shared = ShopAccess()
    nonisolated static let recipientsKey = "shop-managed-recipients"
    /// A shop build names its admin site, so it opens only after joining there. Other builds stay open for practice.
    static let onlySite: URL? = {
        guard let file = Bundle.main.url(forResource: "AdminSite", withExtension: "json"),
              let data = try? Data(contentsOf: file),
              let text = (try? JSONDecoder().decode([String: String].self, from: data))?["site"],
              let url = URL(string: text), url.scheme == "https", url.host != nil else { return nil }
        return url
    }()

    @Published private(set) var pass: ShopPass?
    @Published private(set) var gate: Gate = .open
    @Published private(set) var checking = false
    @Published private(set) var machines: Data?
    private var lastTry = Date.distantPast

    private init() { load() }

    private func load() {
        switch Self.read() {
        case .success(let saved):
            pass = saved
            if saved != nil { machines = try? Data(contentsOf: Self.machineFile) }
            update()
        case .failure: gate = .unreadable
        }
    }

    private func update() {
        guard let pass else {
            gate = Self.onlySite == nil ? .open : .connect
            UserDefaults.standard.removeObject(forKey: Self.recipientsKey)
            return
        }
        gate = pass.off ? .off : pass.needsInternet() ? .stale : .ready
        UserDefaults.standard.set(pass.view.settings.recipients?.joined(separator: ", ") ?? "", forKey: Self.recipientsKey)
    }

    private func keep(_ next: ShopPass?) throws {
        guard Self.write(next) else { throw Problem(text: "Could not save the sign-in on this device. Try again.") }
        pass = next
        if next == nil || next?.off == true { keepMachines(nil) }
        update()
    }

    /// A list that cannot be saved is still used now, and asked for again next time the app opens.
    private func keepMachines(_ list: Data?) {
        machines = list
        let file = Self.machineFile
        if let list {
            try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try? list.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        } else { try? FileManager.default.removeItem(at: file) }
    }

    private static let machineFile = URL.applicationSupportDirectory.appending(path: "shop-machines.json")

    /// What the inspection page needs to fill in a job from a unit number.
    var machinesJSON: String { machines.map { String(decoding: $0, as: UTF8.self) } ?? "null" }

    /// Asks the admin site for the latest. No connection changes nothing until the offline limit is reached.
    func check(force: Bool = false) async {
        if gate == .unreadable { load() }
        guard let current = pass, !checking else { return }
        update()
        guard force || Date().timeIntervalSince(lastTry) > 300 else { return }
        checking = true
        lastTry = Date()
        defer { checking = false }
        struct Reply: Decodable { let state: String }
        guard let data = try? await post("app/check", ["build": Self.build, "machines": MachineList.version(machines)], site: current.site, token: current.token),
              let reply = try? JSONDecoder().decode(Reply.self, from: data), pass?.token == current.token else { return }
        var next = current
        switch reply.state {
        case "released": try? keep(nil)
        case "off": next.off = true; next.view.sender = nil; try? keep(next)
        case "on":
            guard let view = try? JSONDecoder().decode(ShopPass.View.self, from: data) else { return }
            next.off = false
            next.view = view
            next.checked = Date()
            try? keep(next)
            if let list = MachineList.inReply(data), pass?.token == current.token { keepMachines(list) }
        default: break
        }
    }

    func join(_ invite: ShopInvite) async throws {
        struct Token: Decodable { let token: String }
        let data = try await post("app/join", ["code": invite.code, "device": UIDevice.current.name, "build": Self.build, "machines": ""], site: invite.site)
        guard let token = try? JSONDecoder().decode(Token.self, from: data).token,
              let view = try? JSONDecoder().decode(ShopPass.View.self, from: data) else {
            throw Problem(text: "The admin site’s answer could not be read. Update the app and ask for a new code.")
        }
        try keep(ShopPass(site: invite.site, token: token, view: view, checked: Date()))
        keepMachines(MachineList.inReply(data))
    }

    /// What the inspection page needs, without the device token.
    var pageJSON: String {
        guard let pass, let data = try? JSONEncoder().encode(pass.pageView) else { return "null" }
        return String(decoding: data, as: UTF8.self)
    }

    private static var build: String { Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? "" }

    private func post(_ name: String, _ body: [String: String], site: URL, token: String? = nil) async throws -> Data {
        struct Failure: Decodable { let error: String }
        var request = URLRequest(url: site.appending(path: "v1/" + name), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let token { request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization") }
        request.httpBody = try JSONEncoder().encode(body)
        let session = URLSession(configuration: .ephemeral, delegate: StayOnSite(), delegateQueue: nil)
        defer { session.finishTasksAndInvalidate() }
        let answer: (Data, URLResponse)
        do { answer = try await session.data(for: request) }
        catch { throw Problem(text: "No connection to the admin site. Check the internet and try again.") }
        guard (answer.1 as? HTTPURLResponse)?.statusCode == 200, answer.0.count < 8_000_000 else {
            let said = try? JSONDecoder().decode(Failure.self, from: answer.0).error
            throw Problem(text: said.map { String($0.prefix(200)) } ?? "The admin site is not answering. Try again in a minute.")
        }
        return answer.0
    }

    private final class StayOnSite: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    }

    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "carol-lake-inspects.shop-pass",
        kSecAttrAccount as String: "device"
    ]

    /// A Keychain that cannot be read is not the same as a device that never joined.
    private static func read() -> Result<ShopPass?, Problem> {
        var request = query
        request[kSecReturnData as String] = true
        var found: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &found)
        if status == errSecItemNotFound { return .success(nil) }
        guard status == errSecSuccess, let data = found as? Data,
              let pass = try? JSONDecoder().decode(ShopPass.self, from: data) else { return .failure(Problem(text: "")) }
        return .success(pass)
    }

    private static func write(_ pass: ShopPass?) -> Bool {
        guard let pass else {
            let status = SecItemDelete(query as CFDictionary)
            return status == errSecSuccess || status == errSecItemNotFound
        }
        guard let data = try? JSONEncoder().encode(pass) else { return false }
        let values: [String: Any] = [kSecValueData as String: data,
                                     kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]
        let status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
        if status == errSecSuccess { return true }
        guard status == errSecItemNotFound else { return false }
        return SecItemAdd(query.merging(values) { $1 } as CFDictionary, nil) == errSecSuccess
    }
}

/// Full-screen message shown in place of the app when it may not open.
struct ShopGateView: View {
    @ObservedObject var shop: ShopAccess
    let onConnect: () -> Void

    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: symbol).font(.system(size: 46, weight: .semibold)).foregroundStyle(accent).accessibilityHidden(true)
            Text(title).font(.title.bold()).multilineTextAlignment(.center).accessibilityAddTraits(.isHeader)
            Text(detail).multilineTextAlignment(.center).foregroundStyle(.white.opacity(0.8))
            if shop.gate != .connect {
                Button { Task { await shop.check(force: true) } } label: {
                    Text(shop.checking ? "Checking…" : "Try again").frame(maxWidth: 300, minHeight: 41)
                }
                .buttonStyle(.borderedProminent).tint(accent).foregroundStyle(.black).disabled(shop.checking)
            }
            if shop.gate == .connect {
                Button(action: onConnect) {
                    Label("Connect this \(UIDevice.current.model)", systemImage: "qrcode.viewfinder").frame(maxWidth: 300, minHeight: 41)
                }
                .buttonStyle(.borderedProminent).tint(accent).foregroundStyle(.black)
            } else {
                Button("Scan a new code", action: onConnect).buttonStyle(.bordered).tint(accent)
            }
        }
        .frame(maxWidth: 460).padding(28)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .foregroundStyle(.white)
    }

    private var accent: Color { Color(red: 0.48, green: 0.89, blue: 0.77) }
    private var symbol: String { shop.gate == .connect ? "qrcode.viewfinder" : shop.gate == .stale ? "wifi.exclamationmark" : "lock" }
    private var title: String {
        switch shop.gate {
        case .connect: return "Connect to the shop"
        case .stale: return "Connect to the internet"
        case .unreadable: return "Couldn’t check your sign-in"
        default: return "Access is turned off"
        }
    }
    private var detail: String {
        switch shop.gate {
        case .connect: return "Ask your admin for your QR code, then scan it here. You only do this once."
        case .stale: return "It’s been a while since this device was online. Connect once and carry on. Your saved jobs are still here."
        case .unreadable: return "Unlock the device and try again. Your saved jobs are still here."
        default: return "Ask your admin to turn it back on. Your saved jobs are still on this device."
        }
    }
}

struct ShopConnectView: View {
    @ObservedObject var shop: ShopAccess
    @Environment(\.dismiss) private var dismiss
    @State private var invite: ShopInvite?
    @State private var link = ""
    @State private var problem = ""
    @State private var busy = false
    @State private var welcome: String?
    @State private var camera = AVCaptureDevice.authorizationStatus(for: .video)

    var body: some View {
        NavigationStack {
            Form {
                if let welcome {
                    Section { Label(welcome, systemImage: "checkmark.circle.fill").font(.headline) }
                    Section { Button("Done") { dismiss() }.frame(maxWidth: .infinity) }
                } else if let invite {
                    Section {
                        LabeledContent("Admin site", value: invite.site.host ?? "")
                        Button(busy ? "Connecting…" : "Connect") { connect(invite) }.disabled(busy)
                        Button("Scan again", role: .cancel) { self.invite = nil; problem = "" }.disabled(busy)
                    } footer: { Text("Only connect to your own shop’s site.") }
                } else {
                    Section {
                        if camera == .authorized {
                            CodeScanner { found($0) }.frame(height: 330).listRowInsets(EdgeInsets())
                                .accessibilityLabel("Camera. Point it at the QR code.")
                        } else {
                            Text("Allow the camera in Settings, or paste the link below.")
                        }
                    } footer: { Text("Point the camera at the QR code on the admin’s screen.") }
                    Section("No camera?") {
                        TextField("Paste the link", text: $link).textInputAutocapitalization(.never).autocorrectionDisabled().keyboardType(.URL)
                        Button("Use link") { found(link) }.disabled(link.isEmpty)
                    }
                }
                if !problem.isEmpty { Section { Text(problem).foregroundStyle(.red) } }
            }
            .navigationTitle("Connect to the shop").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { if welcome == nil { Button("Cancel") { dismiss() }.disabled(busy) } } }
            .interactiveDismissDisabled(busy)
            .task {
                if camera == .notDetermined { camera = await AVCaptureDevice.requestAccess(for: .video) ? .authorized : .denied }
            }
        }
    }

    private func found(_ text: String) {
        guard invite == nil, welcome == nil else { return }
        if let read = ShopInvite(text, only: ShopAccess.onlySite) { invite = read; problem = ""; connectIfKnown(read) }
        else { problem = "That isn’t a code from your admin site." }
    }

    /// A shop build already knows its own site, so there is nothing to confirm.
    private func connectIfKnown(_ invite: ShopInvite) { if ShopAccess.onlySite != nil { connect(invite) } }

    private func connect(_ invite: ShopInvite) {
        guard !busy else { return }
        busy = true
        problem = ""
        Task {
            do {
                try await shop.join(invite)
                let person = shop.pass?.view.person
                welcome = "You’re in, \(person?.name ?? "") (\(person?.roleName ?? ""))."
            } catch {
                problem = error.localizedDescription
                self.invite = nil
            }
            busy = false
        }
    }
}

private struct CodeScanner: UIViewRepresentable {
    let onCode: (String) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onCode) }
    func makeUIView(context: Context) -> Preview { let view = Preview(); context.coordinator.start(view); return view }
    func updateUIView(_ view: Preview, context: Context) { context.coordinator.onCode = onCode }
    static func dismantleUIView(_ view: Preview, coordinator: Coordinator) { coordinator.stop() }

    final class Preview: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var video: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
        var turn: AVCaptureDevice.RotationCoordinator?
        override func layoutSubviews() {
            super.layoutSubviews()
            if let angle = turn?.videoRotationAngleForHorizonLevelPreview, let link = video.connection,
               link.isVideoRotationAngleSupported(angle) { link.videoRotationAngle = angle }
        }
    }

    @MainActor
    final class Coordinator: NSObject, AVCaptureMetadataOutputObjectsDelegate {
        var onCode: (String) -> Void
        private let session = AVCaptureSession()
        private let queue = DispatchQueue(label: "shop-code-scanner")
        private var last = ""
        init(_ onCode: @escaping (String) -> Void) { self.onCode = onCode }

        func start(_ view: Preview) {
            guard let device = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: device),
                  session.canAddInput(input) else { return }
            session.addInput(input)
            let output = AVCaptureMetadataOutput()
            guard session.canAddOutput(output) else { return }
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            if output.availableMetadataObjectTypes.contains(.qr) { output.metadataObjectTypes = [.qr] }
            view.video.session = session
            view.video.videoGravity = .resizeAspectFill
            view.turn = AVCaptureDevice.RotationCoordinator(device: device, previewLayer: view.video)
            queue.async { [session] in session.startRunning() }
        }
        func stop() { queue.async { [session] in session.stopRunning() } }

        nonisolated func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
            guard let text = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue else { return }
            // Delivered on the main queue, as set above.
            MainActor.assumeIsolated {
                guard text != last else { return }
                last = text
                onCode(text)
            }
        }
    }
}
#endif
