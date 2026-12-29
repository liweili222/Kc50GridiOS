import SwiftUI
import WebKit

@main
struct Kc50GridApp: App {
    var body: some Scene {
        WindowGroup {
            ContentView()
                .preferredColorScheme(.dark)
        }
    }
}

struct ContentView: View {
    private let bg = Color(red: 11.0 / 255.0, green: 18.0 / 255.0, blue: 32.0 / 255.0)

    var body: some View {
        ZStack {
            bg.ignoresSafeArea()
            WebViewContainer()
        }
    }
}

struct WebViewContainer: UIViewRepresentable {
    func makeCoordinator() -> WebCoordinator {
        WebCoordinator()
    }

    func makeUIView(context: Context) -> WKWebView {
        let coordinator = context.coordinator
        let controller = WKUserContentController()
        controller.add(coordinator, name: "kcFetch")
        controller.add(coordinator, name: "kcBridge")
        if let bridgeURL = Bundle.main.url(forResource: "bridge", withExtension: "js"),
           let bridgeSource = try? String(contentsOf: bridgeURL, encoding: .utf8) {
            controller.addUserScript(WKUserScript(source: bridgeSource, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }

        let config = WKWebViewConfiguration()
        config.userContentController = controller
        config.allowsInlineMediaPlayback = true

        let webView = WKWebView(frame: .zero, configuration: config)
        coordinator.webView = webView
        webView.navigationDelegate = coordinator
        webView.uiDelegate = coordinator
        webView.isOpaque = false
        webView.backgroundColor = UIColor(red: 11.0 / 255.0, green: 18.0 / 255.0, blue: 32.0 / 255.0, alpha: 1.0)
        webView.scrollView.isScrollEnabled = false
        webView.scrollView.bounces = false
        webView.scrollView.showsVerticalScrollIndicator = false
        webView.scrollView.showsHorizontalScrollIndicator = false
        if #available(iOS 16.4, *) {
            webView.isInspectable = true
        }
        if let htmlURL = Bundle.main.url(forResource: "index", withExtension: "html") {
            let readRoot = Bundle.main.resourceURL ?? htmlURL.deletingLastPathComponent()
            webView.loadFileURL(htmlURL, allowingReadAccessTo: readRoot)
        }
        coordinator.prepareNotifications()
        return webView
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {
    }

    static func dismantleUIView(_ uiView: WKWebView, coordinator: WebCoordinator) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "kcFetch")
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "kcBridge")
    }
}
