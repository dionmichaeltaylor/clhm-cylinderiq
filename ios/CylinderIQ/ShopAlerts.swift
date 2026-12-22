import BackgroundTasks
import UIKit
import UserNotifications

/// Tells the person when work is waiting for them or an answer has come back. The device asks the admin site: about once a
/// minute while the app is open, and when iOS allows it while the app is closed.
@MainActor
final class ShopAlerts: NSObject, ObservableObject, UNUserNotificationCenterDelegate {
    static let shared = ShopAlerts()
    nonisolated static let task = "ca.clmw.cylinderiq.work"
    private static let told = "shop-alerts-told", asked = "shop-alerts-asked"

    /// Goes up when an alert is tapped, so the app opens the shop.
    @Published private(set) var tapped = 0
    private var checking = false

    func start() { UNUserNotificationCenter.current().delegate = self }

    /// Asked once this device is connected to the shop. iOS only shows the question the first time.
    func askPermission() async {
        guard ShopAccess.shared.gate == .ready else { return }
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])
    }

    func check() async {
        guard ShopAccess.shared.gate == .ready, !checking else { return }
        checking = true
        defer { checking = false }
        _ = await ShopAccess.shared.backup("work/list", UserDefaults.standard.data(forKey: Self.asked) ?? Data("{}".utf8))
    }

    /// The page keeps track of what it is waiting for, so its last question is asked again while the app is closed.
    func heard(_ reply: Data, asked body: Data) {
        guard let news = try? JSONDecoder().decode(ShopNews.self, from: reply) else { return }
        UserDefaults.standard.set(body, forKey: Self.asked)
        let alerts = news.alerts, before = UserDefaults.standard.stringArray(forKey: Self.told) ?? []
        let center = UNUserNotificationCenter.current()
        for alert in alerts where !before.contains(alert.id) {
            let content = UNMutableNotificationContent()
            content.title = alert.title
            content.body = alert.text
            content.sound = .default
            center.add(UNNotificationRequest(identifier: alert.id, content: content, trigger: nil))
        }
        let now = alerts.map(\.id)
        center.removeDeliveredNotifications(withIdentifiers: before.filter { !now.contains($0) })
        center.setBadgeCount(news.waiting)
        UserDefaults.standard.set(now, forKey: Self.told)
    }

    /// iOS decides when this runs. It is never sooner than this and can be much later.
    nonisolated static func planCheck() {
        let request = BGAppRefreshTaskRequest(identifier: task)
        request.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
        try? BGTaskScheduler.shared.submit(request)
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void) {
        done([.banner, .list, .sound])
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler done: @escaping () -> Void) {
        Task { @MainActor in self.tapped += 1 }
        done()
    }
}
