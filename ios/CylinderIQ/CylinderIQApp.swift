import SwiftUI
import UIKit
import WebKit
import AuthenticationServices
import CryptoKit
import SafariServices
import UniformTypeIdentifiers

private struct InspectionResume: Equatable {
    let snapshot: String
    let assembly: Bool
}

private struct WorkbenchPDFExport {
    let document: SavedReportExportDocument
    let filename: String
    let report: ArchivedReport
}

private enum InspectionDivision: String, CaseIterable, Identifiable, Decodable, Hashable {
    case clmw, clhm
    var id: String { rawValue }
    var name: String {
        switch self {
        case .clmw: return "Carol Lake Metal Works"
        case .clhm: return "Carol Lake Hydraulics and Machining"
        }
    }
    var asset: String {
        switch self {
        case .clmw: return "CarolLakeMetalWorksLogo"
        case .clhm: return "CarolLakeHydraulicsMachiningLogo"
        }
    }
    var symbol: String { self == .clmw ? "gearshape.2" : "wrench.and.screwdriver" }
    var accent: Color {
        switch self {
        case .clmw: return Color(red: 0.95, green: 0.40, blue: 0.48)
        case .clhm: return Color(red: 0.48, green: 0.89, blue: 0.77)
        }
    }
}

private let inspectionNavy = Color(red: 0.063, green: 0.106, blue: 0.133)

@main
@MainActor
struct CylinderIQApp: App {
    init() { ShopAlerts.shared.start() }

    var body: some Scene {
        WindowGroup { InspectionLaunch() }
            .backgroundTask(.appRefresh(ShopAlerts.task)) {
                ShopAlerts.planCheck()
                await ShopAlerts.shared.check()
            }
    }
}

@MainActor
private struct InspectionLaunch: View {
    @StateObject private var pilot = DeliveryPilot()
    @ObservedObject private var shop = ShopAccess.shared
    @ObservedObject private var alerts = ShopAlerts.shared
    @State private var connecting = false
    @State private var booting = true
    @State private var preview = false
    @State private var shopTest = false
    @State private var sceneNeedsRecheck = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        ZStack {
            inspectionNavy.ignoresSafeArea()
            if booting {
                InspectionBootScreen()
                    .transition(reduceMotion ? .identity : .opacity)
            } else if shop.gate != .open && shop.gate != .ready {
                ShopGateView(shop: shop) { connecting = true }
            } else if scenePhase != .active || (sceneNeedsRecheck && pilot.selectedDivision != nil) {
                Color.clear.accessibilityHidden(true)
            } else if let division = pilot.selectedDivision, let account = pilot.accessIdentity {
                DivisionWorkspace(division: division, account: account.oid, owner: account.role == "owner",
                                  pilot: pilot, onExit: { pilot.leaveDivision() })
                    .id(account.oid.uuidString + ":" + division.id)
            } else if shopTest {
                DivisionWorkspace(division: .clhm, account: nil, owner: false, pilot: pilot,
                                  localShop: true, onExit: { shopTest = false })
                    .id("clhm-local-shop-test")
            } else if preview {
                DivisionWorkspace(division: .clhm, account: nil, owner: false, pilot: pilot,
                                  onExit: { preview = false })
                    .id("sample-workspace")
            } else {
                chooser
            }
        }
        .task {
            if !reduceMotion {
                // This is a very short brand reveal, never a fake network progress indicator.
                try? await Task.sleep(for: .milliseconds(880))
            }
            guard !Task.isCancelled else { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.12)) { booting = false }
        }
        // Attached here, not to a screen below, so the camera question cannot close it.
        .sheet(isPresented: $connecting) { ShopConnectView(shop: shop) }
        .task {
            while !Task.isCancelled {
                await shop.check()
                try? await Task.sleep(for: .seconds(300))
            }
        }
        .task(id: shop.gate) {
            guard shop.gate == .ready else { return }
            await alerts.askPermission()
            while !Task.isCancelled {
                if UIApplication.shared.applicationState == .active { await alerts.check() }
                try? await Task.sleep(for: .seconds(60))
            }
        }
        .onChange(of: alerts.tapped, initial: true) { _, count in
            if count > 0, shop.gate == .ready, pilot.selectedDivision == nil { preview = false; shopTest = true }
        }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background && pilot.selectedDivision != nil { sceneNeedsRecheck = true }
            if phase == .active { Task { await shop.check(); await alerts.check() } }
            if phase == .background { ShopAlerts.planCheck() }
            if phase == .active && sceneNeedsRecheck {
                Task {
                    await pilot.recheckWorkspace()
                    sceneNeedsRecheck = false
                }
            }
        }
    }

    private var chooser: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                HStack(spacing: 12) {
                    Image(systemName: "checkmark.shield")
                        .font(.title2.bold())
                        .foregroundStyle(InspectionDivision.clhm.accent)
                        .accessibilityHidden(true)
                    Text("Carol Lake Inspects").font(.title2.bold())
                }
                VStack(alignment: .leading, spacing: 7) {
                    Text("Choose your company").font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                    Text(shop.pass != nil ? "Signed in as \(shop.pass?.view.person.name ?? ""), \(shop.pass?.view.person.roleName ?? "")." : pilot.accessIdentity == nil
                         ? "Sign in with your work account. Your account determines which company you can open."
                         : "Only companies authorized for your work account can be opened.")
                        .foregroundStyle(.white.opacity(0.75))
                }
                ForEach(InspectionDivision.allCases) { division in
                    let allowed = division == .clhm && pilot.accessIdentity?.divisions.contains(division) == true
                    Button {
                        Task { await pilot.openDivision(division) }
                    } label: {
                        HStack(spacing: 14) {
                            DivisionLogo(division: division, height: 45)
                                .frame(width: 83, height: 52)
                                .accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 4) {
                                Text(division.name).font(.headline)
                                Text(division == .clmw ? "Coming later" : pilot.accessIdentity == nil ? "Work sign-in required" : allowed ? "Open workspace" : "Not assigned")
                                    .font(.caption).foregroundStyle(.white.opacity(0.73))
                            }
                            Spacer(minLength: 4)
                            Image(systemName: allowed ? "chevron.right" : "lock")
                                .foregroundStyle(division.accent).accessibilityHidden(true)
                        }
                        .padding(14)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(.white.opacity(allowed ? 0.105 : 0.06), in: RoundedRectangle(cornerRadius: 16))
                        .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(division.accent.opacity(allowed ? 0.7 : 0.22)))
                    }
                    .buttonStyle(.plain)
                    .disabled(!allowed || pilot.busy)
                    .accessibilityHint(allowed ? "Opens the authorized company workspace" : "This company is locked")
                }
                if pilot.config?.staffAccessEnabled == true {
                    if pilot.accessIdentity == nil {
                        Button {
                            Task { await pilot.verifyWorkAccount() }
                        } label: {
                            Label(pilot.busy ? "Checking access…" : "Sign in with work account", systemImage: "person.badge.key")
                                .frame(maxWidth: .infinity, minHeight: 41)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(InspectionDivision.clhm.accent)
                        .foregroundStyle(.black)
                        .disabled(pilot.busy)
                    } else {
                        Button("Sign out", role: .destructive) { pilot.endWorkspaceSession() }
                            .disabled(pilot.busy)
                    }
                } else {
                    VStack(alignment: .leading, spacing: 12) {
                        if shop.pass == nil {
                            Label("This device isn’t connected to the shop yet.", systemImage: "lock")
                                .foregroundStyle(.white.opacity(0.75))
                        }
                        Button {
                            shopTest = true
                        } label: {
                            Label("Open CLHM Shop Workspace", systemImage: "wrench.and.screwdriver")
                                .frame(maxWidth: .infinity, minHeight: 41)
                        }
                        .buttonStyle(.borderedProminent)
                        .tint(InspectionDivision.clhm.accent)
                        .foregroundStyle(.black)
                        Text("Shop jobs and practice jobs: intake, inspection, assembly and reports.")
                            .font(.footnote).foregroundStyle(.white.opacity(0.78))
                        HStack {
                            Button("Explore sample inspection") { preview = true }
                            Button(shop.pass == nil ? "Connect this \(UIDevice.current.model)" : "Change person") { connecting = true }
                        }
                        .buttonStyle(.bordered)
                        .tint(InspectionDivision.clhm.accent)
                    }
                }
                if !pilot.workspaceNotice.isEmpty {
                    Text(pilot.workspaceNotice).font(.footnote).foregroundStyle(.white.opacity(0.85))
                        .accessibilityIdentifier("workspace-notice")
                }
            }
            .frame(maxWidth: 570, alignment: .leading)
            .padding(.horizontal, 24).padding(.vertical, 34)
            .frame(maxWidth: .infinity)
        }
        .foregroundStyle(.white)
        .accessibilityIdentifier("company-picker")
    }
}

private struct DivisionLogo: View {
    let division: InspectionDivision
    let height: CGFloat
    var body: some View {
        if let mark = UIImage(named: division.asset) {
            Image(uiImage: mark)
                .resizable()
                .scaledToFit()
                .padding(6)
                .frame(maxWidth: .infinity)
                .frame(height: height)
                .background(Color.black.opacity(0.36), in: RoundedRectangle(cornerRadius: 8))
                .accessibilityLabel(division.name)
        } else {
            // A text fallback identifies the division without inventing a company logo.
            Text(division.rawValue.uppercased())
                .font(.caption.weight(.heavy).monospaced())
                .tracking(1.5)
                .foregroundStyle(division.accent)
                .frame(maxWidth: .infinity)
                .frame(height: height)
                .background(.white.opacity(0.075), in: RoundedRectangle(cornerRadius: 8))
                .accessibilityLabel(division.name)
        }
    }
}

private struct InspectionBootScreen: View {
    @State private var aligned = false
    @State private var scan = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    // CLMW identity palette: red #CD1F3B, graphite #212121, steel #63656B, silver #BCBEC0.
    private let brandRed = Color(red: 205.0 / 255, green: 31.0 / 255, blue: 59.0 / 255)
    private let graphite = Color(red: 33.0 / 255, green: 33.0 / 255, blue: 33.0 / 255)
    private let steel = Color(red: 100.0 / 255, green: 101.0 / 255, blue: 107.0 / 255)
    private let silver = Color(red: 187.0 / 255, green: 189.0 / 255, blue: 191.0 / 255)

    var body: some View {
        GeometryReader { geometry in
            let travel = min(geometry.size.width * 0.55, 230)
            ZStack {
                LinearGradient(colors: [graphite, .black], startPoint: .topLeading, endPoint: .bottomTrailing)
                LinearGradient(colors: [brandRed.opacity(0.24), .clear], startPoint: .topTrailing, endPoint: .center)
                    .accessibilityHidden(true)
                VStack(spacing: 15) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 20)
                            .strokeBorder(brandRed.opacity(0.92), lineWidth: 1.5)
                            .frame(width: 76, height: 76)
                            .rotationEffect(.degrees(aligned || reduceMotion ? 0 : -32))
                        Image(systemName: "checkmark.shield")
                            .font(.system(size: 36, weight: .semibold))
                            .foregroundStyle(silver)
                            .scaleEffect(aligned || reduceMotion ? 1 : 0.72)
                    }
                    Text("Carol Lake Inspects")
                        .font(.system(.largeTitle, design: .rounded, weight: .bold))
                        .multilineTextAlignment(.center)
                        .foregroundStyle(.white)
                        .offset(y: aligned || reduceMotion ? 0 : 12)
                    ZStack {
                        Capsule().fill(steel.opacity(0.6)).frame(width: 230, height: 2)
                        if !reduceMotion {
                            Capsule().fill(brandRed)
                                .frame(width: 56, height: 2)
                                .offset(x: scan ? 142 : -142)
                                .frame(width: 230, height: 2)
                                .clipped()
                        }
                    }
                    .accessibilityHidden(true)
                    HStack(spacing: 11) {
                        DivisionLogo(division: .clmw, height: 44)
                            .offset(x: aligned || reduceMotion ? 0 : -travel)
                        DivisionLogo(division: .clhm, height: 44)
                            .offset(x: aligned || reduceMotion ? 0 : travel)
                    }.frame(maxWidth: 286)
                }
                .padding(18)
            }
        }
        .ignoresSafeArea()
        .accessibilityElement(children: .combine)
        .task {
            guard !reduceMotion else { return }
            withAnimation(.spring(response: 0.42, dampingFraction: 0.72)) { aligned = true }
            try? await Task.sleep(for: .milliseconds(120))
            guard !Task.isCancelled else { return }
            withAnimation(.easeInOut(duration: 0.48)) { scan = true }
        }
    }
}

@MainActor
private struct DivisionWorkspace: View {
    private enum Sheet: String, Identifiable {
        case delivery, reports, voice, advisory
        var id: String { rawValue }
    }

    let division: InspectionDivision
    let account: UUID?
    let owner: Bool
    let localShop: Bool
    @ObservedObject var pilot: DeliveryPilot
    let onExit: () -> Void
    @State private var sheet: Sheet?
    @State private var requestedJob: String?
    @State private var reopenedInspection: InspectionResume?
    @State private var pdfExport: WorkbenchPDFExport?
    @State private var exportingPDF = false
    @State private var readyToEmail: ArchivedReport?
    @State private var emailing: ArchivedReport?
    @State private var submittedReport: ArchivedReport?
    @State private var emailsOnSubmit = false
    @StateObject private var submitSender = ReportSender()
    @ObservedObject private var filing = MondayFiling.shared
    @State private var filedReport: ArchivedReport?
    @ObservedObject private var shop = ShopAccess.shared
    @State private var exportFailed = false
    @State private var selectedMondayJob: MondayJobReadout?
    @StateObject private var reportStore: ReportArchiveStore
    private let webProfile: UUID?
    private var isPreview: Bool { account == nil }

    init(division: InspectionDivision, account: UUID?, owner: Bool, pilot: DeliveryPilot,
         localShop: Bool = false, onExit: @escaping () -> Void) {
        self.division = division
        self.account = account
        self.owner = owner
        self.pilot = pilot
        self.onExit = onExit
        self.localShop = localShop
        if localShop {
            self.webProfile = UUID(uuid: (0x25,0xd6,0x83,0x8c,0x81,0x11,0x46,0x36,0xb0,0x35,0x44,0xf3,0x87,0x06,0xd4,0x92))
            let root = URL.applicationSupportDirectory.appending(path: "InspectionWorkspaces", directoryHint: .isDirectory)
                .appending(path: "StandaloneShopTest", directoryHint: .isDirectory)
            _reportStore = StateObject(wrappedValue: ReportArchiveStore(baseDirectory: root))
        } else if let account {
            let organization = pilot.config?.tenant.uuidString.lowercased() ?? "unconfigured"
            let profileName = "carol-lake-inspects:v1:" + organization + ":" + account.uuidString.lowercased() + ":" + division.rawValue
            var hash = Array(SHA256.hash(data: Data(profileName.utf8)).prefix(16))
            hash[6] = (hash[6] & 0x0f) | 0x50
            hash[8] = (hash[8] & 0x3f) | 0x80
            self.webProfile = UUID(uuid: (hash[0],hash[1],hash[2],hash[3],hash[4],hash[5],hash[6],hash[7],
                                          hash[8],hash[9],hash[10],hash[11],hash[12],hash[13],hash[14],hash[15]))
            let root = URL.applicationSupportDirectory.appending(path: "InspectionWorkspaces", directoryHint: .isDirectory)
                .appending(path: organization, directoryHint: .isDirectory)
                .appending(path: account.uuidString.lowercased(), directoryHint: .isDirectory)
                .appending(path: division.rawValue, directoryHint: .isDirectory)
            _reportStore = StateObject(wrappedValue: ReportArchiveStore(baseDirectory: root))
        } else {
            self.webProfile = nil
            // Persist only synthetic archived snapshots in a separate sample-only store.
            // The preview WebKit session is ephemeral and never opens earlier local drafts.
            let root = URL.applicationSupportDirectory.appending(path: "InspectionWorkspaces", directoryHint: .isDirectory)
                .appending(path: "SampleOnly", directoryHint: .isDirectory)
            _reportStore = StateObject(wrappedValue: ReportArchiveStore(baseDirectory: root))
        }
    }

    var body: some View {
        Group {
            if division == .clhm {
                CylinderWorkbench(requestedJob: $requestedJob, reopenedInspection: $reopenedInspection,
                                   selectedMondayJob: $selectedMondayJob, archiveStore: reportStore,
                                   webProfile: webProfile, sampleOnly: isPreview, localShop: localShop, access: shop.pageJSON, machines: shop.listJSON(.machines), history: shop.listJSON(.history), onExport: { pdf, report, submitted in
                    // Submit also adds the PDF to the job on Monday, when the shop has that connected.
                    let filing = submitted && self.filing.add(report, store: reportStore)
                    filedReport = filing ? report : nil
                    // With a sender set up, Submit emails the PDF and skips the Files window.
                    if submitted, submitSender.sendSubmitted(report, store: reportStore) {
                        readyToEmail = nil
                        submittedReport = report
                        return
                    }
                    guard !filing, !exportingPDF else { return }
                    pdfExport = WorkbenchPDFExport(document: SavedReportExportDocument(pdf: pdf),
                                                   filename: report.exportFilename, report: report)
                    exportingPDF = true
                }, onExportFailure: { exportFailed = true })
            } else {
                VStack(spacing: 16) {
                    DivisionLogo(division: division, height: 66).frame(maxWidth: 225)
                    Text("Metal Works workspace").font(.title2.bold())
                    Text("Metal Works comes later. This build focuses on Hydraulics and Machining.")
                        .foregroundStyle(.white.opacity(0.76))
                        .multilineTextAlignment(.center)
                }
                .frame(maxWidth: 430).padding(24)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .foregroundStyle(.white)
            }
        }
        .safeAreaInset(edge: .top, spacing: 0) { toolbar }
        .background(inspectionNavy)
        .sheet(item: $sheet) { active in
            switch active {
            case .delivery:
                if isPreview { DeliveryPilotView() } else {
                NavigationStack {
                    List {
                        Label("Controlled staff access", systemImage: "person.badge.key").font(.headline)
                        Button("Load authorized employees") { Task { await pilot.manageStaffAccess() } }
                            .disabled(pilot.busy)
                        if !pilot.staffAccessNote.isEmpty { Text(pilot.staffAccessNote).font(.footnote) }
                        ForEach(pilot.staffAccessRows) { person in
                            VStack(alignment: .leading, spacing: 5) {
                                Text(person.name)
                                Text(person.division?.name ?? (person.role == "owner" ? "Both companies" : "No verified division"))
                                    .font(.caption).foregroundStyle(.secondary)
                                if person.role != "owner" {
                                    Button(person.enabled ? "Remove access" : "Grant access") {
                                        Task { await pilot.manageStaffAccess(person) }
                                    }
                                    .disabled(pilot.busy || person.division == nil)
                                }
                            }
                        }
                    }.navigationTitle("Staff Access")
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { sheet = nil } } }
                }
                }
            case .advisory:
                NavigationStack {
                    AdvisoryView(pilot: pilot)
                        .navigationTitle("Inspection assistant")
                        .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { sheet = nil } } }
                }
            case .reports:
                ReportLibraryView(store: reportStore, canDeliver: false,
                                  onResume: { snapshot, assembly in
                                      sheet = nil
                                      reopenedInspection = InspectionResume(snapshot: snapshot, assembly: assembly)
                                  })
            case .voice:
                JobVoiceLookupView(records: reportStore.reports.filter { localShop || $0.metadata.isSample == isPreview }.map { report in
                    let m = report.metadata
                    return JobVoiceRecord(id: report.id, jobNumber: m.job, arrivalDate: m.arrival,
                                          cylinderType: m.cylinderType, unit: m.unit, serial: m.serial, customer: m.customer, savedAt: report.savedAt)
                }, onOpenJob: { job in
                    sheet = nil
                    requestedJob = job
                }, onMondayLookup: !isPreview && pilot.config?.mondayLookupEnabled == true ? { job in
                    try await pilot.readMondayJobContext(job)
                } : nil, onStartFromMonday: { card in
                    sheet = nil
                    selectedMondayJob = card
                })
            }
        }
        .fileExporter(isPresented: $exportingPDF, document: pdfExport?.document,
                      contentType: .pdf, defaultFilename: pdfExport?.filename ?? "Inspection") { result in
            pdfExport = nil
            if case .failure = result { exportFailed = true }
        }
        .onChange(of: exportingPDF) { _, showing in
            if showing { readyToEmail = pdfExport?.report } else { pdfExport = nil }
        }
        .onAppear { emailsOnSubmit = ReportSender.emailsOnSubmit }
        .onChange(of: sheet) { _, _ in emailsOnSubmit = ReportSender.emailsOnSubmit }
        .onChange(of: emailing) { _, _ in emailsOnSubmit = ReportSender.emailsOnSubmit }
        .onChange(of: shop.pass) { _, _ in
            emailsOnSubmit = ReportSender.emailsOnSubmit
            Task { await submitSender.sendWaiting(reportStore) }
            Task { await filing.run(reportStore) }
        }
        .task {
            // Runs again each time the app comes back to the front.
            while !Task.isCancelled {
                await submitSender.sendWaiting(reportStore)
                await filing.run(reportStore)
                try? await Task.sleep(for: .seconds(120))
            }
        }
        .sheet(item: $emailing) { report in
            NavigationStack {
                ReportEmailView(report: report, store: reportStore)
                    .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Done") { emailing = nil } } }
            }
        }
        .alert("Could not save to Files", isPresented: $exportFailed) {
            Button("OK", role: .cancel) {}
        } message: {
            Text("If the report is shown in Reports, its archived copy is still on this device. Try Save PDF to Files again.")
        }
    }

    private var toolbar: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 8) {
                Button(action: onExit) {
                    Image(systemName: "chevron.backward").frame(minWidth: 44, minHeight: 44)
                }.accessibilityLabel(isPreview ? "Close sample preview" : "Choose another company")
                Text(localShop ? "CLHM Shop Workspace" : isPreview ? "Sample inspection" : division.name)
                    .font(.subheadline.weight(.semibold)).foregroundStyle(.white)
                    .lineLimit(1).minimumScaleFactor(0.75)
                Spacer(minLength: 0)
                if isPreview && !localShop {
                    Button { sheet = .delivery } label: {
                        Image(systemName: "tray.and.arrow.up").frame(minWidth: 44, minHeight: 44)
                    }.accessibilityLabel("Preview report delivery")
                }
                if owner {
                    Button { sheet = .delivery } label: {
                        Image(systemName: "person.badge.key").frame(minWidth: 44, minHeight: 44)
                    }.accessibilityLabel("Manage staff access")
                }
                if division == .clhm {
                    if !isPreview && pilot.config?.advisoryEnabled == true {
                        Button { sheet = .advisory } label: {
                            Image(systemName: "sparkles").frame(minWidth: 44, minHeight: 44)
                        }.accessibilityLabel("Inspection assistant")
                    }
                    Button { sheet = .reports } label: {
                        ViewThatFits(in: .horizontal) {
                            Label("Reports", systemImage: "folder").font(.subheadline.weight(.semibold))
                                .padding(.horizontal, 6).fixedSize()
                            Image(systemName: "folder")
                        }.frame(minWidth: 44, minHeight: 44)
                    }.accessibilityLabel("Saved reports")
                    Button { sheet = .voice } label: {
                        ViewThatFits(in: .horizontal) {
                            Label("Find Job", systemImage: "magnifyingglass").font(.subheadline.weight(.semibold))
                                .padding(.horizontal, 6).fixedSize()
                            Image(systemName: "magnifyingglass")
                        }.frame(minWidth: 44, minHeight: 44)
                    }.accessibilityLabel("Find job by voice or typing")
                }
            }
            if isPreview || emailsOnSubmit {
                Label((isPreview && !localShop ? "Practice data only. " : "") + (emailsOnSubmit ? (filing.isOn ? "Each submitted stage is emailed and added to its job on Monday." : "Each submitted stage is emailed to your default recipients.")
                       : "Reports stay on this device until you email one."), systemImage: emailsOnSubmit ? "paperplane" : "eye")
                    .font(.caption).foregroundStyle(.white.opacity(0.78)).padding(.bottom, 8)
            }
            if let report = submittedReport {
                SubmittedEmailBanner(report: submitSender.current ?? report, sender: submitSender,
                                     onOpen: { submittedReport = nil; emailing = submitSender.current ?? report },
                                     onClose: { submittedReport = nil })
            }
            if let report = filedReport {
                HStack(alignment: .top, spacing: 12) {
                    MondayStatusView(report: report, store: reportStore, offersToFile: false)
                    Spacer(minLength: 0)
                    Button { filedReport = nil } label: {
                        Image(systemName: "xmark").frame(minWidth: 44, minHeight: 44)
                    }.accessibilityLabel("Dismiss")
                }
                .font(.subheadline.weight(.semibold)).tint(.white).foregroundStyle(.white).frame(minHeight: 44)
            }
            if let report = readyToEmail, !exportingPDF {
                HStack(spacing: 12) {
                    Button { readyToEmail = nil; emailing = report } label: {
                        Label("Email \(report.jobLabel) report", systemImage: "paperplane.fill")
                            .font(.subheadline.weight(.semibold)).frame(minHeight: 44)
                    }
                    Spacer(minLength: 0)
                    Button { readyToEmail = nil } label: {
                        Image(systemName: "xmark").frame(minWidth: 44, minHeight: 44)
                    }.accessibilityLabel("Not now")
                }
            }
        }
        .tint(division.accent)
        .padding(.horizontal, 10)
        .background(inspectionNavy)
    }
}

@MainActor
private struct CylinderWorkbench: UIViewRepresentable {
    @Binding var requestedJob: String?
    @Binding var reopenedInspection: InspectionResume?
    @Binding var selectedMondayJob: MondayJobReadout?
    let archiveStore: ReportArchiveStore
    let webProfile: UUID?
    let sampleOnly: Bool
    let localShop: Bool
    let access: String
    let machines: String
    let history: String
    let onExport: (Data, ArchivedReport, Bool) -> Void
    let onExportFailure: () -> Void
    func makeCoordinator() -> Coordinator {
        Coordinator(archiveStore: archiveStore, sampleOnly: sampleOnly, localShop: localShop,
                    onExport: onExport, onExportFailure: onExportFailure)
    }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = webProfile.map { WKWebsiteDataStore(forIdentifier: $0) } ?? .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        config.allowsInlineMediaPlayback = true
        config.applicationNameForUserAgent = "CarolLakeInspects"
        let bridge = config.userContentController
        bridge.add(context.coordinator, name: "printCylinderIQ")
        bridge.add(context.coordinator, name: "archiveCylinderIQ")
        bridge.add(context.coordinator, name: "checkpointCylinderIQ")
        bridge.add(context.coordinator, name: "videoCylinderIQ")
        bridge.add(context.coordinator, name: "writerCylinderIQ")
        bridge.add(context.coordinator, name: "backupCylinderIQ")
        context.coordinator.access = access
        context.coordinator.machines = machines
        context.coordinator.history = history
        if localShop {
            bridge.add(context.coordinator, name: "openShopReport")
            bridge.addUserScript(WKUserScript(source: "Object.defineProperty(window, 'localShopTest', { value: true })",
                                              injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        bridge.addUserScript(WKUserScript(source: """
            window.print = function() {
                const report = document.getElementById('print');
                if (report && report.innerHTML.trim()) {
                    window.webkit.messageHandlers.printCylinderIQ.postMessage({html:report.innerHTML,...window.clhmPrintIdentity});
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
            view.loadHTMLString("<h1>Carol Lake Inspects resources are missing</h1>", baseURL: nil)
        }
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        if context.coordinator.access != access {
            context.coordinator.access = access
            context.coordinator.sendAccess(view)
        }
        if context.coordinator.machines != machines {
            context.coordinator.machines = machines
            context.coordinator.sendMachines(view)
        }
        if context.coordinator.history != history {
            context.coordinator.history = history
            context.coordinator.sendHistory(view)
        }
        if let snapshot = reopenedInspection {
            DispatchQueue.main.async {
                guard reopenedInspection == snapshot else { return }
                reopenedInspection = nil
                view.callAsyncJavaScript("window.reopenCylinderInspection(snapshot, assembly)",
                                         arguments: ["snapshot": snapshot.snapshot, "assembly": snapshot.assembly],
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
        view.configuration.userContentController.removeScriptMessageHandler(forName: "checkpointCylinderIQ")
        view.configuration.userContentController.removeScriptMessageHandler(forName: "videoCylinderIQ")
        view.configuration.userContentController.removeScriptMessageHandler(forName: "writerCylinderIQ")
        view.configuration.userContentController.removeScriptMessageHandler(forName: "backupCylinderIQ")
        view.configuration.userContentController.removeScriptMessageHandler(forName: "openShopReport")
        view.stopLoading()
        view.uiDelegate = nil
        view.navigationDelegate = nil
    }

    @MainActor
    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var bundleRoot: URL?
        weak var reportWebView: WKWebView?
        var access = "null"
        var machines = "null"
        var history = "null"

        func sendAccess(_ view: WKWebView) {
            view.callAsyncJavaScript("window.setShopAccess(JSON.parse(access))", arguments: ["access": access],
                                     in: nil, in: .page, completionHandler: nil)
        }

        func sendMachines(_ view: WKWebView) {
            view.callAsyncJavaScript("window.setShopMachines(JSON.parse(machines))", arguments: ["machines": machines],
                                     in: nil, in: .page, completionHandler: nil)
        }

        func sendHistory(_ view: WKWebView) {
            view.callAsyncJavaScript("window.setShopHistory(JSON.parse(history))", arguments: ["history": history],
                                     in: nil, in: .page, completionHandler: nil)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { sendAccess(webView); sendMachines(webView); sendHistory(webView) }
        private let archiveStore: ReportArchiveStore
        private let sampleOnly: Bool
        private let localShop: Bool

        private func isReservedTestJob(_ job: String) -> Bool {
            job.range(of: #"^91[0-9]{3}-[0-9]{2}$"#, options: .regularExpression) != nil
        }

        /// The queue holds practice jobs (91xxx) and real shop jobs. The number alone decides which one a report is.
        private func isQueueJob(_ job: String) -> Bool {
            job.range(of: #"^[0-9]{5}-[0-9]{2}$"#, options: .regularExpression) != nil && !job.hasPrefix("00000")
        }

        private let onExport: (Data, ArchivedReport, Bool) -> Void
        private let onExportFailure: () -> Void

        init(archiveStore: ReportArchiveStore, sampleOnly: Bool, localShop: Bool,
             onExport: @escaping (Data, ArchivedReport, Bool) -> Void, onExportFailure: @escaping () -> Void) {
            self.archiveStore = archiveStore
            self.sampleOnly = sampleOnly
            self.localShop = localShop
            self.onExport = onExport
            self.onExportFailure = onExportFailure
        }

        private func finishPDF(_ report: ArchivedReport, export: Bool, submitted: Bool) {
            guard export else { return }
            Task {
                do { onExport(try await archiveStore.pdfDataForExport(of: report), report, submitted) }
                catch { onExportFailure() }
            }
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
            guard let html = payload["html"] as? String, !html.isEmpty, html.utf8.count < 24_000_000,
                  let kindName = payload["kind"] as? String, let kind = ArchivedReport.Kind(rawValue: kindName),
                  let revision = payload["revision"] as? Int, revision > 0,
                  let job = payload["job"] as? String, let source = payload["sourceID"] as? String,
                  key == source + ":" + kindName + ":" + String(revision),
                  job.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil else { finish(false); return }
            let sample = job == "00000" || job.hasPrefix("00000-")
            guard localShop ? isQueueJob(job) : (!sampleOnly || sample) else { finish(false); return }
            let export = payload["exportToFiles"] as? Bool == true
            let submitted = payload["emailOnSubmit"] as? Bool == true
            // Match legacy exports by their original normalized record markup, not the new design.
            guard let identityMarkup = payload["archivalIdentityHTML"] as? String,
                  !identityMarkup.isEmpty, identityMarkup.utf8.count < 24_000_000 else { finish(false); return }
            let hash = SHA256.hash(data: Data(identityMarkup.utf8)).map { String(format: "%02x", $0) }.joined()
            let meta = ArchivedReport.Metadata(job:job,kind:kind,revision:revision,
                arrival:payload["arrival"] as? String,cylinderType:payload["cylinderType"] as? String,
                unit:payload["unit"] as? String,customer:payload["customer"] as? String,serial:payload["serial"] as? String,
                sourceID:source,snapshotDigest:hash,isSample:localShop ? isReservedTestJob(job) : (payload["isSample"] as? Bool ?? false))
            do {
                if let existing = try archiveStore.existingReport(matching: meta) {
                    finish(true)
                    finishPDF(existing, export: export, submitted: submitted)
                    return
                }
            } catch { finish(false); return }
            Task {
                guard let pdf = await ReportPDF.render(html, job: job, kind: kindName, revision: revision,
                                                sample: meta.isSample) else { finish(false); return }
                let snapshot = (payload["editorSnapshot"] as? String).flatMap { $0.utf8.count <= ReportArchiveStore.maxSnapshotBytes ? Data($0.utf8) : nil }
                do {
                    let videos = (payload["videos"] as? [[String: Any]] ?? []).compactMap { row -> ArchivedVideo? in
                        guard let id = row["id"] as? String, let name = row["name"] as? String else { return nil }
                        return ArchivedVideo(id: id, name: name)
                    }
                    let report = try archiveStore.archive(pdf: pdf, metadata: meta, editableSnapshot: snapshot, videos: videos)
                    finish(true)
                    finishPDF(report, export: export, submitted: submitted)
                } catch { finish(false) }
            }
        }

        private func checkpointAssembly(_ payload: [String: Any], view: WKWebView) {
            guard let key = payload["key"] as? String, key.utf8.count <= 180 else { return }
            let saved: Bool
            if let source = payload["sourceID"] as? String, let job = payload["job"] as? String,
               let revision = payload["revision"] as? Int, let sample = payload["isSample"] as? Bool,
               let action = payload["action"] as? String, key == source + ":" + String(revision),
               job.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil,
               (localShop ? (isQueueJob(job) && sample == isReservedTestJob(job)) : (!sampleOnly || (sample && (job == "00000" || job.hasPrefix("00000-"))))) {
                do {
                    if action == "save", let draft = payload["snapshot"] as? String {
                        try archiveStore.writeAssemblyDraft(draft, job: job, sourceID: source,
                                                            revision: revision, sample: sample)
                    } else if action == "discard" {
                        try archiveStore.removeAssemblyDraft(job: job, sourceID: source, revision: revision, sample: sample)
                    } else { throw ReportArchiveStore.ArchiveError.invalidIdentity }
                    saved = true
                } catch { saved = false }
            } else { saved = false }
            view.callAsyncJavaScript("window.assemblyCheckpointResult(key, saved)",
                                     arguments: ["key": key, "saved": saved],
                                     in: nil, in: .page, completionHandler: nil)
        }

        private func handleWriter(_ payload: [String: Any], view: WKWebView) {
            if payload["action"] as? String == "status" {
                view.callAsyncJavaScript("window.cylinderWriterStatus(state)", arguments: ["state": NoteWriter.status],
                                         in: nil, in: .page, completionHandler: nil)
                return
            }
            guard payload["action"] as? String == "write", let id = payload["id"] as? String,
                  let text = payload["text"] as? String else { return }
            let summary = payload["task"] as? String == "summary"
            let avoid = String((payload["avoid"] as? String ?? "").prefix(200))
            Task {
                let draft = await NoteWriter.write(text, summary: summary, avoid: avoid) ?? ""
                view.callAsyncJavaScript("window.cylinderWriterResult(id, text)", arguments: ["id": id, "text": draft],
                                         in: nil, in: .page, completionHandler: nil)
            }
        }

        /// The page decides what to back up. The device token stays here and is never given to the page.
        private func handleBackup(_ payload: [String: Any], view: WKWebView) {
            guard localShop, let id = payload["id"] as? Int, let call = payload["call"] as? String,
                  let body = payload["body"] as? String, body.utf8.count <= 1_400_000 else { return }
            struct Clip: Decodable { let id: String; let hashes: [String]? }
            let clip = call.hasPrefix("video") ? try? JSONDecoder().decode(Clip.self, from: Data(body.utf8)) : nil
            Task {
                let text: String
                if call == "mondayopen" {
                    let link = await ShopAccess.shared.mondayLink(Data(body.utf8))
                    if let url = link.url, let presenter = view.window?.rootViewController {
                        (presenter.presentedViewController ?? presenter).present(SFSafariViewController(url: url), animated: true)
                        text = #"{"opened":true}"#
                    } else { text = String(decoding: (try? JSONEncoder().encode(["error": link.problem])) ?? Data("{}".utf8), as: UTF8.self) }
                } else if let clip, call == "video" {
                    text = await ShopAccess.shared.sendVideo(archiveStore.videoURL(clip.id))
                } else if let clip, call == "videoget", let file = try? archiveStore.newVideoURL(clip.id) {
                    text = await ShopAccess.shared.bringVideo(clip.hashes ?? [], to: file)
                } else {
                    text = await ShopAccess.shared.backup(call, Data(body.utf8))
                }
                view.callAsyncJavaScript("window.backupReply(id, text)", arguments: ["id": id, "text": text],
                                         in: nil, in: .page, completionHandler: nil)
            }
        }

        private var videoPicker: ReportVideoPicker?

        private func handleVideo(_ payload: [String: Any], view: WKWebView) {
            guard let id = payload["id"] as? String, let presenter = view.window?.rootViewController else { return }
            if payload["action"] as? String == "play" {
                if let url = archiveStore.videoURL(id) { presenter.playVideo(url) }
                return
            }
            func reply(_ result: Any, _ problem: String) {
                videoPicker = nil
                view.callAsyncJavaScript("window.cylinderVideoResult(id, result, problem)",
                                         arguments: ["id": id, "result": result, "problem": problem],
                                         in: nil, in: .page, completionHandler: nil)
            }
            guard payload["action"] as? String == "add", videoPicker == nil,
                  let destination = try? archiveStore.newVideoURL(id) else {
                reply(NSNull(), "The video could not be added."); return
            }
            let picker = ReportVideoPicker(destination: destination) { outcome in
                switch outcome {
                case .saved(let clip): reply(["seconds": clip.seconds, "frames": clip.frames], "")
                case .cancelled: reply(NSNull(), "")
                case .failed(let problem): reply(NSNull(), problem)
                }
            }
            videoPicker = picker
            picker.start(camera: payload["source"] as? String == "camera", from: presenter.topmost)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.frameInfo.isMainFrame, let source = message.frameInfo.request.url,
                  source.isFileURL, source.lastPathComponent == "index.html",
                  source.deletingLastPathComponent().standardizedFileURL == bundleRoot else { return }
            if message.name == "archiveCylinderIQ", let payload = message.body as? [String: Any], let view = reportWebView {
                saveArchive(payload, view: view)
                return
            }
            if message.name == "checkpointCylinderIQ", let payload = message.body as? [String: Any], let view = reportWebView {
                checkpointAssembly(payload, view: view)
                return
            }
            if message.name == "writerCylinderIQ", let payload = message.body as? [String: Any], let view = reportWebView {
                handleWriter(payload, view: view)
                return
            }
            if message.name == "backupCylinderIQ", let payload = message.body as? [String: Any], let view = reportWebView {
                handleBackup(payload, view: view)
                return
            }
            if message.name == "videoCylinderIQ", let payload = message.body as? [String: Any], let view = reportWebView {
                handleVideo(payload, view: view)
                return
            }
            if localShop, message.name == "openShopReport", let p = message.body as? [String: Any],
               let job = p["job"] as? String, isQueueJob(job), let source = p["sourceID"] as? String,
               let view = reportWebView {
                let report = archiveStore.reports.first { $0.metadata.job == job && $0.metadata.sourceID == source && $0.metadata.isSample == isReservedTestJob(job) }
                if let report, let snapshot = archiveStore.latestEditableInspection(for: report) {
                    view.callAsyncJavaScript("window.reopenCylinderInspection(snapshot, assembly)",
                                             arguments: ["snapshot": snapshot, "assembly": p["assembly"] as? Bool == true],
                                             in: nil, in: .page, completionHandler: nil)
                } else {
                    view.callAsyncJavaScript("window.shopReportUnavailable()", arguments: [:],
                                             in: nil, in: .page, completionHandler: nil)
                }
                return
            }
            guard !sampleOnly, message.name == "printCylinderIQ", let request = message.body as? [String: Any],
                  let html = request["html"] as? String, html.utf8.count < 24_000_000,
                  let job = request["job"] as? String,
                  job.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil,
                  let kind = request["kind"] as? String, let revision = request["revision"] as? Int,
                  (1...1_000_000).contains(revision) else { return }
            let sample = localShop ? isReservedTestJob(job) : request["sample"] as? Bool == true
            Task {
                guard let pdf = await ReportPDF.render(html, job: job, kind: kind, revision: revision, sample: sample) else { return }
                let printer = UIPrintInteractionController.shared
                let info = UIPrintInfo(dictionary: nil)
                info.jobName = "Carol Lake Inspects report"
                info.outputType = .general
                printer.printInfo = info
                printer.printingItem = pdf
                printer.present(animated: true)
            }
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            guard frame.isMainFrame, let presenter = webView.window?.rootViewController else {
                completionHandler(false); return
            }
            let dialog = UIAlertController(title: "Carol Lake Inspects", message: message, preferredStyle: .alert)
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
    let savedPdfEmailTestEnabled: Bool?
    let mondayLookupEnabled: Bool?
    let staffAccessEnabled: Bool?
    let advisoryEnabled: Bool?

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
    let division: InspectionDivision?
    var id: UUID { oid }
}

private struct InspectionAccessIdentity: Decodable {
    let oid: UUID
    let role: String
    let divisions: [InspectionDivision]
}

@MainActor private final class DeliveryPilot: NSObject, ObservableObject, ASWebAuthenticationPresentationContextProviding {
    @Published private(set) var accessIdentity: InspectionAccessIdentity?
    @Published private(set) var selectedDivision: InspectionDivision?
    @Published private(set) var workspaceNotice = ""
    private var workspaceBearer: String?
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
    private func authorize(_ config: DeliveryConfig, chooseWorkAccount: Bool = false) async throws -> String {
        let verifier = (UUID().uuidString + UUID().uuidString).lowercased()
        let challenge = base64url(Data(SHA256.hash(data: Data(verifier.utf8))))
        let state = UUID().uuidString
        let client = config.mobile.uuidString.lowercased()
        func item(_ n: String, _ v: String) -> URLQueryItem { URLQueryItem(name: n, value: v) }
        var authItems = [
            item("client_id",client),item("response_type","code"),item("response_mode","query"),
            item("redirect_uri",config.redirect),item("scope",config.scope),
            item("state",state),item("code_challenge",challenge),item("code_challenge_method","S256")
        ]
        if chooseWorkAccount { authItems.append(item("prompt", "select_account")) }
        guard let auth = URL(string: config.authOrigin + "authorize?" + encode(authItems)),
              let tokenURL = URL(string: config.authOrigin + "token") else { throw Failure() }
        let callback: URL = try await withCheckedThrowingContinuation { continuation in
            let session = ASWebAuthenticationSession(url: auth, callbackURLScheme: "cylinderiq-clhm-auth") { url, error in
                if let url { continuation.resume(returning: url) }
                else { continuation.resume(throwing: error ?? Failure()) }
            }
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = chooseWorkAccount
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

    var canUseAdvisory: Bool {
        config?.advisoryEnabled == true && selectedDivision == .clhm &&
        accessIdentity?.divisions.contains(.clhm) == true && workspaceBearer != nil
    }

    func reviewAdvisory() async {
        guard canUseAdvisory, let config, let bearer = workspaceBearer,
              let identity = accessIdentity, !busy else { return }
        let findings = selectedFindings.sorted(), completed = completedSections.sorted()
        busy = true; advice = nil; adviceMessage = "Preparing suggestions for technician review…"
        defer { busy = false }
        do {
            var request = URLRequest(url: config.origin.appendingPathComponent("v1").appendingPathComponent("advisory"), timeoutInterval: 12)
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            request.setValue(InspectionDivision.clhm.rawValue, forHTTPHeaderField: "X-CylinderIQ-Division")
            request.httpBody = try JSONEncoder().encode(["findings":findings,"completed":completed])
            let (data,response) = try await http.data(for: request)
            guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
            let draft = try JSONDecoder().decode(PilotAdvisory.self, from: data)
            guard workspaceBearer == bearer, selectedDivision == .clhm,
                  accessIdentity?.oid == identity.oid, ["ai-assisted", "local"].contains(draft.mode) else { return }
            advice = draft
            adviceMessage = draft.mode == "ai-assisted" ? "AI-assisted draft. Check against physical evidence." : "Local rules draft. Live AI is off or unavailable."
        } catch {
            guard workspaceBearer == bearer, selectedDivision == .clhm, accessIdentity?.oid == identity.oid else { return }
            adviceMessage = "Online advisory unavailable. Keep working with the local inspection review."
        }
    }

    private func checkWorkAccess(_ config: DeliveryConfig, bearer: String) async throws -> InspectionAccessIdentity {
        let url = config.origin.appendingPathComponent("v1").appendingPathComponent("staff")
            .appendingPathComponent("access").appendingPathComponent("me")
        var request = URLRequest(url: url, timeoutInterval: 15)
        request.httpMethod = "POST"
        request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = Data("{}".utf8)
        let (data, response) = try await http.data(for: request)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure() }
        let identity = try JSONDecoder().decode(InspectionAccessIdentity.self, from: data)
        guard identity.role == "owner" || identity.role == "member",
              Set(identity.divisions).count == identity.divisions.count,
              identity.role == "owner" || identity.divisions.count <= 1 else { throw Failure() }
        return identity
    }

    func verifyWorkAccount() async {
        guard let config, config.staffAccessEnabled == true, !busy else { return }
        busy = true
        workspaceNotice = ""
        defer { busy = false; browser = nil }
        do {
            let token = try await authorize(config, chooseWorkAccount: true)
            let identity = try await checkWorkAccess(config, bearer: token)
            try Task.checkCancellation()
            workspaceBearer = token
            accessIdentity = identity
            if !identity.divisions.contains(.clhm) {
                workspaceNotice = "Your account has no Hydraulics and Machining workspace access in this build."
            }
        } catch {
            endWorkspaceSession()
            workspaceNotice = "Your company access couldn’t be verified. Try signing in again or contact your app owner."
        }
    }

    func openDivision(_ division: InspectionDivision) async {
        guard division == .clhm, let config, let bearer = workspaceBearer, let previous = accessIdentity,
              previous.divisions.contains(division), !busy else { return }
        busy = true
        defer { busy = false }
        do {
            let verified = try await checkWorkAccess(config, bearer: bearer)
            try Task.checkCancellation()
            guard verified.oid == previous.oid, verified.divisions.contains(division) else { throw Failure() }
            accessIdentity = verified
            selectedDivision = division
            workspaceNotice = ""
        } catch {
            endWorkspaceSession()
            workspaceNotice = "Your company access couldn’t be verified. Sign in again to open a workspace."
        }
    }

    func recheckWorkspace() async {
        guard let selected = selectedDivision, let config, let bearer = workspaceBearer, let previous = accessIdentity else { return }
        do {
            let verified = try await checkWorkAccess(config, bearer: bearer)
            guard workspaceBearer == bearer, selectedDivision == selected else { return }
            guard verified.oid == previous.oid, verified.divisions.contains(selected) else { throw Failure() }
            accessIdentity = verified
        } catch {
            guard workspaceBearer == bearer, selectedDivision == selected else { return }
            endWorkspaceSession()
            workspaceNotice = "Your session needs to be verified again. Sign in to reopen your workspace."
        }
    }

    func leaveDivision() {
        selectedDivision = nil
        staffAccessRows = []
        staffAccessNote = ""
        selectedFindings = []; completedSections = []; dictatedNote = ""; localNote = ""; advice = nil; adviceMessage = ""
    }

    func endWorkspaceSession() {
        leaveDivision()
        workspaceBearer = nil
        accessIdentity = nil
        ownerToken = nil
        rosterToken = nil
        testToken = nil
        workspaceNotice = ""
    }

    func manageStaffAccess(_ change: StaffAccessRow? = nil) async {
        guard let config, config.staffAccessEnabled == true, !busy,
              accessIdentity?.role == "owner", let workToken = workspaceBearer else { return }
        busy = true
        staffAccessNote = change == nil ? "Checking owner access…" : "Saving access…"
        defer { busy = false; browser = nil }
        do {
            let bearer = workToken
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
            staffAccessNote = change == nil ? "Only verified Carol Lake staff appear here." : "Access updated."
        } catch {
            ownerToken = nil
            staffAccessRows = []
            staffAccessNote = "Access could not be verified. Sign in as the Carol Lake Inspects owner and reload."
        }
    }

    private func connectMonday(_ config: DeliveryConfig, workToken: String, division: InspectionDivision) async throws {
        let endpoint = config.origin.appendingPathComponent("v1").appendingPathComponent("monday")
            .appendingPathComponent("oauth").appendingPathComponent("start")
        var request = URLRequest(url: endpoint, timeoutInterval: 20)
        request.httpMethod = "POST"
        request.setValue("Bearer " + workToken, forHTTPHeaderField: "Authorization")
        request.setValue(division.rawValue, forHTTPHeaderField: "X-CylinderIQ-Division")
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
              let division = selectedDivision, let bearer = workspaceBearer,
              accessIdentity?.divisions.contains(division) == true,
              e2.range(of: #"^[0-9]{5}(-[0-9]{2})?$"#, options: .regularExpression) != nil else { throw Failure() }
        defer { browser = nil }
        try Task.checkCancellation()
        var request = URLRequest(url:config.origin.appendingPathComponent("v1").appendingPathComponent("job").appendingPathComponent("context"),timeoutInterval:45)
        request.httpMethod = "POST"
        request.setValue("application/json",forHTTPHeaderField:"Content-Type")
        request.setValue("Bearer " + bearer,forHTTPHeaderField:"Authorization")
        request.setValue(division.rawValue,forHTTPHeaderField:"X-CylinderIQ-Division")
        request.httpBody = try JSONEncoder().encode(["e2":e2])
        var (data,response) = try await http.data(for:request)
        if (response as? HTTPURLResponse)?.statusCode == 428 {
            try await connectMonday(config, workToken: bearer, division: division)
            try Task.checkCancellation()
            (data,response) = try await http.data(for:request)
        }
        struct Reply: Decodable { let query: String; let records: [MondayJobReadout] }
        guard selectedDivision == division, workspaceBearer == bearer else { throw Failure() }
        guard (response as? HTTPURLResponse)?.statusCode == 200 else {
            if [401, 403].contains((response as? HTTPURLResponse)?.statusCode ?? 0) { await recheckWorkspace() }
            throw Failure()
        }
        let decoded = try JSONDecoder().decode(Reply.self, from:data)
        guard decoded.query == e2, decoded.records.count<=24,
              decoded.records.allSatisfy({ $0.source.scheme == "https" && $0.source.host?.hasSuffix(".monday.com") == true }) else { throw Failure() }
        return decoded.records
    }

    var savedSampleEmailConfigured: Bool { config?.savedPdfEmailTestEnabled == true }

    func emailSavedSample(_ report: ArchivedReport, url: URL) async {
        guard let config, savedSampleEmailConfigured, !busy, report.metadata.isSample,
              report.byteCount <= 12 * 1024 * 1024,
              report.metadata.job.range(of: #"^91[0-9]{3}-[0-9]{2}$"#, options: .regularExpression) != nil else { return }
        let m = report.metadata
        let key = "internal-sample-email:v1|" + config.origin.absoluteString + "|" + report.id
        let receipt = UserDefaults.standard.string(forKey: key) ?? UUID().uuidString.lowercased()
        UserDefaults.standard.set(receipt, forKey: key)
        reference = receipt
        busy = true
        note = "Verifying work sign-in for the internal PDF test…"
        defer { busy = false; browser = nil }
        do {
            let bearer = try await authorize(config)
            var request = URLRequest(url: config.origin.appendingPathComponent("v1")
                .appendingPathComponent("delivery").appendingPathComponent("saved-pdf-test"), timeoutInterval: 120)
            request.httpMethod = "POST"
            request.setValue("application/pdf", forHTTPHeaderField: "Content-Type")
            request.setValue("Bearer " + bearer, forHTTPHeaderField: "Authorization")
            request.setValue("SEND INTERNAL SAMPLE PDF", forHTTPHeaderField: "X-CylinderIQ-Confirmation")
            request.setValue(m.job, forHTTPHeaderField: "X-CylinderIQ-E2")
            request.setValue(m.kind.rawValue, forHTTPHeaderField: "X-CylinderIQ-Kind")
            request.setValue(String(m.revision), forHTTPHeaderField: "X-CylinderIQ-Revision")
            request.setValue(receipt, forHTTPHeaderField: "X-CylinderIQ-Receipt")
            let (body, result) = try await http.upload(for: request, fromFile: url)
            guard let httpResponse = result as? HTTPURLResponse else { throw Failure() }
            if httpResponse.statusCode == 503 {
                note = "Email is not connected on the server. Your PDF is still saved."
                return
            }
            guard httpResponse.statusCode == 200 else { throw Failure() }
            struct EmailTestReceipt: Decodable {
                struct Leg: Decodable { let status: String }
                let receiptId: String
                let email: Leg
            }
            let checked = try JSONDecoder().decode(EmailTestReceipt.self, from: body)
            guard checked.receiptId == receipt else { throw Failure() }
            if ["accepted-by-gmail", "accepted-by-outlook"].contains(checked.email.status) {
                email = "Accepted"
                let provider = checked.email.status == "accepted-by-gmail" ? "Gmail" : "Outlook"
                note = provider + " accepted this exact PDF. Check the approved inboxes to confirm delivery."
            } else {
                note = "Email not verified. Check the sender mailbox before retrying; the same test PDF will not be sent twice automatically."
            }
        } catch {
            note = "Email not verified. Your PDF is still saved. Check the sender mailbox before retrying."
        }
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
                if pilot.canUseAdvisory {
                    Text("Only the selected finding and checklist codes are sent. No job IDs, photos, measurements, or typed notes leave the device.")
                        .font(.footnote)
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


@MainActor
struct SavedSampleEmailView: View {
    let report: ArchivedReport
    let url: URL
    /// The server-based test route stays hidden unless a build is configured for it.
    static let isConfigured = DeliveryConfig.bundled?.savedPdfEmailTestEnabled == true
    @StateObject private var delivery = DeliveryPilot()
    @State private var confirm = false
    @State private var previewed = false

    private let recipients = ["dtaylor@clmw.ca", "rbortanog@clmw.ca", "klee@clmw.ca", "mwalsh@clmw.ca"]
    var body: some View {
        List {
            Section("Saved attachment") {
                Label(report.metadata.kind.title, systemImage: "doc.richtext")
                Text("\(report.jobLabel) · Revision \(report.metadata.revision) · \(report.pageCount) pages")
                    .font(.subheadline).foregroundStyle(.secondary)
                Text("Uses the exact archived PDF. No Monday filing or customer email.")
                    .font(.footnote).foregroundStyle(.secondary)
            }
            Section("Gmail test sender") {
                Text("clmwglobal@gmail.com")
            }
            Section("Fixed internal test recipients") {
                ForEach(recipients, id: \.self) { Text($0) }
            }
            Section("Email test") {
                if !delivery.savedSampleEmailConfigured {
                    Label("Live email is not connected", systemImage: "envelope.badge.shield.half.filled")
                    Button("Preview without sending") { previewed = true }
                    if previewed {
                        Text("Preview only. This PDF and the four listed recipients are ready for the internal test. No email was sent.")
                    }
                } else if report.byteCount > 12 * 1024 * 1024 {
                    Text("This PDF is over 12 MiB. It remains available in Reports and can still be saved to Files.")
                } else if delivery.email != "Accepted" {
                    Button("Send internal test PDF") { confirm = true }.disabled(delivery.busy)
                }
                if !delivery.note.isEmpty { Text(delivery.note).font(.footnote) }
            }
        }
        .navigationTitle("Email test PDF")
        .navigationBarBackButtonHidden(delivery.busy)
        .interactiveDismissDisabled(delivery.busy)
        .confirmationDialog("Send this fictional PDF to the four approved CLMW addresses?", isPresented: $confirm) {
            Button("Confirm internal test") { Task { await delivery.emailSavedSample(report, url: url) } }
        }
    }
}
