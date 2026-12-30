import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        let win = UIWindow(frame: UIScreen.main.bounds)
        win.backgroundColor = UIColor(red: 11.0 / 255.0, green: 18.0 / 255.0, blue: 32.0 / 255.0, alpha: 1.0)
        win.rootViewController = WebViewController()
        win.makeKeyAndVisible()
        window = win
        return true
    }
}

final class WebViewController: UIViewController {
    private let coordinator = WebCoordinator()
    private var webView: WKWebView?

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .lightContent
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        let bg = UIColor(red: 11.0 / 255.0, green: 18.0 / 255.0, blue: 32.0 / 255.0, alpha: 1.0)
        view.backgroundColor = bg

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

        let wv = WKWebView(frame: .zero, configuration: config)
        coordinator.webView = wv
        wv.navigationDelegate = coordinator
        wv.uiDelegate = coordinator
        wv.isOpaque = false
        wv.backgroundColor = bg
        wv.scrollView.isScrollEnabled = false
        wv.scrollView.bounces = false
        wv.scrollView.showsVerticalScrollIndicator = false
        wv.scrollView.showsHorizontalScrollIndicator = false
        if #available(iOS 16.4, *) {
            wv.isInspectable = true
        }
        wv.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(wv)
        wv.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor).isActive = true
        wv.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor).isActive = true
        wv.leadingAnchor.constraint(equalTo: view.leadingAnchor).isActive = true
        wv.trailingAnchor.constraint(equalTo: view.trailingAnchor).isActive = true
        webView = wv

        if let htmlURL = Bundle.main.url(forResource: "index", withExtension: "html") {
            let readRoot = Bundle.main.resourceURL ?? htmlURL.deletingLastPathComponent()
            wv.loadFileURL(htmlURL, allowingReadAccessTo: readRoot)
        }
        coordinator.prepareNotifications()
    }
}
