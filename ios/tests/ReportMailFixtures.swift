import Foundation
import Network

@main
struct ReportMailFixtures {
    static func check(_ ok: Bool, _ what: String) {
        if !ok { print("FAIL: " + what); exit(1) }
    }

    static func outcome(_ people: [String], password: String = "right", port: UInt16 = 2525) async -> MailFailure? {
        let account = MailAccount(address: "sender@example.com", password: password, host: "127.0.0.1", port: port)
        let mail = OutgoingMail(recipients: people, subject: "Inspection", body: "Attached.",
                                html: "<p>Attached.</p>",
                                attachments: [MailAttachment(name: "Job 91001-01 - Disassembly inspection", type: .pdf, data: Data(repeating: 0x41, count: 3_000_000)),
                                              MailAttachment(name: "DV-01 Rod inspection", type: .video, data: Data(repeating: 0x42, count: 1000))])
        do { try await DirectMailer.send(mail, from: account, parameters: .tcp); return nil }
        catch { return error as? MailFailure ?? .notSent("unexpected \(error)") }
    }

    static func isNotSent(_ failure: MailFailure?, _ text: String) -> Bool {
        if case .notSent(let reason)? = failure { return reason.contains(text) }
        return false
    }

    static func main() async {
        let parsed = MailText.addresses(in: "a@example.com; B@gmail.com,\nb@GMAIL.com nope a@b")
        check(parsed.valid == ["a@example.com", "B@gmail.com"] && parsed.invalid == ["nope", "a@b"], "address list")
        check(!MailText.isAddress("a@example.com\r\nRCPT TO:<x@example.com>"), "address injection")
        check(!MailText.isAddress("a@example.com\n"), "trailing newline")
        check(!MailText.header("Job\r\nBcc: x@example.com").contains("\n"), "subject injection")
        check(MailText.header("Vérin").hasPrefix("=?utf-8?B?"), "accented subject")
        check(MailText.safeFilename("Job \"1\"/é\r\n", type: .pdf) == "Job -1----.pdf", "filename")
        let google = MailAccount(address: "x@gmail.com", password: "abcd efgh", host: "smtp.gmail.com")
        check(google.loginPassword == "abcdefgh", "app password spaces")

        let team = ["a@example.com", "b@example.org"]
        let sent = await outcome(team)
        check(sent == nil, "exact PDF to two recipients: \(String(describing: sent))")
        check(isNotSent(await outcome(team, password: "wrong"), "app password"), "wrong password")
        check(isNotSent(await outcome(["reject@example.com"]), "reject@example.com"), "refused recipient")
        check(isNotSent(await outcome(team, port: 2526), "internet connection"), "server unreachable")
        check(await outcome(["drop@example.com"]) == .uncertain, "lost confirmation must be uncertain")
        print("PASS: direct email sends the exact PDF, explains failures, and never reports an unconfirmed send as sent or failed.")
    }
}
