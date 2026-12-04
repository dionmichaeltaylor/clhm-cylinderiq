import Foundation

/// Snapshot of facts already saved in the on-device report library. Voice lookup
/// has no access to live job data, the report PDFs, or any write operations.
struct JobVoiceRecord: Identifiable {
    let id: String
    let jobNumber: String
    let arrivalDate: String?
    let cylinderType: String?
    let unit: String?
    let serial: String?
    let customer: String?
    let savedAt: Date?

    init(id: String, jobNumber: String, arrivalDate: String? = nil, cylinderType: String? = nil,
         unit: String? = nil, serial: String? = nil, customer: String? = nil, savedAt: Date? = nil) {
        self.id = id
        self.jobNumber = jobNumber
        self.arrivalDate = arrivalDate
        self.cylinderType = cylinderType
        self.unit = unit
        self.serial = serial
        self.customer = customer
        self.savedAt = savedAt
    }
}

struct MondayJobReadout: Decodable, Identifiable {
    let id: String
    let jobNumber: String
    let title: String
    let arrivalDate: String?
    let cylinderType: String?
    let cylinderSource: String?
    let unit: String?
    let serial: String?
    let customer: String?
    let status: String?
    let source: URL

    var voiceRecord: JobVoiceRecord {
        JobVoiceRecord(id:id, jobNumber:jobNumber, arrivalDate:arrivalDate,
                       cylinderType:cylinderType, unit:unit, serial:serial, customer:customer)
    }
}
enum JobVoiceQuery {
    private enum Fact: CaseIterable {
        case arrival, cylinder, unit, serial, customer

        var label: String {
            switch self {
            case .arrival: return "arrival date"
            case .cylinder: return "cylinder type"
            case .unit: return "equipment unit"
            case .serial: return "serial number"
            case .customer: return "customer"
            }
        }

        func value(in record: JobVoiceRecord) -> String? {
            let value: String?
            switch self {
            case .arrival: value = record.arrivalDate
            case .cylinder: value = record.cylinderType
            case .unit: value = record.unit
            case .serial: value = record.serial
            case .customer: value = record.customer
            }
            guard let value else { return nil }
            let cleaned = value.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
            guard !cleaned.isEmpty, !["unknown", "n/a", "unspecified", "not provided", "-"].contains(cleaned.lowercased()) else {
                return nil
            }
            return String(cleaned.prefix(140))
        }
    }

    private static let digitWords: [String: String] = [
        "zero": "0", "oh": "0", "one": "1", "two": "2", "three": "3", "four": "4",
        "five": "5", "six": "6", "seven": "7", "eight": "8", "nine": "9"
    ]

    private static let e2Expression = #"(?<![\p{L}\d-])[0-9]{5}(?:-[0-9]{2})?(?![\p{L}\d-])"#

    static func answer(_ rawQuestion: String, from records: [JobVoiceRecord], selectedID: String? = nil) -> String {
        let question = String(rawQuestion.prefix(240)).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !question.isEmpty else {
            return "Ask about an arrival date, cylinder type, unit, serial number, or customer."
        }
        let orders = mentionedOrders(question)
        guard orders.count <= 1 else { return "Ask about one job at a time." }

        let selected = records.first(where: { $0.id == selectedID })
        let matches: [JobVoiceRecord]
        let job: String
        if let order = orders.first {
            job = order
            if let selected, sameOrder(selected.jobNumber, with: order) {
                matches = [selected]
            } else {
                matches = records.filter { sameOrder($0.jobNumber, with: order) }
            }
        } else if question.range(of: #"\b(?:job|order|e2)\s*(?:number\s*)?#?\s*(?:\d|zero\b|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|oh\b)"#, options: .regularExpression) != nil {
            return "I couldn’t identify that job number. Enter the five-digit E2 number, with a line suffix if needed."
        } else if let selected {
            job = selected.jobNumber
            matches = [selected]
        } else {
            return records.isEmpty
                ? "There are no saved reports on this device. Submit a report first, then ask about it."
                : "Which job? Say or enter the five-digit E2 number, or select a saved report."
        }

        guard !matches.isEmpty else { return "I couldn’t find a saved report for job \(job) on this device." }
        if matches.count > 1 {
            let identities = Set(matches.map { record in
                [record.unit, record.serial, record.cylinderType].map { ($0 ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased() }.joined(separator: "|")
            })
            // When the lines identify distinct cylinders, don't splice one report's facts
            // with another's. Selection gets the exact archived revision.
            if identities.count > 1 || Set(matches.map(\.jobNumber)).count > 1 {
                return "There are multiple saved cylinder records for job \(job). Choose the exact report in the picker so I don’t mix details."
            }
        }

        let facts = requestedFacts(question)
        let asksForSummary = question.range(of: #"\b(tell me about|summary|summari[sz]e|overview|details|what do (?:you|we) know|show (?:me )?(?:job|order))\b"#, options: .regularExpression) != nil
        if facts.isEmpty && !asksForSummary {
            return "I can read the saved arrival date, cylinder type, unit, serial number, or customer for job \(job). Which detail do you need?"
        }
        let fields = facts.isEmpty ? Fact.allCases.filter { $0 != .serial } : facts
        var statements: [String] = []
        for field in fields {
            let values = matches.compactMap { field.value(in: $0) }
            let unique = Set(values.map { $0.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: Locale(identifier: "en_CA")) })
            if unique.count > 1 {
                statements.append("The saved reports disagree on the \(field.label). Choose the exact report to check that detail.")
            } else if let value = values.first {
                statements.append("\(field.label.capitalized): \(value).")
            } else if !facts.isEmpty {
                statements.append("No \(field.label) is recorded in the saved report.")
            }
        }
        if statements.isEmpty { return "There are no arrival or cylinder details recorded for job \(job)." }
        return "Job \(job). " + statements.joined(separator: " ")
    }

    /// A syntactically valid, explicitly spoken/typed E2 or a deliberately selected saved report.
    /// Returning a number does not establish that it exists in JobBOSS or Monday.
    static func actionJobNumber(_ rawQuestion: String, from records: [JobVoiceRecord], selectedID: String?) -> String? {
        let question = String(rawQuestion.prefix(240)).lowercased()
        let orders = mentionedOrders(question)
        if orders.count > 1 { return nil }
        if let order = orders.first {
            let namesJob = question.range(of: #"\b(job|order|e2)\b"#, options: .regularExpression) != nil
            let namesOtherIdentifier = question.range(of: #"\b(part|unit|equipment|serial|pin)\s*(?:number|no)?\s*#?\s*[0-9]"#, options: .regularExpression) != nil
            return namesOtherIdentifier && !namesJob ? nil : order
        }
        if question.range(of: #"\b(?:job|order|e2)\s*(?:number\s*)?#?\s*(?:\d|zero\b|one\b|two\b|three\b|four\b|five\b|six\b|seven\b|eight\b|nine\b|oh\b)"#, options: .regularExpression) != nil { return nil }
        guard let stored = records.first(where: { $0.id == selectedID })?.jobNumber
            .trimmingCharacters(in: .whitespacesAndNewlines),
            stored.range(of: #"^\d{5}(?:-\d{2})?$"#, options: .regularExpression) != nil else { return nil }
        return stored
    }

    static func hasSavedReport(for job: String, in records: [JobVoiceRecord]) -> Bool {
        records.contains { sameOrder($0.jobNumber, with: job) }
    }

    private static func sameOrder(_ stored: String, with requested: String) -> Bool {
        let actual = stored.trimmingCharacters(in: .whitespacesAndNewlines)
        return actual == requested || (!requested.contains("-") && actual.hasPrefix(requested + "-"))
    }

    private static func mentionedOrders(_ question: String) -> Set<String> {
        // Accept iOS dictation both as digits and as digit-by-digit English.
        let normalized = question
            .replacingOccurrences(of: #"(?<=\d),(?=\d{3}\b)"#, with: "", options: .regularExpression)
            .replacingOccurrences(of: #"(?<=\d)\s*[–—-]\s*(?=\d)"#, with: "-", options: .regularExpression)
        guard let regex = try? NSRegularExpression(pattern: e2Expression) else { return [] }
        var matches = Set(regex.matches(in: normalized, range: NSRange(normalized.startIndex..., in: normalized)).compactMap {
            Range($0.range, in: normalized).map { String(normalized[$0]) }
        })

        let tokens = normalized.split(whereSeparator: { !$0.isLetter && !$0.isNumber && $0 != "-" }).map(String.init)
        var run = ""
        var i = 0
        while i < tokens.count {
            if let digit = digitWords[tokens[i]] {
                run.append(digit)
            } else if (tokens[i] == "dash" || tokens[i] == "hyphen" || tokens[i] == "-"),
                      i + 2 < tokens.count,
                      let a = digitWords[tokens[i + 1]], let b = digitWords[tokens[i + 2]],
                      run.count == 5, (i + 3 == tokens.count || digitWords[tokens[i + 3]] == nil) {
                matches.insert(run + "-" + a + b)
                run = ""
                i += 2
            } else {
                if run.count == 5 { matches.insert(run) }
                run = ""
            }
            i += 1
        }
        if run.count == 5 { matches.insert(run) }
        return matches
    }

    private static func requestedFacts(_ question: String) -> [Fact] {
        let patterns: [(Fact, String)] = [
            (.arrival, #"\b(arriv\w*|received|reception|intake|drop(?:ped)?\s*off|come\s*in|came\s*in|receiv\w*\s+date)\b"#),
            (.cylinder, #"\b(cylinders?|type|kind of cylinder)\b"#),
            (.unit, #"\b(unit|equipment(?:\s+number)?)\b"#),
            (.serial, #"\b(serial|s/n|pin number)\b"#),
            (.customer, #"\b(customer|client|owner|who (?:sent|owns))\b"#)
        ]
        var result = patterns.compactMap { entry in
            question.range(of: entry.1, options: .regularExpression) == nil ? nil : entry.0
        }
        if result.count > 1, question.range(of: #"\b(?:this|that|the) cylinder\b"#, options: .regularExpression) != nil,
           question.range(of: #"\b(?:type|kind|model)\b"#, options: .regularExpression) == nil {
            result.removeAll { $0 == .cylinder }
        }
        return result
    }
}

#if os(iOS)
import SwiftUI
import AVFoundation
import Speech

@MainActor
private final class JobVoiceLookupController: ObservableObject {
    @Published var question = ""
    @Published private(set) var answer = ""
    @Published private(set) var feedback = ""
    @Published private(set) var recording = false
    @Published private(set) var checkingPermission = false

    private let speech = AVSpeechSynthesizer()
    private let audio = AVAudioEngine()
    private let audioSession = AVAudioSession.sharedInstance()
    private var recognizer: SFSpeechRecognizer?
    private var recognition: SFSpeechRecognitionTask?
    private var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
    private var deadline: Task<Void, Never>?
    private var sessionID: UUID?
    private var tapInstalled = false
    private var captureSessionActive = false
    private var previousAudioSettings: (AVAudioSession.Category, AVAudioSession.Mode, AVAudioSession.CategoryOptions)?

    func ask(records: [JobVoiceRecord], selectedID: String?, readAloud: Bool) {
        stopCapture()
        answer = JobVoiceQuery.answer(question, from: records, selectedID: selectedID)
        if readAloud { speakAnswer() }
    }

    func presentMondayAnswer(_ text: String, readAloud: Bool) {
        stopCapture()
        answer = text
        if readAloud { speakAnswer() }
    }
    func speakAnswer() {
        guard !answer.isEmpty else { return }
        stopCapture()
        speech.stopSpeaking(at: .immediate)
        let phrase = AVSpeechUtterance(string: answer)
        phrase.voice = AVSpeechSynthesisVoice(language: "en-CA") ?? AVSpeechSynthesisVoice(language: "en-US")
        phrase.rate = AVSpeechUtteranceDefaultSpeechRate
        speech.speak(phrase)
    }

    func stopSpeaking() {
        speech.stopSpeaking(at: .immediate)
    }

    func stop() {
        stopCapture()
        stopSpeaking()
    }

    func toggleCapture() {
        if recording || checkingPermission {
            stopCapture()
            return
        }
        guard let micPurpose = Bundle.main.object(forInfoDictionaryKey: "NSMicrophoneUsageDescription") as? String,
              !micPurpose.isEmpty,
              let speechPurpose = Bundle.main.object(forInfoDictionaryKey: "NSSpeechRecognitionUsageDescription") as? String,
              !speechPurpose.isEmpty else {
            feedback = "Voice permissions aren’t configured in this build. Type the question instead."
            return
        }
        let languages = ["en-CA", "en-US"].compactMap { SFSpeechRecognizer(locale: Locale(identifier: $0)) }
        guard let local = languages.first(where: { $0.supportsOnDeviceRecognition && $0.isAvailable })
             ?? languages.first(where: { $0.supportsOnDeviceRecognition }) else {
            feedback = "On-device speech recognition is unavailable here. Type the question instead."
            return
        }

        stopSpeaking()
        let id = UUID()
        sessionID = id
        checkingPermission = true
        feedback = "Checking microphone and speech permissions…"

        Task {
            let speechPermission: SFSpeechRecognizerAuthorizationStatus = await withCheckedContinuation { done in
                SFSpeechRecognizer.requestAuthorization { status in done.resume(returning: status) }
            }
            guard sessionID == id else { return }
            guard speechPermission == .authorized else {
                stopCapture()
                feedback = "Speech permission wasn’t granted. You can type, or allow Speech Recognition in Settings."
                return
            }
            let micAllowed: Bool = await withCheckedContinuation { done in
                AVAudioApplication.requestRecordPermission(completionHandler: { granted in done.resume(returning: granted) })
            }
            guard sessionID == id else { return }
            guard micAllowed else {
                stopCapture()
                feedback = "Microphone permission wasn’t granted. You can type, or allow Microphone in Settings."
                return
            }

            beginCapture(using: local, id: id)
        }
    }

    private func beginCapture(using local: SFSpeechRecognizer, id: UUID) {
        guard local.supportsOnDeviceRecognition, local.isAvailable else {
            stopCapture()
            feedback = "On-device speech became unavailable. Type the question instead."
            return
        }
        previousAudioSettings = (audioSession.category, audioSession.mode, audioSession.categoryOptions)
        do {
            try audioSession.setCategory(.record, mode: .measurement, options: [])
            try audioSession.setActive(true)
            captureSessionActive = true
        } catch {
            stopCapture()
            feedback = "The microphone isn’t available right now. Type the question instead."
            return
        }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
            stopCapture()
            feedback = "No microphone input was found. Type the question instead."
            return
        }

        recognitionRequest = request
        recognizer = local
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
        }
        tapInstalled = true
        recognition = local.recognitionTask(with: request) { [weak self] result, error in
            let transcription = result?.bestTranscription.formattedString
            let final = result?.isFinal == true
            let failed = error != nil
            Task { @MainActor in
                guard let self, self.sessionID == id else { return }
                if let transcription, !transcription.isEmpty { self.question = String(transcription.prefix(240)) }
                if final || failed {
                    self.stopCapture()
                    self.feedback = failed && transcription == nil && self.question.isEmpty
                        ? "Couldn’t hear a question on this device. Try again or type it."
                        : "Review the words, then tap Ask."
                }
            }
        }

        do {
            audio.prepare()
            try audio.start()
            checkingPermission = false
            question = ""
            recording = true
            feedback = "Listening on this device. Tap Stop when you’re done."
            deadline = Task { [weak self] in
                try? await Task.sleep(nanoseconds: 20_000_000_000)
                guard !Task.isCancelled, let self, self.sessionID == id else { return }
                self.stopCapture()
                self.feedback = "Recording stopped. Review the words, then tap Ask."
            }
        } catch {
            stopCapture()
            feedback = "The microphone couldn’t start. Type the question instead."
        }
    }

    private func stopCapture() {
        sessionID = nil
        deadline?.cancel()
        deadline = nil
        if audio.isRunning { audio.stop() }
        if tapInstalled {
            audio.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
        recognitionRequest?.endAudio()
        recognition?.cancel()
        recognitionRequest = nil
        recognition = nil
        recognizer = nil
        if captureSessionActive {
            try? audioSession.setActive(false, options: .notifyOthersOnDeactivation)
            captureSessionActive = false
        }
        if let (category, mode, options) = previousAudioSettings {
            try? audioSession.setCategory(category, mode: mode, options: options)
            previousAudioSettings = nil
        }
        if recording || checkingPermission {
            feedback = question.isEmpty ? "Type a question or try the microphone again." : "Review the words, then tap Ask."
        }
        recording = false
        checkingPermission = false
    }
}

@MainActor
struct JobVoiceLookupView: View {
    let records: [JobVoiceRecord]
    private let onOpenJob: ((String) -> Void)?
    private let onMondayLookup: ((String) async throws -> [MondayJobReadout])?
    private let onStartFromMonday: ((MondayJobReadout) -> Void)?

    init(records: [JobVoiceRecord], onOpenJob: ((String) -> Void)? = nil,
         onMondayLookup: ((String) async throws -> [MondayJobReadout])? = nil,
         onStartFromMonday: ((MondayJobReadout) -> Void)? = nil) {
        self.records = records
        self.onOpenJob = onOpenJob
        self.onMondayLookup = onMondayLookup
        self.onStartFromMonday = onStartFromMonday
    }
    @StateObject private var controller = JobVoiceLookupController()
    @State private var selectedID: String?
    @State private var readAloud = false
    @State private var useMonday = true
    @State private var mondayCards: [MondayJobReadout] = []
    @State private var queryTask: Task<Void,Never>?
    @State private var mondayAnswer = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        NavigationStack {
            Form {
                Section("Saved report") {
                    if records.isEmpty {
                        Text("No reports are saved on this device yet.")
                    } else {
                        Picker("Report (optional)", selection: $selectedID) {
                            Text("Use the job number in my question").tag(nil as String?)
                            ForEach(records) { report in
                                Text(optionLabel(report)).tag(Optional(report.id))
                            }
                        }
                    }
                    Text(onMondayLookup == nil ? "Monday is not connected in this build. Ask can still search reports on this device." : "Choose Monday for current job details or turn it off to search only on this device.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Section("Ask a question") {
                    TextField("When did job 12345 arrive?", text: $controller.question, axis: .vertical)
                        .lineLimit(1...3)
                        .disabled(controller.recording)
                        .textInputAutocapitalization(.sentences)
                    Button {
                        controller.toggleCapture()
                    } label: {
                        Label(controller.recording ? "Stop listening" : controller.checkingPermission ? "Cancel microphone" : "Speak a question",
                              systemImage: controller.recording ? "stop.circle" : "mic")
                    }
                    .tint(controller.recording ? .red : nil)
                    if !controller.feedback.isEmpty {
                        Text(controller.feedback).foregroundStyle(.secondary).font(.footnote)
                            .accessibilityLabel(controller.feedback)
                    }
                    if onMondayLookup != nil { Toggle("Look up the E2 in Monday", isOn: $useMonday) }
                    Toggle("Read answers aloud", isOn: $readAloud)
                    Button(queryTask != nil ? "Checking Monday…" : "Ask") { ask() }
                    .disabled(queryTask != nil || controller.checkingPermission || controller.recording || controller.question.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
                if let onOpenJob, let job = JobVoiceQuery.actionJobNumber(controller.question, from: records, selectedID: selectedID),
                   !controller.recording && !controller.checkingPermission {
                    let known = JobVoiceQuery.hasSavedReport(for: job, in: records)
                    Section("Open a job") {
                        Button(known ? "Open job \(job)" : "Start a draft for \(job)") {
                            controller.stop()
                            dismiss()
                            onOpenJob(job)
                        }
                        if !known {
                            Text("No saved report on this device. The job number is kept as entered; arrival and cylinder details must be verified.")
                                .font(.footnote).foregroundStyle(.secondary)
                        }
                    }
                }
                if !mondayCards.isEmpty {
                    Section("Matching Monday records") {
                        ForEach(mondayCards) { card in
                            VStack(alignment: .leading, spacing: 4) {
                                Text(card.title).font(.headline)
                                Text("E2 " + card.jobNumber)
                                if let arrival = card.arrivalDate { Text("Received: " + arrival) }
                                if let type = card.cylinderType {
                                    Text("Cylinder: " + type + (card.cylinderSource == "Monday item title" ? " (item title)" : ""))
                                }
                                if let unit = card.unit { Text("Unit: " + unit) }
                                if let status = card.status { Text("Status: " + status) }
                                if card.source.scheme == "https", card.source.host?.hasSuffix(".monday.com") == true {
                                    Link("Open Monday item", destination:card.source)
                                }
                                if let onStartFromMonday {
                                    Button("Use this job to start inspection") {
                                        controller.stop()
                                        dismiss()
                                        onStartFromMonday(card)
                                    }
                                    .buttonStyle(.bordered)
                                }
                            }
                            .padding(.vertical, 3)
                        }
                    }
                }
                if !controller.answer.isEmpty {
                    Section(mondayAnswer ? "Answer from Monday" : "Answer from saved reports") {
                        Text(controller.answer).textSelection(.enabled)
                        Button { controller.speakAnswer() } label: { Label("Speak answer", systemImage: "speaker.wave.2") }
                        Button { controller.stopSpeaking() } label: { Label("Stop speaking", systemImage: "speaker.slash") }
                    }
                }
            }
            .navigationTitle("Ask CylinderIQ")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        controller.stop()
                        dismiss()
                    }
                }
            }
        }
        .onDisappear { queryTask?.cancel(); controller.stop() }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { queryTask?.cancel(); controller.stop() }
        }
    }

    private func ask() {
        mondayCards = []
        guard useMonday, let lookup = onMondayLookup,
              let job = JobVoiceQuery.actionJobNumber(controller.question, from: records, selectedID: selectedID) else {
            mondayAnswer = false
            controller.ask(records:records, selectedID:selectedID, readAloud:readAloud)
            return
        }
        mondayAnswer = true
        let original = controller.question
        let aloud = readAloud
        queryTask = Task {
            defer { queryTask = nil }
            do {
                let cards = try await lookup(job)
                guard !Task.isCancelled else { return }
                mondayCards = cards
                if cards.isEmpty {
                    controller.presentMondayAnswer("No matching job was verified on the approved Monday boards.",readAloud:aloud)
                } else if cards.count == 1, let c = cards.first {
                    let short = original.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
                    let q = [job, "job " + job, "e2 " + job, "order " + job].contains(short) ? "Tell me about job " + job : original
                    var answer = JobVoiceQuery.answer(q,from:[c.voiceRecord],selectedID:c.id)
                    if c.cylinderSource == "Monday item title", q.lowercased().contains("cylinder") {
                        answer += " The cylinder description comes from the Monday item title."
                    }
                    answer = answer.replacingOccurrences(of:"saved report",with:"Monday item")
                    controller.presentMondayAnswer(answer,readAloud:aloud)
                } else {
                    let labels = cards.prefix(5).map { $0.jobNumber + ", " + ($0.cylinderType ?? "cylinder type not recorded") }
                    controller.presentMondayAnswer("Monday has " + String(cards.count) + " matching records: " + labels.joined(separator:"; ") + ". Check the individual records for their details.",readAloud:aloud)
                }
            } catch {
                if !Task.isCancelled {
                    controller.presentMondayAnswer("Monday lookup couldn’t be verified. Switch to saved reports to check what’s on this device.",readAloud:aloud)
                }
            }
        }
    }

    private func optionLabel(_ report: JobVoiceRecord) -> String {
        var parts: [String] = [report.jobNumber]
        if let type = report.cylinderType, !type.isEmpty { parts.append(type) }
        if let unit = report.unit, !unit.isEmpty { parts.append(unit) }
        if let serial = report.serial, !serial.isEmpty { parts.append(serial) }
        if let savedAt = report.savedAt { parts.append(savedAt.formatted(date: .abbreviated, time: .shortened)) }
        return parts.joined(separator: " · ")
    }
}
#endif
