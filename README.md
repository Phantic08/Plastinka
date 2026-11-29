<div align="center">

<img src="browser-extension/icon128.png" width="84" height="84" alt="Plastinka icon" />

# Plastinka

**Turn your desktop into a living music studio — zero-lag beat visuals, 6 interactive centerpieces & offline AI word-synced lyrics.**

<p>
  <a href="README.ru.md"><img src="https://img.shields.io/badge/🇷🇺_Русский-README-e11d48?style=for-the-badge" alt="Russian README" /></a>
  <a href="docs/ARCHITECTURE.md"><img src="https://img.shields.io/badge/Architecture-Deep_Dive-1e293b?style=for-the-badge" alt="Architecture Deep Dive" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases"><img src="https://img.shields.io/badge/Download-Latest_Release-10b981?style=for-the-badge" alt="Download Release" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20(25H2)-0078d4?style=flat-square&logo=windows11&logoColor=white" alt="Windows 10/11" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20Apple%20Silicon-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS 13+" />
  <img src="https://img.shields.io/badge/RAM-~125_MB-6366f1?style=flat-square" alt="125 MB RAM" />
  <img src="https://img.shields.io/badge/Local_AI-1100%2B_Languages-f97316?style=flat-square" alt="Local AI" />
  <img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" />
</p>

<br/>

![Plastinka Live Demo](docs/media/plastinka-demo.gif)

*Full 1080p @ 30fps promo video with studio audio: [`docs/media/plastinka-promo.mp4`](docs/media/plastinka-promo.mp4)*

</div>

---

## How It Works (in 30 seconds)

Plastinka sits cleanly **behind your desktop icons** like a native live wallpaper, without replacing your music app or eating GPU power:

```mermaid
flowchart LR
    A["🎵 Any Music App<br/>YT Music · Spotify · Yandex · Local"] --> B["🔊 System Audio Tap<br/>16 ms FFT + Beat Detection"]
    A --> C["⏱️ Millisecond Sync<br/>SMTC + Browser Bridge"]
    C --> D["🧠 Word-Synced Lyrics<br/>Karaoke DBs + Local AI ONNX"]
    B --> E["🖥️ Live Desktop Layer<br/>Behind Icons · Auto-Pause in Games"]
    D --> E
```

1. **Listens to whatever is already playing** — YouTube Music, Spotify, Yandex Music, SoundCloud, Telegram, VLC, or local MP3/FLAC files. No login or account needed.
2. **Reacts to every kick and vocal in `16 ms`** — reads your system audio stream directly and splits it into 24 live frequency bands driving vinyl thumps, shockwaves, and edge lights.
3. **Highlights lyrics word by word** — pulls millisecond karaoke timings automatically; if a song only has line-level or plain text, an optional **100% local offline AI model** aligns every word on your CPU and caches it permanently (`0 ms` next time).
4. **Stays completely out of your way** — mounts strictly behind desktop icons, supports drag-and-drop widget editing, lives in the tray, and auto-pauses when you launch a fullscreen game or movie.

> [!NOTE]
> **About Local AI System Load:** Because the AI word aligner (`Meta MMS-300M INT8`) runs completely locally on your CPU with zero cloud servers, aligning a **brand-new track** without karaoke timings temporarily uses **~40–80% CPU and ~400–600 MB RAM for 3–15 seconds**. Every subsequent replay loads straight from disk cache (`0 ms`, **0% AI load**). On weak laptops or during gaming, AI alignment is completely optional — online karaoke databases (Kugou, QQ, NetEase, LRCLIB) work with virtually zero CPU usage.

---

## Highlights

- **6 interactive centerpieces (click to Play/Pause):** Matte **Vinyl Record** with articulated tonearm, smoked-glass **Audio Cassette** with twin spinning reels, **Holographic CD**, liquid morphing **Audio Orb**, **Radial Spectrum**, and **Mirrored Bars**.
- **5 clean lyrics modes:** **Kinetic** large word-by-word, frameless **Code (IDE)** live-typed TypeScript, **Messenger** chat bubbles, **Karaoke** stream, and **Editorial** card — with smooth / per-word / per-line highlight modes.
- **Night-mode edge & background aesthetics:** Monochrome beat-surging **Wave-Snake**, **Contour Wave**, **Northern Lights**, **Beat Shockwaves**, **Ambilight**, and **Corner Blooms** (with independent **Brightness** & **Thickness** sliders) + **Starfield**, **Glass Rain**, **Liquid Mesh Light**, **Silk Waves**, and **Film Grain**.
- **Drag-and-drop everything:** Move, scale, toggle, or save custom widget layouts right on your desktop (`Esc` to pin cleanly back behind icons).
- **Portable & private:** Single executable (`~125 MB RAM`), keeps all data in `.plastinka/` next to the binary, zero telemetry, zero cloud API keys.

---

## Showcase

| Vinyl + Night Wave-Snake | Minimalist Code (IDE) + Audio Orb |
| :---: | :---: |
| ![Vinyl Preview](docs/media/preview-vinyl.png) | ![Code IDE Preview](docs/media/preview-code.png) |

| Retro Cassette + Messenger Bubbles | Live Drag-and-Drop Layout & Customizer |
| :---: | :---: |
| ![Cassette Preview](docs/media/preview-cassette.png) | ![Live Customization](docs/media/preview-customize.png) |

---

## Quick Start & Downloads

Grab the ready-to-install ZIP archive for your platform from [**GitHub Releases**](https://github.com/Phantic08/Plastinka/releases/latest):

| Platform | ZIP Archive | Contents |
| :--- | :--- | :--- |
| **Windows 10 / 11 (x64)** | [`Plastinka-Windows-x64.zip`](https://github.com/Phantic08/Plastinka/releases/latest) | Standalone `Plastinka.exe` + `browser-extension/` |
| **macOS 13+ (Apple Silicon)** | [`Plastinka-macOS-arm64.zip`](https://github.com/Phantic08/Plastinka/releases/latest) | Native `Plastinka.app` + `browser-extension/` |
| **Browser Bridge (Optional)** | [`Plastinka-Browser-Extension.zip`](https://github.com/Phantic08/Plastinka/releases/latest) | Unpacked MV3 extension for Chrome / Edge / Yandex / Brave |

### Windows 10 / 11
1. Download **`Plastinka-Windows-x64.zip`** from [Releases](https://github.com/Phantic08/Plastinka/releases/latest) and unzip anywhere.
2. Run **`Plastinka.exe`** — it mounts cleanly behind your desktop icons and appears in the taskbar & system tray.
3. Press **`Ctrl + Shift + A`** anytime to open Settings, or pick any of the 8 built-in themes.

### macOS 13+ (Apple Silicon)
1. Download **`Plastinka-macOS-arm64.zip`** from [Releases](https://github.com/Phantic08/Plastinka/releases/latest).
2. Move **`Plastinka.app`** to Applications and open it from the menu bar (`◉ Plastinka`).
3. Grant Screen Recording permission once so native **ScreenCaptureKit** can drive beat visuals (no BlackHole or virtual drivers needed).

### Browser Extension (Recommended)
Gives **1 ms hardware audio clock**, **native master-locked synced lyrics directly from Spotify Web & Yandex Music (0% CPU)**, exact `videoId`, and instant cover art:
1. Open `chrome://extensions` (or `browser://extensions` / `edge://extensions`).
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `browser-extension/` folder.

### Shortcuts
| Shortcut | Action |
| :--- | :--- |
| `Ctrl + Shift + A` | Open / hide Settings window |
| `Ctrl + Shift + Space` | Quick track search |
| `Ctrl + Shift + P` | Cycle visual presets |
| `Esc` | Exit widget drag-and-drop Edit Mode |

---

## Under the Hood (For Power Users & Developers)

<details>
<summary><b>Click to expand technical architecture overview</b> — or read the full <a href="docs/ARCHITECTURE.md">Technical Deep Dive (docs/ARCHITECTURE.md)</a></summary>

<br/>

- **Desktop Composition (Windows 10/11 & 24H2/25H2 Raised Desktop):** Auto-detects both classic `Progman -> 0x052C -> WorkerW` and modern Windows 11 Build `26100/26200` sibling `SHELLDLL_DefView` DirectComposition layouts, parenting `DesktopSurfaceForm` strictly behind desktop icons and above the static wallpaper. `WH_MOUSE_LL` forwards clicks on empty desktop regions without ever blocking icon selection, while `WM_SYSCOMMAND/SC_MINIMIZE` interception makes the wallpaper immune to `Win + D` and 3-finger Show Desktop swipes.
- **Zero-Reconciliation Audio Pipeline:** Shared-mode **WASAPI Loopback** (`NAudio`) on Windows and **ScreenCaptureKit** on macOS compute 24 logarithmic FFT bands (`35 Hz–14 kHz`) + spectral bass-flux kick onset, pushing flat ASCII packets (`S|bass|beat|...|b0..b23`) directly into mutable `useRef` slots that wake sleeping 60 FPS Canvas loops only while audio is active (0% idle GPU/CPU).
- **Monotonic Phase-Locked Clock (PLL):** Browser bridge (`127.0.0.1:47821`) reads DOM `<video>`/`<audio>` `currentTime` directly; `usePlaybackClock.ts` eliminates jitter via gentle `±14%` rate gliding (never jumping backwards over word boundaries) and instant snapping on seeks (`> 900 ms`).
- **5-Tier Lyrics + Local Meta MMS-300M INT8 ONNX Forced Aligner:** Queries Kugou KRC (`-150 ms` vocal-attack calibration) → QQ Music QRC → NetEase YRC/LRC → LRCLIB → Browser page text. Missing word timings are computed locally on CPU via CTC Viterbi forced alignment (`uroman` across 1,100+ languages) using **Mode A** windowed LRC refinement (`±1.5s`) and **Mode B** plain-text alignment with a `MAD > 1250 ms` Drift Sanity Guard — then cached permanently (`v13_ai_...`) for `0 ms` instant replays.
- **Privacy & Security:** 100% local execution, loopback-only bridge (`127.0.0.1`), audio PCM buffers never leave RAM, on-demand Settings WebView disposal reclaims ~150 MB RAM on hide, and the full Python aligner source is auditable right in [`src/Plastinka.Host/Scripts/align_server.py`](src/Plastinka.Host/Scripts/align_server.py).

👉 **Full engineering breakdown, diagrams & data layout:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)

</details>

---

## Build From Source

```powershell
# Windows (.NET 8 SDK + Node 20 / pnpm)
cd src/ui && pnpm install && pnpm build
cd ../.. && .\scripts\build.ps1
```

```bash
# macOS 13+ (Swift 5.9+ + Node 20 / pnpm)
./scripts/build-mac.sh
```

## License

Released under the [MIT License](LICENSE).
