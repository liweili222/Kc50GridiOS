import UIKit
import WebKit
import UserNotifications
import CoreFoundation
import AVFoundation

final class WebCoordinator: NSObject, WKScriptMessageHandler, WKUIDelegate, WKNavigationDelegate, UNUserNotificationCenterDelegate {
    weak var webView: WKWebView?

    private let alarmNotificationId = "kc-alarm"
    private let alarmCategoryId = "KC_ALARM"
    private let alarmStopActionId = "KC_ALARM_STOP"
    private var alarmPlayer: AVAudioPlayer?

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
        let stopAction = UNNotificationAction(identifier: alarmStopActionId, title: "停止闹钟", options: [])
        let category = UNNotificationCategory(identifier: alarmCategoryId, actions: [stopAction], intentIdentifiers: [], options: [])
        center.setNotificationCategories([category])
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
            case "startAlarm":
                let title = body["title"] as? String ?? "科创50"
                let message = body["message"] as? String ?? ""
                self?.startAlarm(title: title, message: message)
            case "stopAlarm":
                _ = self?.stopAlarm()
            default:
                break
            }
        }
    }

    // MARK: - Alarm reminder (buy/sell signal continuous ring)

    private func startAlarm(title: String, message: String) {
        _ = stopAlarm()
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [])
            try session.setActive(true)
            let player = try AVAudioPlayer(data: makeAlarmTone())
            player.numberOfLoops = -1
            player.volume = 1.0
            player.prepareToPlay()
            player.play()
            alarmPlayer = player
        } catch {
            alarmPlayer = nil
        }
        let content = UNMutableNotificationContent()
        content.title = title.isEmpty ? "科创50" : title
        content.body = message
        content.categoryIdentifier = alarmCategoryId
        let request = UNNotificationRequest(identifier: alarmNotificationId, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(request, withCompletionHandler: nil)
    }

    @discardableResult
    private func stopAlarm() -> Bool {
        let wasPlaying = alarmPlayer?.isPlaying ?? false
        alarmPlayer?.stop()
        alarmPlayer = nil
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
        let center = UNUserNotificationCenter.current()
        center.removeDeliveredNotifications(withIdentifiers: [alarmNotificationId])
        center.removePendingNotificationRequests(withIdentifiers: [alarmNotificationId])
        return wasPlaying
    }

    private func appendUInt32(_ data: inout Data, _ value: UInt32) {
        var v = value.littleEndian
        withUnsafeBytes(of: &v) { data.append(contentsOf: $0) }
    }

    private func appendUInt16(_ data: inout Data, _ value: UInt16) {
        var v = value.littleEndian
        withUnsafeBytes(of: &v) { data.append(contentsOf: $0) }
    }

    private func makeAlarmTone() -> Data {
        let sampleRate = 22050
        let duration = 1.0
        let totalSamples = Int(Double(sampleRate) * duration)
        var samples = [Int16](repeating: 0, count: totalSamples)
        for i in 0..<totalSamples {
            let t = Double(i) / Double(sampleRate)
            var env = 0.0
            if t < 0.3 {
                env = sin(Double.pi * t / 0.3)
            } else if t >= 0.4 && t < 0.7 {
                env = sin(Double.pi * (t - 0.4) / 0.3)
            }
            let v = sin(2.0 * Double.pi * 880.0 * t) * env
            samples[i] = Int16(max(-1.0, min(1.0, v)) * 16000.0)
        }
        var data = Data()
        data.append(contentsOf: [0x52, 0x49, 0x46, 0x46]) // RIFF
        appendUInt32(&data, UInt32(36 + totalSamples * 2))
        data.append(contentsOf: [0x57, 0x41, 0x56, 0x45]) // WAVE
        data.append(contentsOf: [0x66, 0x6D, 0x74, 0x20]) // fmt 
        appendUInt32(&data, 16)
        appendUInt16(&data, 1) // PCM
        appendUInt16(&data, 1) // mono
        appendUInt32(&data, UInt32(sampleRate))
        appendUInt32(&data, UInt32(sampleRate * 2))
        appendUInt16(&data, 2)
        appendUInt16(&data, 16)
        data.append(contentsOf: [0x64, 0x61, 0x74, 0x61]) // data
        appendUInt32(&data, UInt32(totalSamples * 2))
        for s in samples {
            var v = s.littleEndian
            withUnsafeBytes(of: &v) { data.append(contentsOf: $0) }
        }
        return data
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
        if notification.request.content.categoryIdentifier == alarmCategoryId {
            if #available(iOS 14.0, *) {
                completionHandler([.banner, .list])
            } else {
                completionHandler([.alert])
            }
            return
        }
        if #available(iOS 14.0, *) {
            completionHandler([.banner, .list, .sound])
        } else {
            completionHandler([.alert, .sound])
        }
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
                                didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        if response.actionIdentifier == alarmStopActionId {
            DispatchQueue.main.async { [weak self] in
                _ = self?.stopAlarm()
            }
        }
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        if prompt == "__kc_stop_alarm__" {
            let hadAlarm = stopAlarm()
            completionHandler(hadAlarm ? "1" : "0")
            return
        }
        completionHandler(nil)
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
