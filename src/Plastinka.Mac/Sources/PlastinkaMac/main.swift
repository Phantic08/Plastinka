import AppKit
import Foundation
import WebKit

/// Native macOS Desktop Wallpaper Window pinned cleanly at `kCGDesktopWindowLevel`
/// (behind desktop icons, visible across all Spaces/Mission Control without minimizing).
final class DesktopWallpaperWindow: NSWindow {
    override var canBecomeKey: Bool { level != NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow))) }
    override var canBecomeMain: Bool { false }
}

final class PlastinkaMacApp: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate {
    private var statusItem: NSStatusItem!
    private var surfaces: [DesktopWallpaperWindow] = []
    private var webViews: [WKWebView] = []
    private var settingsWindow: NSWindow?
    private var settingsWebView: WKWebView?
    private var editMode = false

    private let audio = MacAudioSpectrumCapture()
    private let bridge = LocalBrowserBridgeServer()
    private var configDict: [String: Any] = [:]
    private var lastMedia: [String: Any] = ["hasMedia": false, "status": "Stopped", "title": "", "artist": "", "trackKey": "", "positionMs": 0, "durationMs": 0]
    private var lastLyricsTrackKey = ""
    private var configUrl: URL!
    private var uiDistDir: URL!

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        resolvePaths()
        loadConfig()
        setupMenuBar()
        mountSurfaces()

        audio.onSpectrumPacket = { [weak self] pkt in
            DispatchQueue.main.async {
                self?.broadcastRaw(pkt)
            }
        }
        audio.start()

        bridge.onBrowserMediaJson = { [weak self] payload in
            DispatchQueue.main.async {
                self?.handleBrowserMedia(payload)
            }
        }
        bridge.start(port: 47821)

        // Fallback Apple Music / Spotify Desktop polling every 1.2s when browser bridge is idle
        Timer.scheduledTimer(withTimeInterval: 1.2, repeats: true) { [weak self] _ in
            self?.pollNativeMacPlayers()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        audio.stop()
        bridge.stop()
    }

    private func resolvePaths() {
        let fm = FileManager.default
        let homeData = fm.homeDirectoryForCurrentUser.appendingPathComponent(".plastinka", isDirectory: true)
        try? fm.createDirectory(at: homeData, withIntermediateDirectories: true)
        configUrl = homeData.appendingPathComponent("config.json")

        let bundleRes = Bundle.main.resourceURL?.appendingPathComponent("ui_dist", isDirectory: true)
        let devDist = URL(fileURLWithPath: fm.currentDirectoryPath).appendingPathComponent("src/ui/dist", isDirectory: true)
        if let bundleRes, fm.fileExists(atPath: bundleRes.appendingPathComponent("index.html").path) {
            uiDistDir = bundleRes
        } else {
            uiDistDir = devDist
        }
    }

    private func loadConfig() {
        if let data = try? Data(contentsOf: configUrl),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            configDict = obj
        }
    }

    private func saveConfig() {
        if let data = try? JSONSerialization.data(withJSONObject: configDict, options: [.prettyPrinted]) {
            try? data.write(to: configUrl)
        }
    }

    private func setupMenuBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        statusItem.button?.title = "◉ Plastinka"
        rebuildMenu()
    }

    private func isRussianLocale() -> Bool {
        return (Locale.preferredLanguages.first ?? "").lowercased().hasPrefix("ru")
    }

    private func rebuildMenu() {
        let ru = isRussianLocale()
        let menu = NSMenu()
        menu.addItem(withTitle: ru ? "Настройки Plastinka" : "Plastinka Settings", action: #selector(openSettings), keyEquivalent: ",")
        menu.addItem(withTitle: editMode
            ? (ru ? "Готово (закрепить на столе)" : "Done (pin to desktop)")
            : (ru ? "Настроить расположение виджетов" : "Arrange widgets"), action: #selector(toggleEditMode), keyEquivalent: "e")
        menu.addItem(.separator())
        menu.addItem(withTitle: ru ? "Выйти из Plastinka" : "Quit Plastinka", action: #selector(quitApp), keyEquivalent: "q")
        for item in menu.items { item.target = self }
        statusItem.menu = menu
    }

    private func makeWebViewConfig() -> WKWebViewConfiguration {
        let cfg = WKWebViewConfiguration()
        let ucc = WKUserContentController()
        ucc.add(self, name: "plastinkaHost")

        // Expose the exact `window.chrome.webview` interface expected by src/ui/src/bridge/hostBridge.ts
        let shimJs = """
        (function() {
          const listeners = new Set();
          window.__plastinkaDispatch = function(raw) {
            listeners.forEach(fn => { try { fn({ data: raw }); } catch(e) {} });
          };
          window.chrome = window.chrome || {};
          window.chrome.webview = {
            postMessage: function(msg) {
              try { window.webkit.messageHandlers.plastinkaHost.postMessage(msg); } catch(e) {}
            },
            addEventListener: function(type, fn) { if (type === 'message') listeners.add(fn); },
            removeEventListener: function(type, fn) { if (type === 'message') listeners.delete(fn); }
          };
        })();
        """
        ucc.addUserScript(WKUserScript(source: shimJs, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        cfg.userContentController = ucc
        cfg.preferences.setValue(true, forKey: "allowFileAccessFromFileURLs")
        return cfg
    }

    private func mountSurfaces() {
        for win in surfaces { win.close() }
        surfaces.removeAll()
        webViews.removeAll()

        for (idx, screen) in NSScreen.screens.enumerated() {
            let win = DesktopWallpaperWindow(
                contentRect: screen.frame,
                styleMask: [.borderless],
                backing: .buffered,
                defer: false
            )
            win.setFrame(screen.frame, display: true)
            win.level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)))
            win.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]
            win.isOpaque = true
            win.backgroundColor = NSColor(calibratedRed: 0.024, green: 0.028, blue: 0.043, alpha: 1.0)
            win.ignoresMouseEvents = false

            let wv = WKWebView(frame: win.contentView!.bounds, configuration: makeWebViewConfig())
            wv.autoresizingMask = [.width, .height]
            wv.navigationDelegate = self
            wv.setValue(false, forKey: "drawsBackground")
            win.contentView?.addSubview(wv)

            let indexUrl = uiDistDir.appendingPathComponent("index.html")
            if let comps = NSURLComponents(url: indexUrl, resolvingAgainstBaseURL: false) {
                comps.query = "mode=surface&monitorIndex=\(idx)&primaryAudio=\(idx == 0 ? 1 : 0)"
                if let finalUrl = comps.url {
                    wv.loadFileURL(finalUrl, allowingReadAccessTo: uiDistDir)
                }
            }

            win.orderFrontRegardless()
            surfaces.append(win)
            webViews.append(wv)
        }
    }

    @objc private func openSettings() {
        if let win = settingsWindow {
            win.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
            return
        }
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 470, height: 680),
            styleMask: [.titled, .closable, .resizable],
            backing: .buffered,
            defer: false
        )
        win.title = isRussianLocale() ? "Plastinka — Настройки" : "Plastinka — Settings"
        win.center()
        win.isReleasedWhenClosed = false
        win.backgroundColor = NSColor(calibratedRed: 0.04, green: 0.05, blue: 0.07, alpha: 1.0)

        let wv = WKWebView(frame: win.contentView!.bounds, configuration: makeWebViewConfig())
        wv.autoresizingMask = [.width, .height]
        win.contentView?.addSubview(wv)

        let indexUrl = uiDistDir.appendingPathComponent("index.html")
        if let comps = NSURLComponents(url: indexUrl, resolvingAgainstBaseURL: false) {
            comps.query = "mode=settings"
            if let finalUrl = comps.url {
                wv.loadFileURL(finalUrl, allowingReadAccessTo: uiDistDir)
            }
        }
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        settingsWindow = win
        settingsWebView = wv
    }

    @objc private func toggleEditMode() {
        setEditMode(!editMode)
    }

    private func setEditMode(_ enabled: Bool) {
        editMode = enabled
        let targetLevel = enabled
            ? NSWindow.Level.floating
            : NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.desktopWindow)))
        for win in surfaces {
            win.level = targetLevel
            if enabled {
                win.makeKeyAndOrderFront(nil)
            } else {
                win.orderBack(nil)
            }
        }
        if enabled { NSApp.activate(ignoringOtherApps: true) }
        broadcastEnvelope(type: "editMode", payload: ["enabled": editMode])
        rebuildMenu()
    }

    @objc private func quitApp() {
        NSApp.terminate(nil)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let rawStr = message.body as? String,
              let data = rawStr.data(using: .utf8),
              let cmd = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let type = cmd["type"] as? String else { return }

        let payload = cmd["payload"] as? [String: Any] ?? [:]

        switch type {
        case "ready":
            sendInitPayload()
        case "updateConfig":
            configDict = payload
            saveConfig()
            broadcastEnvelope(type: "config", payload: configDict)
        case "setEditMode":
            setEditMode((payload["enabled"] as? Bool) ?? false)
        case "showSettingsWindow":
            openSettings()
        case "hideSettingsWindow":
            settingsWindow?.orderOut(nil)
        case "mediaControl":
            if let action = payload["action"] as? String {
                runNativeMediaControl(action)
            }
        default:
            break
        }
    }

    private func sendInitPayload() {
        let initObj: [String: Any] = [
            "config": configDict,
            "monitors": NSScreen.screens.enumerated().map { idx, sc in
                [
                    "id": "mac-\(idx)",
                    "index": idx,
                    "name": "Display \(idx + 1)",
                    "isPrimary": idx == 0,
                    "width": Int(sc.frame.width),
                    "height": Int(sc.frame.height),
                    "x": Int(sc.frame.origin.x),
                    "y": Int(sc.frame.origin.y),
                    "isActive": true
                ] as [String: Any]
            },
            "currentMonitorId": "mac-0",
            "currentMonitorIndex": 0,
            "isPrimaryAudioHost": true,
            "safeArea": ["top": 28, "right": 0, "bottom": 0, "left": 0],
            "media": lastMedia,
            "editMode": editMode,
            "windowsAccentColor": "#7c5cff",
            "proxyPort": 47821,
            "autoStart": false,
            "hasYtDlp": false,
            "customBackgroundUrl": ""
        ]
        broadcastEnvelope(type: "init", payload: initObj)
    }

    private func handleBrowserMedia(_ obj: [String: Any]) {
        let title = (obj["title"] as? String) ?? ""
        let artist = (obj["artist"] as? String) ?? ""
        let trackKey = "\(artist.lowercased())|\(title.lowercased())"
        let isPlaying = (obj["isPlaying"] as? Bool) ?? false
        lastMedia = [
            "hasMedia": !title.isEmpty,
            "source": "browser",
            "appName": (obj["source"] as? String) ?? "Browser",
            "title": title,
            "artist": artist,
            "rawTitle": title,
            "album": "",
            "trackKey": trackKey,
            "status": isPlaying ? "Playing" : "Paused",
            "positionMs": (obj["positionMs"] as? Double) ?? 0,
            "durationMs": (obj["durationMs"] as? Double) ?? 0,
            "playbackRate": (obj["playbackRate"] as? Double) ?? 1.0,
            "lastUpdatedUnixMs": Int64(Date().timeIntervalSince1970 * 1000),
            "thumbnailDataUrl": (obj["artworkUrl"] as? String) ?? "",
            "canSeek": true,
            "sessions": []
        ]
        broadcastEnvelope(type: "media", payload: lastMedia)
        if !title.isEmpty && trackKey != lastLyricsTrackKey {
            lastLyricsTrackKey = trackKey
            fetchOnlineLyrics(trackKey: trackKey, title: title, artist: artist, durationSec: ((obj["durationMs"] as? Double) ?? 0) / 1000.0)
        }
    }

    private func pollNativeMacPlayers() {
        let nowMs = Int64(Date().timeIntervalSince1970 * 1000)
        if let lastUpd = lastMedia["lastUpdatedUnixMs"] as? Int64,
           (lastMedia["source"] as? String) == "browser",
           (lastMedia["status"] as? String) == "Playing",
           nowMs - lastUpd < 3500 {
            return
        }

        let scriptSrc = """
        if application "Spotify" is running then
            tell application "Spotify"
                if player state is playing then
                    return "Spotify||" & name of current track & "||" & artist of current track & "||" & (player position * 1000) & "||" & (duration of current track) & "||" & artwork url of current track
                end if
            end tell
        end if
        if application "Music" is running then
            tell application "Music"
                if player state is playing then
                    return "Apple Music||" & name of current track & "||" & artist of current track & "||" & (player position * 1000) & "||" & ((duration of current track) * 1000) & "||"
                end if
            end tell
        end if
        return ""
        """
        guard let script = NSAppleScript(source: scriptSrc) else { return }
        var err: NSDictionary?
        let out = script.executeAndReturnError(&err).stringValue ?? ""
        guard !out.isEmpty else { return }
        let parts = out.components(separatedBy: "||")
        guard parts.count >= 5 else { return }

        let app = parts[0]
        let title = parts[1]
        let artist = parts[2]
        let posMs = Double(parts[3]) ?? 0
        let durMs = Double(parts[4]) ?? 0
        let art = parts.count > 5 ? parts[5] : ""
        let trackKey = "\(artist.lowercased())|\(title.lowercased())"

        lastMedia = [
            "hasMedia": true,
            "source": "mac-native",
            "appName": app,
            "title": title,
            "artist": artist,
            "rawTitle": title,
            "album": "",
            "trackKey": trackKey,
            "status": "Playing",
            "positionMs": posMs,
            "durationMs": durMs,
            "playbackRate": 1.0,
            "lastUpdatedUnixMs": nowMs,
            "thumbnailDataUrl": art,
            "canSeek": false,
            "sessions": []
        ]
        broadcastEnvelope(type: "media", payload: lastMedia)
        if trackKey != lastLyricsTrackKey {
            lastLyricsTrackKey = trackKey
            fetchOnlineLyrics(trackKey: trackKey, title: title, artist: artist, durationSec: durMs / 1000.0)
        }
    }

    private func runNativeMediaControl(_ action: String) {
        let cmd = action == "next" ? "next track" : action == "prev" ? "previous track" : "playpause"
        let src = "if application \"Spotify\" is running then tell application \"Spotify\" to \(cmd)\nif application \"Music\" is running then tell application \"Music\" to \(cmd)"
        var err: NSDictionary?
        NSAppleScript(source: src)?.executeAndReturnError(&err)
    }

    private func fetchOnlineLyrics(trackKey: String, title: String, artist: String, durationSec: Double) {
        var comps = URLComponents(string: "https://lrclib.net/api/get")!
        comps.queryItems = [
            URLQueryItem(name: "track_name", value: title),
            URLQueryItem(name: "artist_name", value: artist),
            URLQueryItem(name: "duration", value: String(Int(round(durationSec))))
        ]
        guard let url = comps.url else { return }
        URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
            guard let data,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let lrc = obj["syncedLyrics"] as? String, !lrc.isEmpty else { return }
            let lines = Self.parseLrc(lrc)
            guard !lines.isEmpty else { return }
            let payload: [String: Any] = [
                "trackKey": trackKey,
                "found": true,
                "synced": true,
                "hasWordTiming": false,
                "source": "LRCLIB",
                "lines": lines,
                "plainLyrics": (obj["plainLyrics"] as? String) ?? ""
            ]
            DispatchQueue.main.async {
                self?.broadcastEnvelope(type: "lyrics", payload: payload)
            }
        }.resume()
    }

    private static func parseLrc(_ lrc: String) -> [[String: Any]] {
        let regex = try! NSRegularExpression(pattern: #"\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\](.*)"#)
        var items: [(Double, String)] = []
        for rawLine in lrc.components(separatedBy: .newlines) {
            let ns = rawLine as NSString
            guard let m = regex.firstMatch(in: rawLine, range: NSRange(location: 0, length: ns.length)) else { continue }
            let minVal = Double(ns.substring(with: m.range(at: 1))) ?? 0
            let secVal = Double(ns.substring(with: m.range(at: 2))) ?? 0
            let fracStr = m.range(at: 3).location != NSNotFound ? ns.substring(with: m.range(at: 3)) : "0"
            let fracMs = Double(fracStr.padding(toLength: 3, withPad: "0", startingAt: 0)) ?? 0
            let text = ns.substring(with: m.range(at: 4)).trimmingCharacters(in: .whitespaces)
            if !text.isEmpty {
                items.append(((minVal * 60 + secVal) * 1000 + fracMs, text))
            }
        }
        items.sort { $0.0 < $1.0 }
        return items.enumerated().map { idx, pair in
            let endMs = idx + 1 < items.count ? max(pair.0 + 400, items[idx + 1].0) : pair.0 + 3500
            return ["timeMs": pair.0, "endMs": endMs, "text": pair.1, "words": []]
        }
    }

    private func broadcastEnvelope(type: String, payload: Any) {
        let env: [String: Any] = ["type": type, "payload": payload]
        guard let data = try? JSONSerialization.data(withJSONObject: env),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.__plastinkaDispatch && window.__plastinkaDispatch(\(json));"
        for wv in webViews { wv.evaluateJavaScript(js, completionHandler: nil) }
        settingsWebView?.evaluateJavaScript(js, completionHandler: nil)
    }

    private func broadcastRaw(_ raw: String) {
        guard let data = try? JSONSerialization.data(withJSONObject: raw, options: .fragmentsAllowed),
              let quoted = String(data: data, encoding: .utf8) else { return }
        let js = "window.__plastinkaDispatch && window.__plastinkaDispatch(\(quoted));"
        for wv in webViews { wv.evaluateJavaScript(js, completionHandler: nil) }
    }
}

let app = NSApplication.shared
let delegate = PlastinkaMacApp()
app.delegate = delegate
app.run()
