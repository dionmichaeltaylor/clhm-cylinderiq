import SwiftUI

/// A job on the shop's Monday board, as the admin site describes it.
struct MondayItem: Codable, Identifiable, Equatable {
    let id: String
    let name: String
    let place: String
    let e2: String?
}

/// Where one report stands. It is kept on this device until the report is on Monday.
struct MondayStatus: Codable, Equatable {
    enum State: String, Codable { case waiting, missing, choose, failed, filed }
    var state: State
    let added: Date
    /// Not tried again by itself before this.
    var next: Date
    var note: String?
    var place: String?
    var items: [MondayItem]?
    var pick: String?

    func isDue(_ now: Date) -> Bool {
        (state == .waiting || state == .missing) && next <= now && now.timeIntervalSince(added) < 30 * 86_400
    }
}

/// Adds submitted reports to their job on Monday, through the admin site. The Monday token never comes to this device.
/// The site recognizes a report it already filed, so trying again is always safe.
@MainActor
final class MondayFiling: ObservableObject {
    static let shared = MondayFiling()
    private static let key = "monday-filing:v1"

    @Published private(set) var all: [String: MondayStatus] {
        didSet { UserDefaults.standard.set(try? JSONEncoder().encode(all), forKey: Self.key) }
    }
    @Published private(set) var sending: String?

    private init() {
        all = UserDefaults.standard.data(forKey: Self.key).flatMap { try? JSONDecoder().decode([String: MondayStatus].self, from: $0) } ?? [:]
    }

    var isOn: Bool { ShopAccess.shared.pass.map { !$0.off && $0.view.monday == true } ?? false }

    /// A practice report goes to Monday only if someone made an item with its number there. The built-in demo job never does.
    func canFile(_ report: ArchivedReport) -> Bool { !report.metadata.job.isEmpty && !report.metadata.job.hasPrefix("00000") }

    /// Returns false when this report cannot go to Monday or is already there.
    @discardableResult
    func add(_ report: ArchivedReport, store: ReportArchiveStore) -> Bool {
        guard isOn, canFile(report), all[report.id]?.state != .filed else { return false }
        tryNow(report, store: store)
        return true
    }

    func tryNow(_ report: ArchivedReport, pick: String? = nil, store: ReportArchiveStore) {
        all[report.id] = MondayStatus(state: .waiting, added: Date(), next: .distantPast, pick: pick ?? all[report.id]?.pick)
        Task { await run(store) }
    }

    func run(_ store: ReportArchiveStore) async {
        guard isOn, sending == nil else { return }
        var tried = Set<String>()
        while isOn, let report = store.reports.filter({ canFile($0) && !tried.contains($0.id) && all[$0.id]?.isDue(Date()) == true })
            .min(by: { $0.savedAt < $1.savedAt }) {
            tried.insert(report.id)
            sending = report.id
            let offline = await file(report, store)
            sending = nil
            if offline { return }
        }
    }

    private func file(_ report: ArchivedReport, _ store: ReportArchiveStore) async -> Bool {
        guard var status = all[report.id], let pdf = try? await store.pdfDataForExport(of: report) else { return false }
        struct Answer: Decodable { let state: String?, place: String?, items: [MondayItem]?, error: String?, code: String? }
        let reply = await ShopAccess.shared.fileOnMonday(pdf, id: report.id, job: Self.fullJob(report.metadata.job),
                                                         name: Self.name(report), item: status.pick ?? "")
        let answer = reply.flatMap { try? JSONDecoder().decode(Answer.self, from: $0.0) }
        status.note = answer?.error.map { String($0.prefix(200)) }
        var offline = false
        let code = reply?.1 ?? 0, state = answer?.state ?? ""
        switch (code, state) {
        case (200, "filed"): status.state = .filed; status.place = answer?.place; status.items = nil
        case (200, "none"): status.state = .missing; status.next = report.metadata.isSample ? .distantFuture : Date().addingTimeInterval(3_600)
        case (200, "several"): status.state = .choose; status.items = answer?.items; status.pick = nil
        case (400, _), (413, _): status.state = .failed
        case (0, _):
            status.state = .waiting; status.note = "No connection. It goes to Monday by itself once this device is online with the app open."
            offline = true
        default:
            status.state = .waiting
            status.note = status.note ?? "The admin site is not answering. This is tried again by itself."
            // A refused token or a used-up day is not worth asking about every few minutes.
            let slow = ["monday-refused", "monday-forbidden", "monday-daily"].contains(answer?.code ?? "")
            status.next = Date().addingTimeInterval(slow ? 1_800 : 240)
        }
        all[report.id] = status
        return offline
    }

    /// A saved time in the name keeps each report apart from the last one, and lets the site spot a repeat.
    static func name(_ report: ArchivedReport) -> String {
        let day = DateFormatter()
        day.locale = Locale(identifier: "en_US_POSIX")
        day.dateFormat = "yyyy-MM-dd HHmmss"
        return report.exportFilename + " - " + day.string(from: report.savedAt) + ".pdf"
    }

    static func fullJob(_ job: String) -> String { job.count == 5 ? job + "-01" : job }
}

/// One line that says where a report stands on Monday, with the one thing there is to do about it.
struct MondayStatusView: View {
    let report: ArchivedReport
    @ObservedObject var store: ReportArchiveStore
    @ObservedObject var filing = MondayFiling.shared
    var offersToFile = true

    var body: some View {
        if filing.canFile(report) {
            if filing.sending == report.id {
                HStack(spacing: 10) { ProgressView(); Text("Adding to Monday…") }
            } else if let status = filing.all[report.id] {
                switch status.state {
                case .filed:
                    Label("On Monday" + (status.place.map { ": " + $0 } ?? ""), systemImage: "checkmark.circle.fill").foregroundStyle(.green)
                case .choose:
                    VStack(alignment: .leading, spacing: 4) {
                        Label("More than one job on Monday has this number.", systemImage: "questionmark.circle.fill").foregroundStyle(.orange)
                        Menu("Choose the right one") {
                            ForEach(status.items ?? []) { item in
                                Button(item.name + (item.e2.map { " · E2 " + $0 } ?? "")) { filing.tryNow(report, pick: item.id, store: store) }
                            }
                        }.frame(minHeight: 44)
                    }
                case .missing:
                    again(report.metadata.isSample ? "Practice job \(report.metadata.job) isn’t on Monday, so this report was not added there."
                          : "Job \(report.metadata.job) isn’t on Monday yet. This report is added by itself once it’s there.")
                case .waiting:
                    again(status.note ?? "Waiting to go to Monday.")
                case .failed:
                    again(status.note ?? "This report could not be added to Monday.")
                }
            } else if offersToFile && filing.isOn {
                Button { filing.add(report, store: store) } label: { Label("Add to Monday", systemImage: "tray.and.arrow.up").frame(minHeight: 44) }
            }
        }
    }

    private func again(_ text: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label(text, systemImage: "clock").foregroundStyle(.orange)
            if filing.isOn { Button("Try now") { filing.tryNow(report, store: store) }.frame(minHeight: 44) }
        }
    }
}
