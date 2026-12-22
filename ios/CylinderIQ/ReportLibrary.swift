import AVKit
import CryptoKit
import Foundation
import PDFKit
import SwiftUI
import UniformTypeIdentifiers

/// An immutable, locally archived report, not a transport receipt or release approval.
struct ArchivedReport: Codable, Identifiable, Hashable {
    enum Kind: String, Codable, CaseIterable, Hashable {
        case disassembly, assembly, package, final

        var title: String {
            switch self {
            case .disassembly: return "Disassembly inspection"
            case .assembly: return "Assembly report"
            case .package: return "Complete job package"
            case .final: return "Final job package"
            }
        }

        var symbol: String {
            switch self {
            case .disassembly: return "checklist"
            case .assembly: return "wrench.and.screwdriver"
            case .package: return "folder"
            case .final: return "shippingbox"
            }
        }
    }

    struct Metadata: Codable, Hashable {
        let job: String
        let kind: Kind
        let revision: Int
        let arrival: String?
        let cylinderType: String?
        let unit: String?
        let customer: String?
        let serial: String?
        /// A stable UUID (or stable source identifier) for this inspection, not a per-save UUID.
        let sourceID: String?
        /// An optional digest of the immutable submitted snapshot, independent of renderer timestamps.
        let snapshotDigest: String?
        let isSample: Bool

        init(job: String, kind: Kind, revision: Int, arrival: String? = nil,
             cylinderType: String? = nil, unit: String? = nil, customer: String? = nil,
             serial: String? = nil, sourceID: String? = nil, snapshotDigest: String? = nil,
             isSample: Bool = false) {
            self.job = job.trimmingCharacters(in: .whitespacesAndNewlines)
            self.kind = kind
            self.revision = revision
            self.arrival = Self.cleaned(arrival, maximum: 80)
            self.cylinderType = Self.cleaned(cylinderType, maximum: 180)
            self.unit = Self.cleaned(unit, maximum: 120)
            self.customer = Self.cleaned(customer, maximum: 180)
            self.serial = Self.cleaned(serial, maximum: 120)
            self.sourceID = Self.cleaned(sourceID, maximum: 128)
            self.snapshotDigest = Self.cleaned(snapshotDigest, maximum: 128)
            self.isSample = isSample || self.job == "00000" || self.job.hasPrefix("00000-")
        }

        private static func cleaned(_ value: String?, maximum: Int) -> String? {
            guard let value else { return nil }
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty else { return nil }
            return String(trimmed.prefix(maximum))
        }
    }

    let id: String
    let metadata: Metadata
    let savedAt: Date
    let pageCount: Int
    let byteCount: Int

    var exportFilename: String {
        let sample = metadata.isSample ? "SAMPLE " : ""
        return "\(sample)\(jobLabel) - \(metadata.kind.title)"
    }

    var jobLabel: String {
        metadata.job.isEmpty ? "Unlinked report" : "Job \(metadata.job)"
    }
}

/// A video kept next to the report it belongs to. The name matches its reference in the PDF.
struct ArchivedVideo: Codable, Hashable, Identifiable {
    let id: String
    let name: String
}

/// Uses a separate directory per immutable revision; a rename publishes both PDF and
/// metadata together. Nothing is uploaded, shared, or placed into iCloud by this store.
@MainActor
final class ReportArchiveStore: ObservableObject {
    static let shared = ReportArchiveStore()

    @Published private(set) var reports: [ArchivedReport] = []
    @Published private(set) var errorMessage: String?

    private let files: FileManager
    private let baseOverride: URL?
    private let manifestName = "report.json"
    private let pdfName = "report.pdf"
    private let workbenchName = "inspection.json"
    private let assemblyDraftName = "assembly-draft.json"
    static let maxSnapshotBytes = 24 * 1024 * 1024
    private let videosName = "videos.json"
    private let maximumBytes = 32 * 1024 * 1024
    private let maximumPages = 250

    enum ArchiveError: LocalizedError {
        case invalidIdentity, invalidPDF, duplicateRevision, unreadableRecord

        var errorDescription: String? {
            switch self {
            case .invalidIdentity:
                return "A valid job and report revision are required. An unlinked report needs a stable inspection identifier."
            case .invalidPDF:
                return "The report PDF could not be verified, or exceeds the local archive limit (32 MB, 250 pages)."
            case .duplicateRevision:
                return "A different report already uses this revision. Save a correction as a new revision."
            case .unreadableRecord:
                return "A saved report could not be read. Check that the device is unlocked, then try again."
            }
        }
    }

    /// Override is useful for a local test folder; production uses private Application Support.
    init(baseDirectory: URL? = nil, fileManager: FileManager = .default) {
        self.baseOverride = baseDirectory
        self.files = fileManager
        reload()
    }

    func existingReport(matching metadata: ArchivedReport.Metadata) throws -> ArchivedReport? {
        let destination = try directory().appendingPathComponent(identity(for: metadata), isDirectory: true)
        guard files.fileExists(atPath: destination.path) else { return nil }
        let existing = try readReport(in: destination)
        guard existing.metadata == metadata else { throw ArchiveError.duplicateRevision }
        return existing
    }

    @discardableResult
    func archive(pdf: Data, metadata: ArchivedReport.Metadata, editableSnapshot: Data? = nil,
                 videos: [ArchivedVideo] = []) throws -> ArchivedReport {
        let id = try identity(for: metadata)
        let root = try directory()
        let destination = root.appendingPathComponent(id, isDirectory: true)
        if files.fileExists(atPath: destination.path) {
            let existing = try readReport(in: destination)
            guard existing.metadata == metadata else { throw ArchiveError.duplicateRevision }
            if !reports.contains(where: { $0.id == existing.id }) {
                reports = sort(reports + [existing])
            }
            return existing
        }

        guard pdf.count > 5, pdf.count <= maximumBytes,
              pdf.starts(with: [0x25, 0x50, 0x44, 0x46, 0x2D]),
              let document = PDFDocument(data: pdf), !document.isLocked,
              (1...maximumPages).contains(document.pageCount) else {
            throw ArchiveError.invalidPDF
        }

        let entry = ArchivedReport(id: id, metadata: metadata, savedAt: Date(),
                                   pageCount: document.pageCount, byteCount: pdf.count)
        let stage = root.appendingPathComponent(".staging-" + UUID().uuidString, isDirectory: true)
        try files.createDirectory(at: stage, withIntermediateDirectories: false,
                                  attributes: [.protectionKey: FileProtectionType.complete])
        defer { try? files.removeItem(at: stage) }
        try pdf.write(to: stage.appendingPathComponent(pdfName), options: [.atomic, .completeFileProtection])
        if let snapshot = editableSnapshot, snapshot.count <= Self.maxSnapshotBytes,
           (try? JSONSerialization.jsonObject(with: snapshot)) is [String:Any] {
            try snapshot.write(to: stage.appendingPathComponent(workbenchName),
                               options: [.atomic, .completeFileProtection])
        }
        let kept = try videos.filter { video in
            guard let source = videoURL(video.id) else { return false }
            try files.copyItem(at: source, to: stage.appendingPathComponent(video.id + ".mp4"))
            return true
        }
        if !kept.isEmpty {
            try JSONEncoder().encode(kept).write(to: stage.appendingPathComponent(videosName),
                                                 options: [.atomic, .completeFileProtection])
        }
        let manifest = try JSONEncoder().encode(entry)
        try manifest.write(to: stage.appendingPathComponent(manifestName),
                           options: [.atomic, .completeFileProtection])
        try files.moveItem(at: stage, to: destination)
        reports = sort(reports.filter { $0.id != entry.id } + [entry])
        return entry
    }

    private static func validVideoID(_ id: String) -> Bool {
        (8...64).contains(id.utf8.count) && id.range(of: "^[A-Za-z0-9-]+$", options: .regularExpression) != nil
    }

    /// Clips recorded for an open inspection. Hidden, so it is never read as a report.
    func newVideoURL(_ id: String) throws -> URL {
        guard Self.validVideoID(id) else { throw ArchiveError.invalidIdentity }
        let folder = try directory().appendingPathComponent(".videos", isDirectory: true)
        try files.createDirectory(at: folder, withIntermediateDirectories: true,
                                  attributes: [.protectionKey: FileProtectionType.complete])
        return folder.appendingPathComponent(id + ".mp4")
    }

    func videoURL(_ id: String) -> URL? {
        guard Self.validVideoID(id), let root = try? directory() else { return nil }
        let folders = [".videos"] + reports.map(\.id)
        return folders.map { root.appendingPathComponent($0, isDirectory: true).appendingPathComponent(id + ".mp4") }
            .first { files.fileExists(atPath: $0.path) }
    }

    func videos(for report: ArchivedReport) -> [(video: ArchivedVideo, url: URL)] {
        guard Self.validID(report.id), let root = try? directory() else { return [] }
        let folder = root.appendingPathComponent(report.id, isDirectory: true)
        guard let data = try? Data(contentsOf: folder.appendingPathComponent(videosName)),
              let list = try? JSONDecoder().decode([ArchivedVideo].self, from: data) else { return [] }
        return list.filter { Self.validVideoID($0.id) }.map { ($0, folder.appendingPathComponent($0.id + ".mp4")) }
            .filter { files.fileExists(atPath: $0.1.path) }
    }

    /// Reload validates archive directories and skips corrupt entries without deleting them.
    func reload() {
        do {
            let root = try directory()
            let directories = try files.contentsOfDirectory(at: root,
                                                            includingPropertiesForKeys: [.isDirectoryKey, .isSymbolicLinkKey],
                                                            options: [.skipsHiddenFiles])
            var loaded: [ArchivedReport] = []
            var unreadable = false
            for url in directories where Self.validID(url.lastPathComponent) {
                do { loaded.append(try readReport(in: url)) }
                catch { unreadable = true }
            }
            reports = sort(loaded)
            errorMessage = unreadable ? "Some saved reports could not be read. No files were changed." : nil
        } catch {
            errorMessage = "The local archive is unavailable. Unlock the device and try again."
        }
    }

    func pdfURL(for report: ArchivedReport) -> URL? {
        guard Self.validID(report.id), let root = try? directory(),
              reports.contains(where: { $0 == report }) else { return nil }
        let url = root.appendingPathComponent(report.id, isDirectory: true)
                      .appendingPathComponent(pdfName, isDirectory: false)
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey]),
              values.isRegularFile == true, values.isSymbolicLink != true else { return nil }
        return url
    }

    /// Export only the exact revision visible in this scoped archive. Never re-render
    /// from an editable snapshot or substitute a new revision. The copy that leaves the
    /// app is made small enough to email; the archived file itself never changes.
    func pdfDataForExport(of report: ArchivedReport) async throws -> Data {
        await ReportPDF.fitted(try verifiedPDF(of: report))
    }

    private func verifiedPDF(of report: ArchivedReport) throws -> Data {
        guard let url = pdfURL(for: report),
              let fileSize = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize,
              (1...maximumBytes).contains(fileSize), fileSize == report.byteCount else {
            throw ArchiveError.unreadableRecord
        }
        let bytes = try Data(contentsOf: url)
        guard bytes.count == report.byteCount,
              bytes.starts(with: [0x25, 0x50, 0x44, 0x46, 0x2D]),
              let document = PDFDocument(data: bytes), !document.isLocked,
              document.pageCount == report.pageCount else {
            throw ArchiveError.invalidPDF
        }
        return bytes
    }

    private func assemblyDraftURL(job: String, sourceID: String, revision: Int, sample: Bool) throws -> URL {
        let related = reports.filter {
            $0.metadata.job == job && $0.metadata.sourceID == sourceID && $0.metadata.isSample == sample
        }
        guard related.map({ $0.metadata.revision }).max() == revision,
              let anchor = related.first(where: { $0.metadata.kind == .disassembly && $0.metadata.revision == revision }),
              !related.contains(where: { $0.metadata.kind == .assembly && $0.metadata.revision == revision }),
              Self.validID(anchor.id) else { throw ArchiveError.invalidIdentity }
        let directory = try self.directory().appendingPathComponent(anchor.id, isDirectory: true)
        guard try readReport(in: directory) == anchor else { throw ArchiveError.invalidIdentity }
        return directory.appendingPathComponent(assemblyDraftName, isDirectory: false)
    }

    func writeAssemblyDraft(_ json: String, job: String, sourceID: String, revision: Int, sample: Bool) throws {
        guard !json.isEmpty, json.utf8.count <= Self.maxSnapshotBytes else { throw ArchiveError.unreadableRecord }
        let bytes = Data(json.utf8)
        guard let state = (try? JSONSerialization.jsonObject(with: bytes)) as? [String: Any],
              state["localID"] as? String == sourceID, state["editing"] as? Bool != true,
              let revisions = state["revisions"] as? [[String: Any]], let latest = revisions.last,
              latest["rev"] as? Int == revision,
              let record = latest["record"] as? [String: Any], let values = record["values"] as? [String: Any],
              (values["job"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) == job,
              let assembly = state["assembly"] as? [String: Any], assembly["sourceRev"] as? Int == revision,
              assembly["submitted"] as? Bool == false else { throw ArchiveError.invalidIdentity }
        let url = try assemblyDraftURL(job: job, sourceID: sourceID, revision: revision, sample: sample)
        try bytes.write(to: url, options: [.atomic, .completeFileProtection])
    }

    func removeAssemblyDraft(job: String, sourceID: String, revision: Int, sample: Bool) throws {
        let url = try assemblyDraftURL(job: job, sourceID: sourceID, revision: revision, sample: sample)
        if files.fileExists(atPath: url.path) { try files.removeItem(at: url) }
    }

    private func snapshotText(at url: URL) -> String? {
        guard let v = try? url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey]),
              v.isRegularFile == true, v.isSymbolicLink != true,
              let n = v.fileSize, n > 0, n <= Self.maxSnapshotBytes,
              let bytes = try? Data(contentsOf: url), bytes.count == n else { return nil }
        return String(data: bytes, encoding: .utf8)
    }

    func latestEditableInspection(for report: ArchivedReport) -> String? {
        guard let sourceID = report.metadata.sourceID, let root = try? directory() else { return nil }
        let related = reports.filter {
            $0.metadata.sourceID == sourceID && $0.metadata.job == report.metadata.job &&
            $0.metadata.isSample == report.metadata.isSample
        }.sorted {
            if $0.metadata.revision != $1.metadata.revision { return $0.metadata.revision > $1.metadata.revision }
            return $0.savedAt > $1.savedAt
        }
        // Reopen only the latest revision in this lineage, never an older snapshot over a newer report.
        guard let latest = related.first?.metadata.revision else { return nil }
        // A paused copy cannot supersede a submitted assembly for the same revision.
        // Interrupted clients may have archived the PDF before clearing their draft.
        let submittedAssembly = related.contains { $0.metadata.revision == latest && $0.metadata.kind == .assembly }
        if !submittedAssembly,
           let draft = try? assemblyDraftURL(job: report.metadata.job, sourceID: sourceID,
                                             revision: latest, sample: report.metadata.isSample),
           let text = snapshotText(at: draft) { return text }
        for candidate in related where candidate.metadata.revision == latest && Self.validID(candidate.id) {
            let url = root.appendingPathComponent(candidate.id, isDirectory: true).appendingPathComponent(workbenchName)
            if let text = snapshotText(at: url) { return text }
        }
        return nil
    }

    private func identity(for metadata: ArchivedReport.Metadata) throws -> String {
        let matched = metadata.job.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil
        guard (1...1_000_000).contains(metadata.revision),
              matched || (metadata.job.isEmpty && metadata.sourceID != nil) else {
            throw ArchiveError.invalidIdentity
        }
        // Length-prefixed canonical fields avoid delimiter collisions. Do not use PDF
        // bytes: the render can contain different creation timestamps after relaunch.
        let fields = ["v1", metadata.isSample ? "sample" : "field", metadata.job,
                      metadata.sourceID?.lowercased() ?? "",
                      metadata.kind.rawValue, String(metadata.revision)]
        let plain = fields.map { "\($0.utf8.count):\($0)" }.joined()
        return SHA256.hash(data: Data(plain.utf8)).map { String(format: "%02x", $0) }.joined()
    }

    private static func validID(_ id: String) -> Bool {
        id.utf8.count == 64 && id.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    private func directory() throws -> URL {
        var directory: URL
        if let baseOverride {
            directory = baseOverride
        } else {
            let support = try files.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                        appropriateFor: nil, create: true)
            directory = support.appendingPathComponent("CylinderIQ", isDirectory: true)
                               .appendingPathComponent("ReportArchive", isDirectory: true)
        }
        if !files.fileExists(atPath: directory.path) {
            try files.createDirectory(at: directory, withIntermediateDirectories: true,
                                      attributes: [.protectionKey: FileProtectionType.complete])
        }
        let values = try directory.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey, .isExcludedFromBackupKey])
        guard values.isDirectory == true, values.isSymbolicLink != true else {
            throw ArchiveError.unreadableRecord
        }
        if values.isExcludedFromBackup != true {
            var resource = URLResourceValues()
            resource.isExcludedFromBackup = true
            try directory.setResourceValues(resource)
        }
        return directory
    }

    private func readReport(in url: URL) throws -> ArchivedReport {
        let values = try url.resourceValues(forKeys: [.isDirectoryKey, .isSymbolicLinkKey])
        guard values.isDirectory == true, values.isSymbolicLink != true else { throw ArchiveError.unreadableRecord }
        let manifest = url.appendingPathComponent(manifestName, isDirectory: false)
        let attributes = try manifest.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
        guard let size = attributes.fileSize, (1...8192).contains(size),
              attributes.isRegularFile == true, attributes.isSymbolicLink != true else {
            throw ArchiveError.unreadableRecord
        }
        let entry = try JSONDecoder().decode(ArchivedReport.self, from: Data(contentsOf: manifest))
        let pdf = url.appendingPathComponent(pdfName, isDirectory: false)
        let info = try pdf.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey, .isSymbolicLinkKey])
        guard entry.id == url.lastPathComponent, entry.id == (try identity(for: entry.metadata)),
              (1...maximumPages).contains(entry.pageCount), (1...maximumBytes).contains(entry.byteCount),
              info.isRegularFile == true, info.isSymbolicLink != true, info.fileSize == entry.byteCount else {
            throw ArchiveError.unreadableRecord
        }
        return entry
    }

    private func sort(_ entries: [ArchivedReport]) -> [ArchivedReport] {
        entries.sorted { lhs, rhs in
            if lhs.savedAt == rhs.savedAt { return lhs.id < rhs.id }
            return lhs.savedAt > rhs.savedAt
        }
    }
}

@MainActor
struct ReportLibraryView: View {
    @ObservedObject var store: ReportArchiveStore
    var canDeliver: Bool = false
    var onResume: ((String, Bool) -> Void)? = nil
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private var filtered: [ArchivedReport] {
        let terms = query.split(whereSeparator: \.isWhitespace)
        guard !terms.isEmpty else { return store.reports }
        return store.reports.filter { report in
            let m = report.metadata
            let values: [String?] = [m.job, m.kind.title, m.arrival, m.cylinderType,
                                     m.unit, m.customer, m.serial, m.isSample ? "sample" : nil]
            let haystack = values.compactMap { $0 }.joined(separator: " ")
            return terms.allSatisfy { haystack.localizedStandardContains(String($0)) }
        }
    }

    private struct JobGroup: Identifiable {
        let id: String
        let reports: [ArchivedReport]
    }

    private var grouped: [JobGroup] {
        let rows = filtered
        func key(_ report: ArchivedReport) -> String {
            [report.metadata.isSample ? "sample" : "work", report.metadata.job,
             report.metadata.sourceID ?? report.id].joined(separator: "|")
        }
        let collections = Dictionary(grouping: rows, by: key)
        var seen = Set<String>()
        return rows.compactMap { report in
            let id = key(report)
            guard seen.insert(id).inserted, let reports = collections[id] else { return nil }
            // The final package leads its job, then the complete one; the separate reports follow.
            let packages = reports.filter { $0.metadata.kind == .final } + reports.filter { $0.metadata.kind == .package }
            return JobGroup(id: id, reports: packages + reports.filter { $0.metadata.kind != .package && $0.metadata.kind != .final })
        }
    }

    var body: some View {
        NavigationStack {
            List {
                if let error = store.errorMessage {
                    Section {
                        Label(error, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.orange)
                        Button("Reload archive") { store.reload() }
                    }
                }
                let groups = grouped
                if groups.isEmpty {
                    Section {
                        if query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                            ContentUnavailableView("No saved reports", systemImage: "doc.text",
                                                   description: Text("Submitted inspection and assembly PDFs can be kept on this device."))
                        } else {
                            ContentUnavailableView("No matching reports", systemImage: "magnifyingglass",
                                                   description: Text("Try the job number, unit, customer, or cylinder type."))
                        }
                    }
                } else {
                    ForEach(groups) { group in
                        if let first = group.reports.first {
                            Section {
                        ForEach(group.reports) { report in
                            NavigationLink {
                                ArchivedReportView(report: report, store: store, canDeliver: canDeliver, onResume: onResume)
                            } label: {
                                VStack(alignment: .leading, spacing: 4) {
                                    Label(report.metadata.kind.title, systemImage: report.metadata.kind.symbol)
                                        .font(.headline)
                                    Text("Revision \(report.metadata.revision)")
                                        .font(.subheadline)
                                    let descriptor = [report.metadata.cylinderType, report.metadata.unit]
                                        .compactMap { $0 }.joined(separator: " • ")
                                    if !descriptor.isEmpty {
                                        Text(descriptor).font(.caption).foregroundStyle(.secondary)
                                    }
                                    if let email = EmailRecord.load(report.id) {
                                        Text(email.state == .sent ? "Emailed" : "Email not confirmed").font(.caption)
                                            .foregroundStyle(email.state == .sent ? Color.green : Color.orange)
                                    } else if WaitingReports.ids.contains(report.id) {
                                        Text("Waiting to send").font(.caption).foregroundStyle(.orange)
                                    } else if report.metadata.kind == .assembly, group.reports.contains(where: {
                                        $0.metadata.kind == .package && $0.metadata.revision == report.metadata.revision
                                    }) {
                                        Text("Included in the complete package").font(.caption).foregroundStyle(.secondary)
                                    } else {
                                        Text("Not emailed").font(.caption).foregroundStyle(.secondary)
                                    }
                                    if let monday = MondayFiling.shared.all[report.id] {
                                        Text(monday.state == .filed ? "On Monday" : monday.state == .choose ? "Choose the job on Monday"
                                             : monday.state == .missing && report.metadata.isSample ? "Not on Monday" : "Waiting to go to Monday")
                                            .font(.caption).foregroundStyle(monday.state == .filed ? Color.green : Color.orange)
                                    }
                                    if report.metadata.isSample {
                                        Text("SAMPLE").font(.caption2.weight(.bold)).foregroundStyle(.orange)
                                    }
                                }
                                .padding(.vertical, 4)
                            }
                        }
                            } header: {
                                Text(first.jobLabel + (first.metadata.isSample ? " · Sample" : ""))
                            }
                        }
                    }
                    Section {
                        Text("These reports are saved on this device. Shop jobs are backed up from the shop overview.")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
            .navigationTitle("Report Library")
            .searchable(text: $query, prompt: "Search jobs and reports")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
            .refreshable { store.reload() }
            .onAppear { store.reload() }
        }
    }
}

@MainActor
private struct ArchivedReportView: View {
    let report: ArchivedReport
    @ObservedObject var store: ReportArchiveStore
    let canDeliver: Bool
    let onResume: ((String, Bool) -> Void)?
    private struct PlayingVideo: Identifiable {
        let id: String
        let url: URL
    }
    @State private var playing: PlayingVideo?
    @State private var resumeError = false
    @State private var isExporting = false
    @State private var preparing = false
    @State private var exportDocument: SavedReportExportDocument?
    @State private var exportStatus: ExportStatus?

    private enum ExportStatus {
        case saved, failed

        var text: String {
            switch self {
            case .saved: return "PDF saved to Files."
            case .failed: return "The PDF could not be saved. Unlock the device and try again."
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Text("\(report.metadata.kind.title) • Revision \(report.metadata.revision)")
                    .font(.headline)
                if let date = report.metadata.arrival {
                    Text("Arrival: \(date)").font(.subheadline).foregroundStyle(.secondary)
                }
                if let kind = report.metadata.cylinderType {
                    Text("Cylinder: \(kind)").font(.subheadline).foregroundStyle(.secondary)
                }
                Text("Saved \(report.savedAt.formatted(date: .abbreviated, time: .shortened))")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                if report.metadata.isSample {
                    Label("Sample report", systemImage: "exclamationmark.circle")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.orange)
                }
            }
            .padding()
            Divider()
            if let onResume {
                Button("Reopen latest inspection revision") {
                    if let snapshot = store.latestEditableInspection(for: report) { onResume(snapshot, false) }
                    else { resumeError = true }
                }.padding(.horizontal).padding(.bottom, 4)
                Button {
                    if let snapshot = store.latestEditableInspection(for: report) { onResume(snapshot, true) }
                    else { resumeError = true }
                } label: {
                    Label("Open linked assembly", systemImage: "wrench.and.screwdriver")
                }.padding(.horizontal).padding(.bottom, 8)
            }
            if let url = store.pdfURL(for: report) {
                NavigationLink { ReportEmailView(report: report, store: store) } label: {
                    Label("Email report", systemImage: "paperplane.fill").font(.headline).frame(minHeight: 44)
                }.padding(.horizontal).padding(.bottom, 4)
                MondayStatusView(report: report, store: store).font(.subheadline).padding(.horizontal).padding(.bottom, 4)
                Button {
                    exportStatus = nil
                    preparing = true
                    Task {
                        defer { preparing = false }
                        do {
                            exportDocument = SavedReportExportDocument(pdf: try await store.pdfDataForExport(of: report))
                            isExporting = true
                        } catch {
                            exportDocument = nil
                            exportStatus = .failed
                        }
                    }
                } label: {
                    Label(preparing ? "Preparing PDF…" : "Save PDF to Files", systemImage: "square.and.arrow.down")
                }
                .disabled(isExporting || preparing)
                .padding(.horizontal).padding(.bottom, 4)
                Text("Choose On My iPad or On My iPhone for a device copy. The copy stays in Files outside this app.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal).padding(.bottom, 8)
                if let exportStatus {
                    Text(exportStatus.text)
                        .font(.caption)
                        .foregroundStyle(exportStatus == .failed ? Color.orange : Color.secondary)
                        .padding(.horizontal).padding(.bottom, 8)
                }
                if SavedSampleEmailView.isConfigured && report.metadata.isSample && report.metadata.job.range(of: #"^91[0-9]{3}-[0-9]{2}$"#, options: .regularExpression) != nil {
                    NavigationLink { SavedSampleEmailView(report: report, url: url) } label: {
                        Label("Email test PDF", systemImage: "envelope.badge.shield.half.filled")
                    }.padding(.horizontal).padding(.bottom, 8)
                }
                if canDeliver && !report.metadata.isSample {
                    NavigationLink("File and email internally") { ArchivedReportDeliveryView(report: report, url: url) }
                        .padding(.horizontal).padding(.bottom, 8)
                }
                let videos = store.videos(for: report)
                if !videos.isEmpty {
                    ScrollView(.horizontal) {
                        HStack {
                            ForEach(videos, id: \.video.id) { item in
                                Button { playing = PlayingVideo(id: item.video.id, url: item.url) } label: {
                                    Label(item.video.name, systemImage: "play.rectangle")
                                }.buttonStyle(.bordered)
                            }
                        }.padding(.horizontal).padding(.bottom, 8)
                    }
                    .sheet(item: $playing) { video in VideoPlayer(player: AVPlayer(url: video.url)).ignoresSafeArea() }
                }
                SavedPDFView(url: url)
                    .id(url)
                    .accessibilityLabel("Saved report PDF")
            } else {
                ContentUnavailableView("Report unavailable", systemImage: "doc.badge.exclamationmark",
                                       description: Text("Unlock the device and reload the archive."))
            }
        }
        .navigationTitle(report.jobLabel)
        .navigationBarTitleDisplayMode(.inline)
        .fileExporter(isPresented: $isExporting, document: exportDocument, contentType: .pdf,
                      defaultFilename: report.exportFilename) { result in
            exportDocument = nil
            switch result {
            case .success: exportStatus = .saved
            case .failure: exportStatus = .failed
            }
        }
        .onDisappear {
            if !isExporting { exportDocument = nil }
        }
        .alert("Editable record unavailable", isPresented: $resumeError) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("The latest PDF is still saved. This report does not have a compatible editable record.")
        }
    }
}

struct SavedReportExportDocument: FileDocument {
    static let readableContentTypes: [UTType] = [.pdf]
    let pdf: Data

    init(pdf: Data) {
        self.pdf = pdf
    }

    init(configuration: ReadConfiguration) throws {
        guard let bytes = configuration.file.regularFileContents else {
            throw CocoaError(.fileReadCorruptFile)
        }
        self.pdf = bytes
    }

    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: pdf)
    }
}

private struct SavedPDFView: UIViewRepresentable {
    let url: URL

    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.autoScales = true
        view.document = PDFDocument(url: url)
        return view
    }

    func updateUIView(_ view: PDFView, context: Context) {}
}
