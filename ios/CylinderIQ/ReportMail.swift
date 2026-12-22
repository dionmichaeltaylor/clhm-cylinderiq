import Foundation
import Network

/// Sends one saved report straight from the device, the way a scan-to-email printer does.
/// There is no server: the app signs in to the sender mailbox over SMTP with TLS (port 465).
/// This file has no UIKit dependency so ios/tests can run it against a local fake mail server.
struct MailAccount: Codable, Equatable {
    var address: String
    var password: String
    var host: String
    var port: UInt16 = 465
    /// What people see as the sender. Older saved senders have none.
    var name: String? = nil

    /// Google displays app passwords in groups of four; the spaces are not part of the password.
    var loginPassword: String {
        host.lowercased() == "smtp.gmail.com" ? password.filter { !$0.isWhitespace } : password
    }

    static func suggestedHost(for address: String) -> String {
        switch address.split(separator: "@").last?.lowercased() ?? "" {
        case "yahoo.com", "yahoo.ca": return "smtp.mail.yahoo.com"
        default: return "smtp.gmail.com"
        }
    }
}

struct OutgoingMail {
    let recipients: [String]
    let subject: String
    let body: String
    var html: String? = nil
    var attachments: [MailAttachment] = []
}

struct MailAttachment {
    enum Kind: String { case pdf = "application/pdf", video = "video/mp4" }
    let name: String
    let type: Kind
    let data: Data
}

enum MailFailure: LocalizedError, Equatable {
    /// The mail server never took responsibility for the message. Safe to try again.
    case notSent(String)
    /// The whole message was handed over but the reply was lost. It may have been delivered.
    case uncertain

    static let unreachable = MailFailure.notSent("Could not reach the mail server. Check the internet connection and try again.")
    static let refused = MailFailure.notSent("The sender address or app password was not accepted. Check the sender setup.")

    var errorDescription: String? {
        switch self {
        case .notSent(let reason): return "Not sent. " + reason
        case .uncertain:
            return "The connection dropped before the email was confirmed. Check the sender's Sent folder before sending again."
        }
    }
}

enum MailText {
    static func isAddress(_ value: String) -> Bool {
        value.utf8.count <= 254 && value.range(
            of: #"^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$"#,
            options: .regularExpression) == value.startIndex..<value.endIndex
    }

    /// Accepts commas, semicolons, spaces or new lines between addresses.
    static func addresses(in text: String) -> (valid: [String], invalid: [String]) {
        var valid: [String] = [], invalid: [String] = [], seen = Set<String>()
        let separators = CharacterSet(charactersIn: ",;").union(.whitespacesAndNewlines)
        for part in text.components(separatedBy: separators) where !part.isEmpty {
            guard isAddress(part) else { invalid.append(part); continue }
            if seen.insert(part.lowercased()).inserted { valid.append(part) }
        }
        return (valid, invalid)
    }

    static func message(from account: MailAccount, mail: OutgoingMail, date: Date = Date(), id: UUID = UUID()) -> Data {
        let boundary = "carol-lake-" + id.uuidString
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "UTC")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss Z"
        let domain = account.address.split(separator: "@").last.map(String.init) ?? "localhost"
        func part(_ type: String, _ data: Data, disposition: String? = nil) -> [String] {
            ["Content-Type: " + type, "Content-Transfer-Encoding: base64"]
                + (disposition.map { ["Content-Disposition: " + $0] } ?? []) + ["", wrapped(data)]
        }
        var lines = [
            "From: \(fromName(account.name)) <\(account.address)>",
            "To: " + mail.recipients.joined(separator: ",\r\n "),
            "Subject: " + header(mail.subject),
            "Date: " + formatter.string(from: date),
            "Message-ID: <\(id.uuidString)@\(domain)>",
            "MIME-Version: 1.0",
            "Content-Type: multipart/mixed; boundary=\"\(boundary)\"",
            "",
            "--" + boundary
        ]
        if let html = mail.html {
            // Mail apps show the designed version; plain text stays available for the rest.
            let inner = boundary + "-text"
            lines += ["Content-Type: multipart/alternative; boundary=\"\(inner)\"", "", "--" + inner]
                + part("text/plain; charset=utf-8", Data(mail.body.utf8)) + ["--" + inner]
                + part("text/html; charset=utf-8", Data(html.utf8)) + ["--" + inner + "--"]
        } else {
            lines += part("text/plain; charset=utf-8", Data(mail.body.utf8))
        }
        for file in mail.attachments {
            let name = safeFilename(file.name, type: file.type)
            lines += ["--" + boundary] + part("\(file.type.rawValue); name=\"\(name)\"", file.data,
                                              disposition: "attachment; filename=\"\(name)\"")
        }
        lines += ["--" + boundary + "--", ""]
        return Data(lines.joined(separator: "\r\n").utf8)
    }

    static func fromName(_ value: String?) -> String {
        let clean = (value ?? "").filter { !"\"\\<>".contains($0) }.trimmingCharacters(in: .whitespacesAndNewlines)
        let name = header(clean.isEmpty ? "Carol Lake Inspects" : String(clean.prefix(60)))
        return name.hasPrefix("=?") ? name : "\"" + name + "\""
    }

    static func htmlSafe(_ value: String) -> String {
        [("&", "&amp;"), ("<", "&lt;"), (">", "&gt;"), ("\"", "&quot;")].reduce(value) { $0.replacingOccurrences(of: $1.0, with: $1.1) }
    }

    private static func wrapped(_ data: Data) -> String {
        data.base64EncodedString(options: [.lineLength76Characters, .endLineWithCarriageReturn, .endLineWithLineFeed])
    }

    /// Line breaks are removed so report fields can never add an email header.
    static func header(_ value: String) -> String {
        let clean = String(String.UnicodeScalarView(value.unicodeScalars.map {
            CharacterSet.controlCharacters.contains($0) || CharacterSet.newlines.contains($0) ? " " : $0
        })).prefix(200)
        if clean.allSatisfy(\.isASCII) { return String(clean) }
        var words: [String] = [], chunk = ""
        for character in clean {
            if chunk.utf8.count + String(character).utf8.count > 42, !chunk.isEmpty { words.append(chunk); chunk = "" }
            chunk.append(character)
        }
        if !chunk.isEmpty { words.append(chunk) }
        return words.map { "=?utf-8?B?" + Data($0.utf8).base64EncodedString() + "?=" }.joined(separator: "\r\n ")
    }

    static func safeFilename(_ value: String, type: MailAttachment.Kind) -> String {
        let clean = String(value.prefix(120).map { character -> Character in
            character.isASCII && (character.isLetter || character.isNumber || " ._-".contains(character)) ? character : "-"
        })
        let ending = type == .pdf ? ".pdf" : ".mp4"
        return clean.lowercased().hasSuffix(ending) ? clean : clean + ending
    }
}

enum DirectMailer {
    /// One attempt only. A caller must never automatically repeat an `.uncertain` result.
    /// `parameters` is overridden only by the local test server; the app always uses TLS.
    static func send(_ mail: OutgoingMail, from account: MailAccount, parameters: NWParameters = .tls) async throws {
        guard MailText.isAddress(account.address), !account.loginPassword.isEmpty, !account.host.isEmpty else {
            throw MailFailure.notSent("Set up the sender first.")
        }
        guard !mail.recipients.isEmpty, mail.recipients.allSatisfy(MailText.isAddress) else {
            throw MailFailure.notSent("Check the recipient addresses.")
        }
        guard let port = NWEndpoint.Port(rawValue: account.port) else {
            throw MailFailure.notSent("The mail server port is not valid.")
        }
        let wire = MailConnection(host: account.host, port: port, parameters: parameters)
        defer { wire.close() }
        do {
            try await wire.open()
            try await expect(220, from: wire, "The mail server is not available right now.")
            try await command("EHLO [127.0.0.1]", 250, wire, "The mail server refused the connection.")
            let login = Data("\0\(account.address)\0\(account.loginPassword)".utf8).base64EncodedString()
            try await wire.write(Data(("AUTH PLAIN " + login + "\r\n").utf8))
            guard try await reply(from: wire, seconds: 30) == 235 else { throw MailFailure.refused }
            try await command("MAIL FROM:<\(account.address)>", 250, wire, "The mail server refused this sender.")
            for recipient in mail.recipients {
                try await command("RCPT TO:<\(recipient)>", 250, wire, "The mail server refused \(recipient).")
            }
            try await command("DATA", 354, wire, "The mail server would not accept the message.")
            // Every line is a header, a boundary or base64, so none can start with a dot.
            try await wire.write(MailText.message(from: account, mail: mail))
        } catch let failure as MailFailure {
            throw failure
        } catch {
            throw MailFailure.unreachable
        }
        // The final dot commits the message. From here a lost connection is not proof of failure.
        let code: Int
        do {
            try await wire.write(Data(".\r\n".utf8))
            code = try await reply(from: wire, seconds: 120)
        } catch { throw MailFailure.uncertain }
        guard code == 250 else {
            throw MailFailure.notSent("The mail server rejected the message. The PDF may be too large or blocked.")
        }
        try? await wire.write(Data("QUIT\r\n".utf8))
    }

    private static func command(_ text: String, _ code: Int, _ wire: MailConnection, _ problem: String) async throws {
        try await wire.write(Data((text + "\r\n").utf8))
        try await expect(code, from: wire, problem)
    }

    private static func expect(_ code: Int, from wire: MailConnection, _ problem: String) async throws {
        guard try await reply(from: wire, seconds: 30) == code else { throw MailFailure.notSent(problem) }
    }

    private static func reply(from wire: MailConnection, seconds: Double) async throws -> Int {
        for _ in 0..<100 {
            let line = try await wire.readLine(seconds: seconds)
            guard line.utf8.count >= 3, let code = Int(line.prefix(3)) else { throw MailConnection.Problem.protocolError }
            if line.dropFirst(3).first != "-" { return code }
        }
        throw MailConnection.Problem.protocolError
    }
}

/// Minimal line-based connection. A timeout cancels the connection, which ends any pending call with an error.
private final class MailConnection: @unchecked Sendable {
    enum Problem: Error { case closed, protocolError }

    private let connection: NWConnection
    private let queue = DispatchQueue(label: "carol-lake-inspects.mail")
    private var buffer = Data()

    init(host: String, port: NWEndpoint.Port, parameters: NWParameters) {
        connection = NWConnection(host: NWEndpoint.Host(host), port: port, using: parameters)
    }

    func close() { connection.cancel() }

    private func timeout(_ seconds: Double) -> DispatchWorkItem {
        let item = DispatchWorkItem { [connection] in connection.cancel() }
        queue.asyncAfter(deadline: .now() + seconds, execute: item)
        return item
    }

    func open() async throws {
        let timer = timeout(20)
        defer { timer.cancel() }
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            var pending: CheckedContinuation<Void, Error>? = continuation
            connection.stateUpdateHandler = { state in
                switch state {
                case .ready: pending?.resume(); pending = nil
                case .waiting(let error), .failed(let error): pending?.resume(throwing: error); pending = nil
                case .cancelled: pending?.resume(throwing: Problem.closed); pending = nil
                default: break
                }
            }
            connection.start(queue: queue)
        }
    }

    func write(_ data: Data) async throws {
        var offset = 0
        while offset < data.count {
            let end = min(offset + 262_144, data.count)
            let chunk = data.subdata(in: offset..<end)
            let timer = timeout(60)
            defer { timer.cancel() }
            try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                connection.send(content: chunk, completion: .contentProcessed { error in
                    if let error { continuation.resume(throwing: error) } else { continuation.resume() }
                })
            }
            offset = end
        }
    }

    func readLine(seconds: Double) async throws -> String {
        let timer = timeout(seconds)
        defer { timer.cancel() }
        while true {
            if let end = buffer.firstIndex(of: 0x0A) {
                let line = String(decoding: buffer[buffer.startIndex..<end], as: UTF8.self)
                buffer = Data(buffer[buffer.index(after: end)...])
                return line.trimmingCharacters(in: .newlines)
            }
            guard buffer.count < 65_536 else { throw Problem.protocolError }
            let more: Data = try await withCheckedThrowingContinuation { continuation in
                connection.receive(minimumIncompleteLength: 1, maximumLength: 8192) { data, _, _, error in
                    if let data, !data.isEmpty { continuation.resume(returning: data) }
                    else { continuation.resume(throwing: error ?? Problem.closed) }
                }
            }
            buffer.append(more)
        }
    }
}
