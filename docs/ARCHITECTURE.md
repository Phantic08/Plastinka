# Plastinka — Technical Architecture & Deep Dive

> This document explains how **Plastinka** works under the hood: desktop wallpaper window composition on Windows 10/11 (including 24H2/25H2 Raised Desktop) and macOS 13+, zero-latency audio DSP, millisecond browser synchronization, and offline ONNX neural forced alignment.

[🇷🇺 Русская версия](ARCHITECTURE.ru.md) · [⬅️ Back to README](../README.md)

---

## High-Level System Architecture

```mermaid
flowchart LR
    subgraph OS["OS Audio & Media Sources"]
        WASAPI["WASAPI Loopback (Win)<br/>ScreenCaptureKit (macOS)"]
        SMTC["Windows SMTC<br/>(Spotify, VLC, Telegram)"]
        EXT["MV3 Browser Extension<br/>(YT Music, YT, Yandex, Spotify Web)"]
    end

    subgraph HOST["Native Host (.NET 8 WinForms / Swift AppKit)"]
        FFT["DSP & Beat Detector<br/>24-Band Log FFT + Flux"]
        PROXY["Localhost Bridge<br/>127.0.0.1:47821"]
        LYRICS["5-Tier Lyrics Engine<br/>Kugou / QQ / NetEase / LRCLIB"]
        AI["Local AI Aligner<br/>Meta MMS-300M INT8 ONNX"]
        WM["Desktop Layer Manager<br/>WorkerW / Raised Desktop / NSWindow"]
    end

    subgraph UI["Embedded WebView Surface (WebView2 / WKWebView)"]
        PLL["Phase-Locked Playback Clock<br/>(Zero-Jitter Monotonic PLL)"]
        CANVAS["60 FPS Canvas Engine<br/>(Direct Ref, Zero React Re-renders)"]
        REACT["React 19 Widget Layer<br/>(Vinyl/Cassette/CD/Orb + 5 Lyrics Modes)"]
    end

    WASAPI --> FFT
    SMTC --> PROXY
    EXT -->|"HTTP JSON (localhost)"| PROXY
    PROXY --> LYRICS
    LYRICS -->|"Line/Plain fallback"| AI
    AI -->|"Permanent JSON Cache"| LYRICS

    FFT -->|"Zero-JSON S|... IPC (~30 Hz)"| CANVAS
    PROXY -->|"Media + Lyrics Events"| PLL
    PLL --> REACT
    WM -.->|"Mounts behind desktop icons"| UI
```

---

## 1. Desktop Wallpaper Layer & Windows 11 24H2/25H2 Engine

Mounting a hardware-accelerated Chromium (`WebView2`) surface behind desktop icons without breaking icon selection, drag-and-drop, `Win + D`, or Virtual Desktops is notoriously fragile on modern Windows. Plastinka handles both legacy and modern Windows desktop architectures in [`DesktopWallpaperManager.cs`](../src/Plastinka.Host/Native/DesktopWallpaperManager.cs):

### Dual-Architecture Parenting
1. **Classic Windows 10 / 11 (≤ 23H2):**
   - Sends undocumented message `0x052C` to `Progman` (`Program Manager`) via `SendMessageTimeout`, instructing Explorer to spawn a top-level `WorkerW` directly behind the `WorkerW` hosting `SHELLDLL_DefView` (the desktop icon ListView).
   - Reparents the borderless `DesktopSurfaceForm` inside that background `WorkerW`.
2. **Windows 11 24H2 / 25H2 "Raised Desktop" (Build 26100+ / 26200+):**
   - Microsoft redesigned desktop composition so `SHELLDLL_DefView` and the static wallpaper `WorkerW` now live as **siblings inside `Progman`** using DirectComposition.
   - Plastinka detects this layout automatically, attaches directly as a child of `Progman` (`WS_CHILD`), and pins its Z-order strictly **below `SHELLDLL_DefView`** and **above the static wallpaper `WorkerW`**, leaving desktop icons 100% crisp, interactive, and unobstructed.

### Click-Through Interaction Without Blocking Desktop Icons
- While mounted behind icons, `DesktopSurfaceForm` is non-activating (`WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW`) so clicking the desktop never steals focus or breaks marquee icon selection.
- [`DesktopMouseHook.cs`](../src/Plastinka.Host/Native/DesktopMouseHook.cs) installs a lightweight `WH_MOUSE_LL` observer that forwards pointer hover/clicks to interactive widgets (Play/Pause on vinyl, seek bar, lyric seek) **only when the cursor is over empty desktop space** — never swallowing clicks on desktop icons, folders, or other windows.
- **Edit Mode safety (`SetEditMode`):** When entering drag-and-drop layout mode, the surface detaches cleanly to floating interactive mode. On exit, Plastinka remounts cleanly behind `SHELLDLL_DefView` (`SyncSurfacesToMonitors`) so Windows 11 DirectComposition never loses desktop icons.
- **Resilience:** `WndProc` intercepts `WM_SYSCOMMAND / SC_MINIMIZE` so `Win + D` and 3-finger trackpad Show Desktop gestures cannot minimize the wallpaper, backed by a 450 ms lightweight watchdog.

### Native macOS 13+ Host
- [`src/Plastinka.Mac/`](../src/Plastinka.Mac/) implements a native Swift 5.9 / AppKit menu-bar host (`LSUIElement`) using `NSWindow` at `CGWindowLevelForKey(.desktopWindow)` with `.canJoinAllSpaces` and `.stationary` collection behaviors, hosting the exact same React UI inside `WKWebView`.

---

## 2. Zero-Latency Audio DSP Pipeline (`16 ms`)

### Capture Layer
- **Windows ([`WasapiAudioService.cs`](../src/Plastinka.Host/Services/WasapiAudioService.cs)):** Uses NAudio `WasapiLoopbackCapture` in shared mode to tap the default render endpoint directly from the Windows Audio Engine. Works with every audio source on the PC (browsers, Spotify, Telegram, games, DAWs, local files) with zero virtual cables.
- **macOS 13+ ([`AudioBridge.swift`](../src/Plastinka.Mac/Sources/PlastinkaMac/AudioBridge.swift)):** Uses Apple's native **ScreenCaptureKit** (`SCStream` audio-only configuration) to tap system audio directly without installing BlackHole or third-party kernel drivers.

### Spectral Analysis & Onset Beat Detection
1. Incoming stereo PCM floats are mixed to mono, multiplied by a **Hanning window**, and transformed via radix-2 FFT.
2. Frequency bins are aggregated into **24 perceptually spaced logarithmic bands** (`35 Hz – 14 kHz`) with adaptive log scaling so both quiet acoustic tracks and club bass drops animate cleanly without clipping.
3. A **spectral flux kick detector** computes positive bass-energy deltas (`max(0, bass - prevBass)`) combined with sub-bass threshold weighting to emit crisp transient `beat` triggers (driving vinyl thump, `ripple` shockwaves, and `snake` surge velocity).

### Zero-Reconciliation IPC Transport
- Instead of serializing JSON objects and triggering React `setState` 30 times per second (which would tank CPU/battery), the host emits a flat ASCII packet:
  ```text
  S|<bass>|<beat>|<mid>|<treble>|<peak>|<isSilent>|<b0>,<b1>,...,<b23>
  ```
- In [`App.tsx`](../src/ui/src/App.tsx), the bridge writes parsed numbers straight into a mutable `spectrumRef.current` and notifies a `Set<() => void>` wake list (`audioWakeRef`).
- [`EdgeGlow.tsx`](../src/ui/src/components/EdgeGlow.tsx) and [`VinylStage.tsx`](../src/ui/src/components/VinylStage.tsx) run standalone HTML5 Canvas `requestAnimationFrame` loops that **automatically go to sleep (0% GPU/CPU)** when silence settles and wake instantaneously on the first non-silent audio frame.

---

## 3. Millisecond Media Sync & Phase-Locked Clock

### Multi-Source Arbitration
Windows SMTC (System Media Transport Controls) updates track positions coarsely (often every 1–5 seconds or only on seek/pause), which causes visible lyric drift in browsers. Plastinka solves this with a priority pipeline:

1. **MV3 Browser Bridge (`browser-extension/` → `127.0.0.1:47821`):**
   - [`content.js`](../browser-extension/content.js) attaches to the live `<video>` / `<audio>` DOM element on **YouTube Music, YouTube, Yandex Music, and Spotify Web**, reporting exact `currentTime` (ms), `playbackRate`, `videoId`, high-res artwork URL, and on-page lyrics to the local HTTP bridge ([`LocalAudioProxyServer.cs`](../src/Plastinka.Host/Services/LocalAudioProxyServer.cs)).
2. **Windows SMTC ([`SmtcMediaService.cs`](../src/Plastinka.Host/Services/SmtcMediaService.cs)):**
   - Automatically captures native desktop players (Spotify Desktop, VLC, AIMP, Telegram, Apple Music, etc.) and immediately takes over whenever the browser pauses or another player starts playing.

### Monotonic Phase-Locked Playback Clock ([`usePlaybackClock.ts`](../src/ui/src/utils/usePlaybackClock.ts))
- Runs locally inside `LyricsContainer` and `FloatingPlayer` at 25 ms granularity so word highlighting never re-renders the root app.
- Compensates IPC latency (`Date.now() - media.lastUpdatedUnixMs`).
- **Anti-Jitter PLL:** If an incoming timestamp differs by `±480 ms`, the clock **never snaps backwards** over a word or line boundary; instead it applies a smooth `±14%` playback-rate glide until phase-locked back to `1.000×`. Genuine user seeks (`> 900 ms`) snap instantaneously.

---

## 4. 5-Tier Synced Lyrics & Local ONNX AI Forced Alignment

### Lyrics Resolution Cascade ([`LyricsService.cs`](../src/Plastinka.Host/Services/LyricsService.cs))
When a track starts, Plastinka queries providers in precision order (caching permanently under `.plastinka/lyrics_cache/`):

1. **Kugou Music (KRC)** — native millisecond word-by-word karaoke timing with calibrated **`-150 ms` vocal-attack lead** (so words illuminate right as the vocalist starts singing instead of trailing).
2. **QQ Music (QRC)** — native millisecond word-by-word karaoke timing (`-150 ms` vocal-attack lead).
3. **NetEase Cloud Music (YRC / LRC)** — word-level or line-level synced lyrics.
4. **LRCLIB** — open community database of synced LRC and plain lyrics.
5. **Browser Page Lyrics** — fallback text scraped live from YouTube Music / Yandex Music tabs.

### Local Offline AI Word Aligner ([`AiLyricsAlignerService.cs`](../src/Plastinka.Host/Services/AiLyricsAlignerService.cs) + [`align_server.py`](../src/Plastinka.Host/Scripts/align_server.py))
When a track only has **line-synced LRC** or **plain unsynced text** (very common for Russian, German, indie, and new releases), Plastinka optionally runs a **100% local, zero-cloud CTC Forced Aligner**:

- **Model:** Quantized **Meta MMS-300M INT8 ONNX** (`mms-300m-1130-forced-aligner`), supporting **1,100+ languages** via `uroman` universal Latin transliteration. Runs on any CPU via `onnxruntime` (no NVIDIA GPU required).
- **Persistent warm daemon:** `align_server.py` stays warm in memory over stdin/stdout JSON-RPC so subsequent tracks align in seconds instead of reloading the model.
- **Mode A — Windowed Synced Refinement (when line LRC exists):**
  - Restricts each line's CTC Viterbi trellis strictly to `[line.start - 1.5s, line.end + 1.5s]`.
  - Guarantees **zero global drift** even across long guitar solos, beat switches, or German/Russian rapid rap verses, while streaming partial word-synced chunks to the desktop UI in real time.
- **Mode B — Full-Track Alignment + Drift Sanity Guard (for plain unsynced lyrics):**
  - Inserts `<star>` wildcard tokens with calibrated penalty (`0.40`) to absorb instrumental intros/breaks.
  - Compares aligned line anchors against any available LRC reference using **Median Absolute Deviation (`MAD`)** — if `MAD > 1250 ms`, the drifted fallback is safely discarded instead of corrupting sync.
- **Permanent Cache (`v13_ai_`):** Keyed by `trackKey + videoId`, so every aligned track loads in **`0 ms`** forever on repeat plays.

> [!WARNING]
> **CPU & Memory Impact During Active Alignment:** Running local CTC acoustic inference on CPU spikes utilization to **~40–80% CPU** and allocates **~400–600 MB RAM** for ~3–15 seconds per brand-new track that requires alignment. Once cached, repeat playback incurs **0% AI overhead**. The aligner worker is completely optional and only runs when `.plastinka/aligner/` is installed.

---

## 5. Performance, Memory & Power Engineering

| Mechanism | Engineering Detail |
| :--- | :--- |
| **Idle / Silence Sleep** | Canvas loops deregister `requestAnimationFrame` automatically once spectral energy decays to `< 0.004`. |
| **On-Demand Settings WebView** | Closing or hiding the Settings window immediately disposes its `CoreWebView2` instance, reclaiming **~120–180 MB RAM** while keeping the desktop wallpaper untouched. |
| **V8 Heap Ceiling** | Surface WebView2 launches with `--js-flags=--max-old-space-size=96` and disables unused Chromium features (`Translate`, `MediaRouter`, `OptimizationHints`). |
| **Fullscreen Auto-Pause** | [`SystemMonitorService.cs`](../src/Plastinka.Host/Services/SystemMonitorService.cs) checks `SHQueryUserNotificationState` and foreground window bounds to suspend rendering during games or fullscreen video. |
| **Canvas Scaling** | Ambient/bloom shaders render on scaled offscreen buffers (`0.36×`–`0.5×`) with GPU bilinear compositing — crisp visuals at a fraction of pixel fill-rate. |

---

## 6. Portable Layout & Security Model

Plastinka is **100% portable** and writes nothing outside its own `.plastinka/` folder next to `Plastinka.exe`:

```text
Plastinka/
├── Plastinka.exe                # Single-file Windows host (embeds React UI + Python script)
├── browser-extension/           # Unpacked MV3 browser bridge (optional)
└── .plastinka/                  # Created automatically at runtime (gitignored)
    ├── config.json              # Visual presets, widget layout & preferences
    ├── lyrics_cache/            # Permanent synced & AI-aligned word timing cache
    ├── webview_profile/         # Isolated WebView2 cache
    ├── ui_bundle/               # Version-hashed extracted UI assets
    └── aligner/                 # Optional local Python venv + MMS-300M INT8 ONNX model
```

### Privacy & Security Guarantees
- **Zero telemetry, zero accounts, zero cloud API keys.**
- **Audio never leaves your machine:** WASAPI / ScreenCaptureKit PCM buffers stay in local RAM and are never recorded or uploaded.
- **Loopback-only local server:** The browser bridge binds exclusively to `127.0.0.1:47821` (unreachable from LAN or Internet).
- **Auditable local AI:** The alignment daemon [`src/Plastinka.Host/Scripts/align_server.py`](../src/Plastinka.Host/Scripts/align_server.py) is plain, readable Python running standard `onnxruntime` weights — no obfuscated binaries, no outbound tracking.
