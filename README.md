# Kc50Grid iOS（iPad / iPhone）

科创50趋势助手 iOS 版：SwiftUI + WKWebView 壳，网页资源与安卓版同源（`Kc50Grid/web/`），
用 GitHub Actions 的免费 macOS 机器编译未签名 ipa，再用 Sideloadly + 免费 Apple ID 装到 iPad/iPhone。

## 目录

- `Kc50Grid/Kc50GridApp.swift`：App 入口 + WKWebView 容器
- `Kc50Grid/WebCoordinator.swift`：JS 桥（原生网络请求、本地通知、剪贴板、常亮）+ JS 弹窗
- `Kc50Grid/web/`：index.html / app.js / quant.js / bridge.js
- `Kc50Grid/Info.plist`、`Kc50Grid/Assets.xcassets`、`project.yml`（XcodeGen 工程描述）
- `.github/workflows/ios.yml`：自动构建并上传 `Kc50Grid-unsigned.ipa`

## 步骤（Windows + iPad）

### 1. 上传到 GitHub（公开仓库才能免费用 macOS 构建）

1. 注册/登录 https://github.com ，右上角 + → New repository
2. 仓库名填 `Kc50GridiOS`，可见性选 **Public**，点 Create repository
3. 在仓库页点 **Add file → Upload files**，把本文件夹 `Kc50GridIOS` 里的全部内容
   （`.github` 文件夹、`Kc50Grid` 文件夹、`project.yml`、`README.md`）拖进去，点 Commit changes

   如果 `.github` 文件夹拖不进去：在仓库页点 **Add file → Create new file**，
   文件名填 `.github/workflows/ios.yml`（斜杠会自动建目录），把 `.github/workflows/ios.yml` 的内容粘贴进去，Commit。

### 2. 等 GitHub 自动编译

- 仓库顶部 **Actions** 页签 → 看到 `Build iOS IPA (unsigned)` 在跑（约 3~5 分钟）
- 每次修改代码 push 后会自动重新编译；也可以手动点 **Run workflow**
- 跑完后点进那一次运行，页面最下方 **Artifacts** → 下载 `Kc50Grid-unsigned-ipa`
- 解压得到 `Kc50Grid-unsigned.ipa`

### 3. 装到 iPad / iPhone（免费 Apple ID 即可，7 天有效）

1. Windows 装 **Sideloadly**（https://sideloadly.io 下载 64bit），并按它提示装好 Apple 驱动
   （iTunes 或 Apple Devices，让电脑能识别 iPad）
2. iPad 用数据线连电脑，解锁并点“信任”
3. 打开 Sideloadly：
   - IPA 选刚才解压出的 `Kc50Grid-unsigned.ipa`
   - Apple ID 填你的 Apple ID（免费账号就行）
   - 设备选你的 iPad → 点 Start → 按提示输入 Apple ID 密码/双重认证验证码
4. 首次安装后，iPad 会要求开启开发者模式：设置 → 隐私与安全性 → 开发者模式 → 开启并重启
5. 信任证书：设置 → 通用 → VPN与设备管理 → 开发者 App → 信任你的 Apple ID
6. 回桌面打开「科创50助手」

**7 天过期**：免费签名 7 天后打不开，把 iPad 再连电脑、Sideloadly 重复第 3 步覆盖安装即可，
自选股/设置会保留（同一 Bundle ID：`com.kc50grid.ios`）。

## 与安卓版的功能差异

- 可用：指数/ETF 行情、趋势信号、模拟盘、自选股（搜索含科创板、长按删除）、分时图、日K（拖动看历史/双指缩放/双击复位/长按十字光标）、指标、提醒、本地通知（前台/后台短时）
- 不可用（点按钮会提示当前环境不支持）：安卓后台监控服务 MonitorService、买卖信号持续闹钟、打开汇金谷 App、电池优化设置
- iPad 适配：宽屏下内容居中限制 560pt 宽；仅竖屏

## 本地验证（需要 Mac，可选）

```bash
brew install xcodegen
xcodegen generate
open Kc50Grid.xcodeproj
```
