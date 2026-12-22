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
        let json = #"{"state":"on","token":"t","person":{"id":"1","name":"Sam","role":"technician","roleName":"Technician"},"settings":{"recipients":null,"limits":{"tubeOval":"0.2"},"watch":[{"id":"n","cyl":"","brand":"","i":4,"text":"Check"}],"offlineDays":7},"sender":{"address":"a@b.ca","name":"Reports","password":"not-for-the-page","host":"smtp.gmail.com"},"later":true}"#
        let view = try JSONDecoder().decode(ShopPass.View.self, from: Data(json.utf8)), now = Date()
        var pass = ShopPass(site: own, token: "t", view: view, checked: now.addingTimeInterval(-6 * 86_400))
        check(!pass.needsInternet(now: now), "six days offline is fine")
        pass.checked = now.addingTimeInterval(-8 * 86_400); check(pass.needsInternet(now: now), "eight days offline")
        pass.checked = now.addingTimeInterval(3 * 86_400); check(pass.needsInternet(now: now), "clock turned back")
        let again = try JSONDecoder().decode(ShopPass.self, from: JSONEncoder().encode(pass))
        check(again == pass && !again.off, "saved and read back")
        check(again.view.monday == nil, "no Monday answer from an older site")
        let on = try JSONDecoder().decode(ShopPass.View.self, from: Data(json.replacingOccurrences(of: #""state":"on","#, with: #""state":"on","monday":true,"#).utf8))
        check(on.monday == true, "reads whether Monday is connected")
        check(on.person.duties == nil && on.qc == nil, "an older site does not say who does what")
        let duty = try JSONDecoder().decode(ShopPass.View.self, from: Data(json.replacingOccurrences(of: #""roleName":"Technician""#, with: #""roleName":"Technician","duties":["bore"]"#).replacingOccurrences(of: #""state":"on","#, with: #""state":"on","qc":true,"#).utf8))
        check(duty.person.duties == ["bore"] && duty.qc == true, "reads who does what")
        let paint = try JSONDecoder().decode(ShopPass.View.self, from: Data(json.replacingOccurrences(of: #""offlineDays":7"#, with: #""offlineDays":7,"paint":[{"brand":"Komatsu","colour":"Komatsu yellow"}]"#).utf8))
        check(paint.settings.paint == [.init(brand: "Komatsu", colour: "Komatsu yellow")] && on.settings.paint == nil, "keeps the paint colours")
        let news = try JSONDecoder().decode(ShopNews.self, from: Data(#"{"todo":[{"id":"a","kind":"bore","job":"58123-01","from":"Sam","state":"open"},{"id":"b","kind":"job","job":"58123-01","from":"Coord","state":"taken"}],"watch":[{"id":"c","kind":"qc","job":"58124-01","state":"done","result":{"ok":false,"by":"Lee"}},{"id":"d","state":"gone"},{"id":"e","kind":"ship","job":"58125-01","state":"done","result":{"by":"Pat"}}],"people":[]}"#.utf8))
        check(news.alerts == [.init(id: "a", title: "Bore inspection needed", text: "Job 58123-01, from Sam"), .init(id: "c:back", title: "QC check sent back", text: "Job 58124-01, by Lee")] && news.waiting == 1, "alerts for new work and answers")
        check(again.view.sender?.password == "not-for-the-page", "sender kept")
        check(!String(decoding: try JSONEncoder().encode(again.pageView), as: UTF8.self).contains("not-for-the-page"), "the page never gets the sender")
        for older in [json.replacingOccurrences(of: #""sender":{"address":"a@b.ca","name":"Reports","password":"not-for-the-page","host":"smtp.gmail.com"},"#, with: ""),
                      json.replacingOccurrences(of: #"{"address":"a@b.ca","name":"Reports","password":"not-for-the-page","host":"smtp.gmail.com"}"#, with: "null")] {
            let plain = try JSONDecoder().decode(ShopPass.View.self, from: Data(older.utf8))
            check(plain.sender == nil && plain.person.name == "Sam", "no sender set")
        }
        let sent = Data(#"{"state":"on","machines":{"version":"v2","list":[{"customer":"North Pit","unit":"EX-07","serial":"00123"}]}}"#.utf8)
        let list = ShopList.machines.inReply(sent)
        check(list != nil && ShopList.version(list) == "v2", "keeps the machine list and its version")
        check(String(decoding: list ?? Data(), as: UTF8.self).contains("00123"), "serials keep their zeros")
        check(ShopList.machines.inReply(Data(json.utf8)) == nil && ShopList.version(nil).isEmpty, "no list sent")
        let both = Data(#"{"history":{"version":"h1","list":[]},"machines":{"version":"m1","list":[]}}"#.utf8)
        check(ShopList.version(ShopList.history.inReply(both)) == "h1" && ShopList.version(ShopList.machines.inReply(both)) == "m1", "keeps the two lists apart")
        check(ShopList.machines.inReply(Data(#"{"machines":{"version":3,"list":{}}}"#.utf8)) == nil, "refuses a broken list")
        print("PASS: shop codes, offline limit and saved sign-in.")
    }
}
