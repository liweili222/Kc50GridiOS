import UIKit
import WebKit
import UserNotifications
import CoreFoundation

final class WebCoordinator: NSObject, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate, UNUserNotificationCenterDelegate {
    weak var webView: WKWebView?

    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        config.timeoutIntervalForRequest = 10
        config.timeoutIntervalForResource = 15
        return URLSession(configuration: config)
    }()

    func prepareNotifications() {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        center.requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }
        if message.name == "kcFetch" {
            handleFetch(body)
        } else if message.name == "kcBridge" {
            handleBridge(body)
        }
    }

    private func handleFetch(_ body: [String: Any]) {
        let id = body["id"] as? Int ?? 0
        guard let urlString = body["url"] as? String,
              (urlString.hasPrefix("https://") || urlString.hasPrefix("http://")),
              let url = URL(string: urlString) else {
            resolveFetch(id: id, ok: false, status: 0, data: Data())
            return
        }
        var request = URLRequest(url: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = 10
        request.setValue("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148", forHTTPHeaderField: "User-Agent")
        session.dataTask(with: request) { [weak self] data, response, error in
            let http = response as? HTTPURLResponse
            let status = http?.statusCode ?? 0
            let ok = error == nil && status >= 200 && status < 300
            self?.resolveFetch(id: id, ok: ok, status: status, data: data ?? Data())
        }.resume()
    }

    private func resolveFetch(id: Int, ok: Bool, status: Int, data: Data) {
        let okJs = ok ? "true" : "false"
        let b64 = normalizeToUtf8(data).base64EncodedString()
        let js = "window.__kcFetchResolve && window.__kcFetchResolve(\(id), \(okJs), \(status), '\(b64)');"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func normalizeToUtf8(_ data: Data) -> Data {
        if data.isEmpty { return data }
        if String(data: data, encoding: .utf8) != nil { return data }
        let gbRaw = CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue))
        if let text = String(data: data, encoding: String.Encoding(rawValue: gbRaw)) {
            return text.data(using: .utf8) ?? data
        }
        return data
    }

    private func handleBridge(_ body: [String: Any]) {
        let action = body["action"] as? String ?? ""
        DispatchQueue.main.async { [weak self] in
            switch action {
            case "notify":
                let title = body["title"] as? String ?? "科创50"
                let message = body["message"] as? String ?? ""
                self?.postNotification(title: title, message: message)
            case "copy":
                UIPasteboard.general.string = body["text"] as? String ?? ""
            case "keepScreen":
                UIApplication.shared.isIdleTimerDisabled = (body["on"] as? Bool) ?? false
            default:
                break
            }
        }
    }

    private func postNotification(title: String, message: String) {
        let center = UNUserNotificationCenter.current()
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = message
        content.sound = .default
        let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
        center.add(request, withCompletionHandler: nil)
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        if #available(iOS 14.0, *) {
            completionHandler([.banner, .list, .sound])
        } else {
            completionHandler([.alert, .sound])
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
        DispatchQueue.main.async {
            webView.window?.rootViewController?.present(alert, animated: true, completion: nil)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
        DispatchQueue.main.async {
            webView.window?.rootViewController?.present(alert, animated: true, completion: nil)
        }
    }
}
