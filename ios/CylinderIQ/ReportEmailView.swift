import Security
import SwiftUI

/// The sender is entered once per device and kept only in this device's Keychain.
/// It is never bundled in the app, committed to the repository, or shown again after saving.
enum MailAccountStore {
    private static let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "carol-lake-inspects.report-sender",
        kSecAttrAccount as String: "sender"
    ]

    static func load() -> MailAccount? {
        var request = query
        request[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data else { return nil }
        return try? JSONDecoder().decode(MailAccount.self, from: data)
    }

    static func save(_ account: MailAccount) -> Bool {
        guard let data = try? JSONEncoder().encode(account) else { return false }
        let values: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        ]
        let status = SecItemUpdate(query as CFDictionary, values as CFDictionary)
        if status == errSecSuccess { return true }
        guard status == errSecItemNotFound else { return false }
        return SecItemAdd(query.merging(values) { $1 } as CFDictionary, nil) == errSecSuccess
    }

    static func remove() { SecItemDelete(query as CFDictionary) }
}

extension MailAccountStore {
    /// The admin site's sender, when it has one. The device's own sender is kept for later.
    @MainActor static var managed: MailAccount? {
        guard let pass = ShopAccess.shared.pass, !pass.off, let sender = pass.view.sender else { return nil }
        return MailAccount(address: sender.address, password: sender.password, host: sender.host, name: sender.name)
    }

    @MainActor static var inUse: MailAccount? {
        ShopAccess.shared.pass?.off == true ? nil : managed ?? load()
    }
}

/// Submitted reports that still have to go out, oldest first. Only a report that certainly was not sent stays here.
@MainActor
enum WaitingReports {
    private struct Entry: Codable { let id: String, date: Date }
    private static let key = "report-email-waiting:v1"

    private static var entries: [Entry] {
        get {
            let saved = UserDefaults.standard.data(forKey: key).flatMap { try? JSONDecoder().decode([Entry].self, from: $0) } ?? []
            return saved.filter { Date().timeIntervalSince($0.date) < 30 * 86_400 }
        }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: key) }
    }

    static var ids: [String] { entries.map(\.id) }
    static func add(_ id: String) { if !ids.contains(id) { entries.append(Entry(id: id, date: Date())) } }
    static func remove(_ id: String) { entries.removeAll { $0.id == id } }
}

/// The last send of each report, so a repeat is always a deliberate choice.
struct EmailRecord: Codable {
    enum State: String, Codable { case sending, sent }
    let state: State
    let date: Date
    let recipients: [String]

    private static func key(_ id: String) -> String { "report-email:v1|" + id }

    static func load(_ id: String) -> EmailRecord? {
        UserDefaults.standard.data(forKey: key(id)).flatMap { try? JSONDecoder().decode(Self.self, from: $0) }
    }

    static func save(_ record: EmailRecord?, for id: String) {
        UserDefaults.standard.set(record.flatMap { try? JSONEncoder().encode($0) }, forKey: key(id))
    }
}

@MainActor
final class ReportSender: ObservableObject {
    // Most providers stop at 25 MB, and email encoding adds about a third.
    static let maximumBytes = 18 * 1024 * 1024

    /// Submitting emails the defaults only when a sender is set up on this device.
    static var emailsOnSubmit: Bool { MailAccountStore.inUse != nil && !DefaultRecipients.current.isEmpty }

    /// Starts the automatic email for a new submission. Returns false when it cannot,
    /// including when this exact revision was already sent or may have been.
    func sendSubmitted(_ report: ArchivedReport, store: ReportArchiveStore) -> Bool {
        guard Self.emailsOnSubmit, EmailRecord.load(report.id) == nil else { return false }
        WaitingReports.add(report.id)
        Self.refusedAccount = nil
        Task { await sendWaiting(store) }
        return true
    }

    /// Sends what is still waiting. Reports submitted without a connection go out here later.
    func sendWaiting(_ store: ReportArchiveStore) async {
        guard !busy else { return }
        var tried = Set<String>()
        while true {
            let next = WaitingReports.ids.filter { !tried.contains($0) && !Self.active.contains($0) }
                .compactMap { id in store.reports.first { $0.id == id } }.first
            guard let report = next else { return }
            tried.insert(report.id)
            // Already sent, or possibly sent, by hand.
            if EmailRecord.load(report.id) != nil { WaitingReports.remove(report.id); continue }
            let recipients = DefaultRecipients.current
            guard let account = MailAccountStore.inUse, account != Self.refusedAccount, !recipients.isEmpty else { return }
            load(report)
            current = report
            let failure = await send(report, store: store, account: account, recipients: recipients) as? MailFailure
            if failure == .unreachable {
                problem = "No connection. This report sends by itself once this device is online with the app open."
                return
            }
            if failure == .refused {
                // Wait for a corrected sender instead of trying a wrong password again and again.
                Self.refusedAccount = MailAccountStore.inUse
                problem = MailAccountStore.managed == nil ? "The sender’s app password was not accepted. This report sends by itself once the sender is fixed."
                    : "The email sender was not accepted. Ask your admin to check it on the admin site. This report sends by itself once it’s fixed."
                return
            }
            WaitingReports.remove(report.id)
        }
    }

    /// The report the automatic email is about.
    @Published private(set) var current: ArchivedReport?
    private static var active = Set<String>()
    private static var refusedAccount: MailAccount?

    @Published private(set) var busy = false
    @Published private(set) var problem: String?
    @Published private(set) var record: EmailRecord?

    func load(_ report: ArchivedReport) {
        if !busy { record = EmailRecord.load(report.id) }
    }

    @discardableResult
    func send(_ report: ArchivedReport, store: ReportArchiveStore, account: MailAccount, recipients: [String]) async -> Error? {
        guard !busy, Self.active.insert(report.id).inserted else { return nil }
        busy = true
        problem = nil
        defer { busy = false; Self.active.remove(report.id) }
        let previous = record
        do {
            let pdf = try await store.pdfDataForExport(of: report)
            guard pdf.count <= Self.maximumBytes else {
                throw MailFailure.notSent("This PDF is too large to email. Use Save PDF to Files instead.")
            }
            var attachments = [MailAttachment(name: report.exportFilename, type: .pdf, data: pdf)]
            var room = Self.maximumBytes - pdf.count, attached: [String] = [], left: [String] = []
            for item in store.videos(for: report) {
                if let data = try? Data(contentsOf: item.url), data.count <= room {
                    room -= data.count
                    attached.append(item.video.name)
                    attachments.append(MailAttachment(name: item.video.name, type: .video, data: data))
                } else { left.append(item.video.name) }
            }
            // Written first: if the app is closed mid-send, reopening shows it as unconfirmed.
            set(EmailRecord(state: .sending, date: Date(), recipients: recipients), report)
            try await deliver(OutgoingMail(recipients: recipients, subject: report.emailSubject,
                                                     body: report.emailText(attached: attached, left: left),
                                                     html: report.emailHTML(attached: attached, left: left),
                                                     attachments: attachments), from: account)
            set(EmailRecord(state: .sent, date: Date(), recipients: recipients), report)
            return nil
        } catch {
            problem = error.localizedDescription
            if error as? MailFailure != .uncertain { set(previous, report) }
            return error
        }
    }

    /// The admin may have just changed the sender. A refused sign-in never sent anything, so one more try is safe.
    private func deliver(_ mail: OutgoingMail, from account: MailAccount) async throws {
        do { try await DirectMailer.send(mail, from: account) }
        catch let failure as MailFailure where failure == .refused {
            await ShopAccess.shared.check(force: true)
            guard let newer = MailAccountStore.managed, newer != account else { throw failure }
            try await DirectMailer.send(mail, from: newer)
        }
    }

    private func set(_ value: EmailRecord?, _ report: ArchivedReport) {
        record = value
        EmailRecord.save(value, for: report.id)
    }
}

private extension ArchivedReport {
    var emailSubject: String {
        [metadata.isSample ? "TEST" : nil, metadata.kind.title, jobLabel, metadata.unit.map { "Unit " + $0 }].compactMap { $0 }.joined(separator: " | ")
    }

    private var emailFacts: [(String, String)] {
        [("E2 work order", metadata.job), ("Customer", metadata.customer),
         ("Unit", metadata.unit), ("Serial", metadata.serial), ("Cylinder", metadata.cylinderType),
         ("Received", metadata.arrival)].compactMap { label, value in value.map { (label, $0) } }
    }

    private var emailIntro: String {
        switch metadata.kind {
        case .disassembly: return "The teardown inspection is complete. The report is attached."
        case .assembly: return "The assembly report is attached."
        case .package: return "The job is complete. The full package, from teardown to reassembly, is attached."
        case .final: return "The job is ready to ship. The final package, with the paint and shipping checks, is attached."
        }
    }

    private func emailVideoNote(attached: [String], left: [String]) -> String? {
        var parts: [String] = []
        if !attached.isEmpty { parts.append("Videos attached: \(attached.joined(separator: ", ")).") }
        if !left.isEmpty { parts.append("Too large to email, kept with the report in the app: \(left.joined(separator: ", ")).") }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }

    private var sampleNote: String? { metadata.isSample ? "Fictional test report. Do not use for production." : nil }

    func emailText(attached: [String], left: [String]) -> String {
        var parts: [String] = []
        if let sampleNote { parts.append(sampleNote) }
        parts.append(emailIntro)
        parts.append(emailFacts.map { "\($0.0): \($0.1)" }.joined(separator: "\n"))
        if let videos = emailVideoNote(attached: attached, left: left) { parts.append(videos) }
        parts.append("Sent from Carol Lake Inspects.")
        return parts.joined(separator: "\n\n")
    }

    /// Tables and inline styles only, because mail apps ignore most other layout.
    func emailHTML(attached: [String], left: [String]) -> String {
        let safe = MailText.htmlSafe
        let cell = "border-top:1px solid #d2dfe0;"
        var rows = ""
        for (label, value) in emailFacts {
            rows += "<tr><td style=\"padding:9px 16px 9px 0;\(cell)color:#4a6269;font-size:13px\">\(safe(label))</td>"
            rows += "<td style=\"padding:9px 0;\(cell)color:#152e38;font-size:15px;font-weight:bold\">\(safe(value))</td></tr>"
        }
        func note(_ text: String?, _ style: String) -> String {
            guard let text else { return "" }
            return "<p style=\"margin:0 0 16px;padding:10px 12px;border-radius:8px;font-size:13px;\(style)\">\(safe(text))</p>"
        }
        let sampleHTML = note(sampleNote, "background:#fff0e2;color:#753a15;font-weight:bold")
        let videoHTML = note(emailVideoNote(attached: attached, left: left), "background:#e4f1ed;color:#152e38")
        return """
        <!doctype html><html><body style="margin:0;background:#edf4f4;font-family:Helvetica,Arial,sans-serif">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#edf4f4"><tr><td align="center" style="padding:20px 10px">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:14px;overflow:hidden">
        <tr><td bgcolor="#14232b" style="padding:22px 24px;border-bottom:4px solid #00735e;color:#ffffff">
        <div style="font-size:12px;font-weight:bold;color:#a0ebd4">Carol Lake Hydraulics &amp; Machining</div>
        <div style="font-size:24px;font-weight:bold;padding-top:6px">\(safe(metadata.kind.title))</div></td></tr>
        <tr><td style="padding:22px 24px;color:#152e38">
        \(sampleHTML)
        <p style="margin:0 0 16px;font-size:16px;line-height:1.5">\(safe(emailIntro))</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px">\(rows)</table>
        \(videoHTML)
        <p style="margin:0;font-size:12px;color:#4a6269">Sent from Carol Lake Inspects.</p>
        </td></tr></table></td></tr></table></body></html>
        """
    }
}

/// Who a new report goes to unless the employee changes it. Editable in the app on each device.
enum DefaultRecipients {
    static let key = "report-email-defaults"
    /// Used until someone edits the list on the device.
    static let starting = ["dtaylor@clmw.ca", "klee@clmw.ca", "mwalsh@clmw.ca"]

    /// The admin site’s list wins when there is one. The device’s own list is kept for later.
    static var managed: [String] { MailText.addresses(in: UserDefaults.standard.string(forKey: ShopAccess.recipientsKey) ?? "").valid }

    static var current: [String] {
        managed.isEmpty ? own : managed
    }
    private static var own: [String] {
        MailText.addresses(in: UserDefaults.standard.string(forKey: key) ?? starting.joined(separator: ", ")).valid
    }
}

@MainActor
struct ReportEmailView: View {
    let report: ArchivedReport
    @ObservedObject var store: ReportArchiveStore
    @AppStorage(DefaultRecipients.key) private var defaults = DefaultRecipients.starting.joined(separator: ", ")
    @State private var recipients = ""
    @State private var account: MailAccount?
    @State private var confirmRepeat = false
    @StateObject private var sender = ReportSender()
    @ObservedObject private var shop = ShopAccess.shared

    var body: some View {
        let parsed = MailText.addresses(in: recipients)
        Form {
            Section("Report") {
                Label(report.metadata.kind.title, systemImage: report.metadata.kind.symbol).font(.headline)
                Text("\(report.jobLabel) · Revision \(report.metadata.revision) · \(report.pageCount) pages")
                    .foregroundStyle(.secondary)
            }
            Section {
                TextField("name@example.com", text: $recipients, axis: .vertical)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(sender.busy)
                    .accessibilityLabel("Send to")
                if !parsed.invalid.isEmpty {
                    Text("Check: " + parsed.invalid.joined(separator: ", ")).font(.footnote).foregroundStyle(.orange)
                }
            } header: {
                Text("Send to")
            } footer: {
                Text("Any email address works. Separate several with commas. Changes here apply to this report only.")
            }
            Section {
                if DefaultRecipients.managed.isEmpty {
                    NavigationLink("Default recipients") { DefaultRecipientsView() }.disabled(sender.busy)
                } else {
                    Text("The usual list is set on the admin site.").foregroundStyle(.secondary)
                }
            }
            Section {
                if let account {
                    Button {
                        if sender.record == nil { send(account, parsed.valid) } else { confirmRepeat = true }
                    } label: {
                        HStack {
                            Label(sender.busy ? "Sending…" : "Send report", systemImage: "paperplane.fill").font(.headline)
                            Spacer()
                            if sender.busy { ProgressView() }
                        }.frame(minHeight: 44)
                    }
                    .disabled(sender.busy || parsed.valid.isEmpty || !parsed.invalid.isEmpty)
                }
                status
                if let managed = MailAccountStore.managed {
                    Text("Sent from \(managed.address). Set on the admin site.").font(.footnote).foregroundStyle(.secondary)
                } else {
                    NavigationLink(account == nil ? "Set up sender" : "Sender: \(account?.address ?? "")") {
                        MailSenderSetupView { account = MailAccountStore.inUse }
                    }.disabled(sender.busy)
                }
            } footer: {
                if account == nil { Text("One-time setup on this device, like adding email to a scanner.") }
            }
        }
        .navigationTitle("Email report")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(sender.busy)
        .interactiveDismissDisabled(sender.busy)
        .onAppear {
            if recipients.isEmpty { recipients = DefaultRecipients.managed.isEmpty ? defaults : DefaultRecipients.current.joined(separator: ", ") }
            account = MailAccountStore.inUse
            sender.load(report)
        }
        .onChange(of: shop.pass) { _, _ in account = MailAccountStore.inUse }
        .onChange(of: defaults) { _, list in recipients = list }
        .confirmationDialog(sender.record?.state == .sent ? "This report was already sent. Send it again?"
                            : "An earlier send was not confirmed. Check the Sent folder first. Send again?",
                            isPresented: $confirmRepeat, titleVisibility: .visible) {
            Button("Send again") { if let account { send(account, parsed.valid) } }
            Button("Cancel", role: .cancel) {}
        }
    }

    @ViewBuilder private var status: some View {
        if let problem = sender.problem {
            Label(problem, systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.orange)
        } else if !sender.busy, let record = sender.record {
            let people = record.recipients.joined(separator: ", ")
            let time = record.date.formatted(date: .abbreviated, time: .shortened)
            if record.state == .sent {
                Label("Sent to \(people), \(time)", systemImage: "checkmark.circle.fill")
                    .font(.footnote).foregroundStyle(.green)
            } else {
                Label("Not confirmed: \(people), \(time). Check the sender's Sent folder.",
                      systemImage: "exclamationmark.triangle").font(.footnote).foregroundStyle(.orange)
            }
        }
    }

    private func send(_ account: MailAccount, _ people: [String]) {
        Task { await sender.send(report, store: store, account: account, recipients: people) }
    }
}

/// Shows what happened to the email started by Submit.
@MainActor
struct SubmittedEmailBanner: View {
    let report: ArchivedReport
    @ObservedObject var sender: ReportSender
    let onOpen: () -> Void
    let onClose: () -> Void

    var body: some View {
        HStack(spacing: 12) {
            if let problem = sender.problem {
                Label("\(report.jobLabel): \(problem)", systemImage: "exclamationmark.triangle.fill")
                    .foregroundStyle(.orange)
                Spacer(minLength: 0)
                Button("Open email", action: onOpen).frame(minHeight: 44)
            } else if sender.record?.state == .sent {
                Label("\(report.jobLabel) emailed to " + (sender.record?.recipients.joined(separator: ", ") ?? ""),
                      systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                Spacer(minLength: 0)
            } else {
                ProgressView().tint(.white)
                Text("Saved. Emailing \(report.jobLabel)…").foregroundStyle(.white)
                Spacer(minLength: 0)
            }
            if sender.problem != nil || sender.record?.state == .sent {
                Button(action: onClose) {
                    Image(systemName: "xmark").frame(minWidth: 44, minHeight: 44)
                }.accessibilityLabel("Dismiss")
            }
        }
        .font(.subheadline.weight(.semibold))
        .frame(minHeight: 44)
    }
}

@MainActor
private struct DefaultRecipientsView: View {
    @AppStorage(DefaultRecipients.key) private var defaults = DefaultRecipients.starting.joined(separator: ", ")
    @State private var newAddress = ""

    var body: some View {
        let list = MailText.addresses(in: defaults).valid
        let entry = MailText.addresses(in: newAddress)
        Form {
            Section {
                if list.isEmpty { Text("No default recipients yet").foregroundStyle(.secondary) }
                ForEach(list, id: \.self) { address in
                    HStack {
                        Text(address)
                        Spacer()
                        Button(role: .destructive) { save(list.filter { $0 != address }) } label: {
                            Image(systemName: "minus.circle.fill").frame(minWidth: 44, minHeight: 44)
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("Remove \(address)")
                    }
                }
            } footer: {
                Text("Every new report starts with these addresses. This list is for this device.")
            }
            Section("Add an address") {
                TextField("name@example.com", text: $newAddress)
                    .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                Button("Add") { save(list + entry.valid); newAddress = "" }
                    .disabled(entry.valid.isEmpty || !entry.invalid.isEmpty)
            }
        }
        .navigationTitle("Default recipients")
    }

    private func save(_ list: [String]) {
        defaults = MailText.addresses(in: list.joined(separator: ", ")).valid.joined(separator: ", ")
    }
}

@MainActor
private struct MailSenderSetupView: View {
    let onChange: () -> Void
    @State private var address = ""
    @State private var password = ""
    @State private var host = ""
    @State private var saved: MailAccount?
    @State private var busy = false
    @State private var message = ""

    var body: some View {
        let email = address.trimmingCharacters(in: .whitespacesAndNewlines)
        let server = host.trimmingCharacters(in: .whitespacesAndNewlines)
        Form {
            Section {
                TextField("Sender email", text: $address)
                    .keyboardType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                SecureField(saved == nil ? "App password" : "New app password", text: $password)
                TextField("Mail server (\(MailAccount.suggestedHost(for: email)))", text: $host)
                    .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
            } header: {
                Text("Sender account")
            } footer: {
                Text("Use a mailbox kept only for sending reports. For Gmail, turn on 2-Step Verification, then create an app password in the Google Account. The normal password will not work. Leave the server blank for Gmail or Yahoo.")
            }
            Section {
                Button(busy ? "Testing…" : "Save and send test email") {
                    let account = MailAccount(address: email, password: password,
                                              host: server.isEmpty ? MailAccount.suggestedHost(for: email) : server)
                    Task { await test(account) }
                }.disabled(busy || password.isEmpty || !MailText.isAddress(email))
                if !message.isEmpty { Text(message).font(.footnote) }
            } footer: {
                Text("The test goes to the sender's own inbox. The sender is saved only if the test works, and the password stays in this device's Keychain.")
            }
            if saved != nil {
                Section {
                    Button("Remove sender from this device", role: .destructive) {
                        MailAccountStore.remove()
                        saved = nil
                        password = ""
                        message = "Sender removed."
                        onChange()
                    }.disabled(busy)
                }
            }
        }
        .navigationTitle("Email sender")
        .navigationBarBackButtonHidden(busy)
        .interactiveDismissDisabled(busy)
        .onAppear {
            saved = MailAccountStore.load()
            if address.isEmpty { address = saved?.address ?? "" }
        }
    }

    private func test(_ account: MailAccount) async {
        busy = true
        message = ""
        defer { busy = false }
        do {
            try await DirectMailer.send(OutgoingMail(recipients: [account.address], subject: "Carol Lake Inspects sender test",
                                                     body: "This device can now email reports."), from: account)
            guard MailAccountStore.save(account) else {
                message = "The test was sent, but the sender could not be saved on this device."
                return
            }
            saved = account
            password = ""
            message = "Test sent and sender saved. Check the inbox for \(account.address)."
            onChange()
        } catch { message = error.localizedDescription }
    }
}
