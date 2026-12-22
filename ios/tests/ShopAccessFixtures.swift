import Foundation

@main struct ShopAccessFixtures {
    static func main() throws {
        func check(_ ok: Bool, _ what: String) { if !ok { print("FAIL: " + what); exit(1) } }
        let code = "ABCDE-FGHJK-MNPQR-STUVW", good = ShopInvite("  https://Shop.Example.test/join#" + code + "\n")
        check(good?.site.absoluteString == "https://shop.example.test" && good?.code == code, "reads a good link")
        for bad in ["http://shop.example.test/join#" + code, "https://shop.example.test/#" + code, "https://shop.example.test/join",
                    "https://a:b@shop.example.test/join#" + code, "https://shop.example.test/join?x=1#" + code,
                    "https://shop.example.test/join#short", "javascript:alert(1)", "91001-01", ""] {
            check(ShopInvite(bad) == nil, "refuses " + bad)
        }
        let own = URL(string: "https://shop.example.test")!
        check(ShopInvite("https://shop.example.test/join#" + code, only: own) != nil, "own site")
        check(ShopInvite("https://evil.test/join#" + code, only: own) == nil, "another site")

        // Exactly what the admin server sends (see admin/test.mjs), including fields this app does not know yet.
        let json = #"{"state":"on","token":"t","person":{"id":"1","name":"Sam","role":"technician","roleName":"Technician"},"can":{"qc":false},"approvers":[{"id":"2","name":"Kris"}],"settings":{"recipients":null,"limits":{"tubeOval":"0.2"},"watch":[{"id":"n","cyl":"","brand":"","i":4,"text":"Check"}],"offlineDays":7},"later":true}"#
        let view = try JSONDecoder().decode(ShopPass.View.self, from: Data(json.utf8)), now = Date()
        var pass = ShopPass(site: own, token: "t", view: view, checked: now.addingTimeInterval(-6 * 86_400))
        check(!pass.needsInternet(now: now), "six days offline is fine")
        pass.checked = now.addingTimeInterval(-8 * 86_400); check(pass.needsInternet(now: now), "eight days offline")
        pass.checked = now.addingTimeInterval(3 * 86_400); check(pass.needsInternet(now: now), "clock turned back")
        let again = try JSONDecoder().decode(ShopPass.self, from: JSONEncoder().encode(pass))
        check(again == pass && !again.off, "saved and read back")
        print("PASS: shop codes, offline limit and saved sign-in.")
    }
}
