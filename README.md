<div align="center">

<img src="browser-extension/icon128.png" width="84" height="84" alt="Plastinka icon" />

# Plastinka

**Live music desktop wallpaper — 8 beat-reactive visualizers (incl. 3D Spider Lily & Lotus), 10 synced lyrics modes, neon edge lighting & offline GPU AI word sync.**

<p>
  <a href="README.ru.md"><img src="https://img.shields.io/badge/🇷🇺_Русский-README-e11d48?style=for-the-badge" alt="Russian README" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Windows-x64.zip"><img src="https://img.shields.io/badge/Download-Windows_x64-10b981?style=for-the-badge" alt="Download Windows x64" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-macOS-arm64.zip"><img src="https://img.shields.io/badge/Download-macOS_arm64-0f172a?style=for-the-badge" alt="Download macOS arm64" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases/latest"><img src="https://img.shields.io/badge/All_Releases-v1.4.0-334155?style=for-the-badge" alt="Releases" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20(x64)-0078d4?style=flat-square&logo=windows11&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20Apple%20Silicon-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS" />
  <img src="https://img.shields.io/badge/Local_AI-GPU_DirectML_%2F_CUDA_%2F_CPU-f97316?style=flat-square" alt="Local GPU AI" />
  <img src="https://img.shields.io/badge/Language-EN_%2F_RU-6366f1?style=flat-square" alt="EN / RU" />
  <img src="https://img.shields.io/badge/Portable-Zero_Telemetry-22c55e?style=flat-square" alt="Portable" />
  <img src="https://img.shields.io/badge/License-MIT-64748b?style=flat-square" alt="MIT" />
</p>

<br/>

![Plastinka Live Demo](docs/media/plastinka-demo.gif)

*Full 1080p @ 30fps video with audio: [`docs/media/plastinka-promo.mp4`](docs/media/plastinka-promo.mp4)*

</div>

---

## Quick Install (3 Steps · ~2 Minutes)

No installer, no accounts, no admin rights — everything runs portably from one folder.

```mermaid
flowchart LR
    S1["1️⃣ Download & Unzip<br/>Plastinka-Windows-x64.zip"] --> S2["2️⃣ Launch App<br/>Run Plastinka.exe"]
    S2 --> S3["3️⃣ Add Extension (30s)<br/>1 ms clock + native lyrics"]
    S3 -.-> S4["⚡ Optional GPU AI<br/>Run scripts/setup-ai.ps1"]
```

| Platform | 1-Click Download | Includes |
| :--- | :--- | :--- |
| **Windows 10 / 11 (x64)** | [**`Plastinka-Windows-x64.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Windows-x64.zip) | `Plastinka.exe` + `browser-extension/` (`v1.4.0`) + `scripts/setup-ai.ps1` |
| **macOS 13+ (Apple Silicon)** | [**`Plastinka-macOS-arm64.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-macOS-arm64.zip) | Native `Plastinka.app` + `browser-extension/` (`v1.4.0`) |
| **Extension Only** | [**`Plastinka-Browser-Extension.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Browser-Extension.zip) | MV3 Bridge `v1.4.0` (Chrome / Edge / Yandex / Brave / Opera) |

### 1. Unzip & Launch
- **Windows:** Extract the ZIP into any permanent folder (e.g. `C:\Apps\Plastinka`) and double-click **`Plastinka.exe`**.
  - Press **`Ctrl + Shift + A`** (or click the tray icon / double-click `Plastinka.exe` again) to open **Settings** and switch **EN / RU**.
  - *Windows SmartScreen warning?* Click **More info → Run anyway** (open-source unsigned build).
  - *Asked for .NET 8?* Install [**.NET 8 Desktop Runtime (x64)**](https://dotnet.microsoft.com/en-us/download/dotnet/8.0) once and relaunch.
- **macOS:** Extract, move **`Plastinka.app`** to **Applications**, launch from the menu bar (`◉ Plastinka`), and grant **Screen Recording** once for native audio capture (no BlackHole needed).

### 2. Install the Browser Extension (`v1.4.0`) — Recommended
Gives **1 ms hardware audio sync**, **instant HD covers**, and **native synced lyrics** from YouTube Music, Spotify Web, Yandex Music & YouTube at **0% CPU**. *(Already inside your unzipped folder!)*

1. Open your browser's extensions page:
   - Chrome / Brave / Opera → `chrome://extensions`
   - Microsoft Edge → `edge://extensions`
   - Yandex Browser → `browser://extensions`
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and pick the **`browser-extension`** folder *(or click **Open folder** inside **Settings → Tracks**)*.
4. Play any song in a tab — the indicator in **Settings → Tracks** turns **green**.

> **Updating from an older version?** Replace the `browser-extension` folder and click the **Reload (`↻`)** icon on the extension card so it shows **`1.4.0`**.

### 3. *(Optional)* Enable Offline GPU AI Word Sync
Plastinka already fetches studio word-synced lyrics from **Apple Music (TTML)**, **Kugou**, **QQ Music**, **NetEase**, **Spotify Web / Yandex**, and **LRCLIB** with near-zero load.

To automatically align remaining line-only / plain songs word-by-word offline (`Meta MMS-300M INT8`, 1,100+ languages):

```powershell
# Run once inside your unzipped Plastinka folder (PowerShell):
.\scripts\setup-ai.ps1           # GPU accelerated (NVIDIA / AMD / Intel DX12 via DirectML)
.\scripts\setup-ai.ps1 -CpuOnly  # CPU-only fallback
```

Restart Plastinka → pick **GPU / Auto / CPU** in **Settings → Lyrics**. Every aligned track is cached forever in `.plastinka/lyrics_cache/` (`0 ms` / `0%` load on replay).

---

## What's Inside

| Category | Features |
| :--- | :--- |
| **8 Visualizers** *(click = Play/Pause)* | **3D Spider Lily (Lycoris)**, **3D Lotus** (WebGL track-adaptive sculptures), Matte **Vinyl**, **Audio Cassette**, **Holographic CD**, **Liquid Orb**, **Radial Ring**, **Mirrored Bars** |
| **10 Lyrics Modes** | **Kinetic Cursor 3D**, **Pivot 360°** *(seamless hollow display outline + 90° camera)*, **Full-Screen Scatter**, **Swiss Poster**, **Kinetic Big**, **Karaoke**, **Messenger**, **Typewriter**, **Editorial Card**, **Code (IDE)** |
| **8 Curated Themes** | `Spider Lily` · `Zen Lotus` · `Pivot 360°` · `Warm Vinyl` · `Holo Deck` · `Rainy Tape` · `Midnight IDE` · `Pure Pulse` — plus custom snapshots & automatic backup of your own setup |
| **Edge & Ambient FX** | Monochrome beat-reactive **Neon Snake** *(smooth rounded corners)*, **Contour Wave**, **Aurora**, **Beat Ripple**, **Ambilight**, **Corners** + **Rain**, **Stars**, **Liquid Orbs**, **Silk Waves**, **Dust** |
| **Multi-Monitor & Perf** | Per-monitor occlusion pause, fullscreen game auto-pause, automatic eco-FPS on secondary monitors, ~125 MB RAM idle, on-demand Settings WebView disposal |
| **Portable & Private** | All settings, caches & AI files stay inside `.plastinka/` right next to `Plastinka.exe` — zero cloud keys, zero telemetry |

---

## Showcase

| Vinyl + Edge Lighting | Code (IDE) + Liquid Orb |
| :---: | :---: |
| ![Vinyl Preview](docs/media/preview-vinyl.png) | ![Code IDE Preview](docs/media/preview-code.png) |

| Retro Cassette + Messenger | Live Drag-and-Drop Layout |
| :---: | :---: |
| ![Cassette Preview](docs/media/preview-cassette.png) | ![Live Customization](docs/media/preview-customize.png) |

---

## Shortcuts

| Shortcut | Action |
| :--- | :--- |
| **`Ctrl + Shift + A`** | Open / hide Settings window |
| **`Ctrl + Shift + P`** | Cycle through all 8 themes |
| **`Ctrl + Shift + Space`** | Quick track search |
| **`Esc`** | Exit widget drag-and-drop Edit Mode |

---

## FAQ & Troubleshooting

<details>
<summary><b>Quick fixes & common questions</b></summary>

- **How do I reopen Settings if I closed it?** Press `Ctrl + Shift + A`, click the tray icon, or double-click `Plastinka.exe` — it brings the existing window right to the front.
- **Does it work with desktop Spotify / Yandex / Telegram / VLC?** Yes, automatically via Windows SMTC + WASAPI loopback (no browser extension needed for desktop apps).
- **Lyrics slightly ahead or behind (e.g. Bluetooth headphones)?** Open **Settings → Lyrics** and nudge **Per-track sync** or **Global offset** (`+` / `−`).
- **Where are settings & cached tracks stored?** Inside `.plastinka/` next to `Plastinka.exe` (`config.json`, `lyrics_cache/`, `aligner/`). Delete the folder to reset cleanly.
- **How do I uninstall?** Quit Plastinka from the tray (disable *Start with Windows* first if enabled) and delete the folder.

</details>

<details>
<summary><b>Build from source & technical architecture</b> — see <a href="docs/ARCHITECTURE.md">docs/ARCHITECTURE.md</a></summary>

```powershell
# Windows (.NET 8 SDK + Node 20 / pnpm)
cd src/ui && pnpm install && pnpm build
cd ../.. && .\scripts\build.ps1
```

```bash
# macOS 13+ (Swift 5.9+ + Node 20 / pnpm)
./scripts/build-mac.sh
```

- **Windows 10/11 & 24H2/25H2 Raised Desktop:** Auto-detects classic `WorkerW` and sibling `SHELLDLL_DefView` DirectComposition layers; Overlay mode adds hover-reveal auto-hide taskbar.
- **Zero-lag audio pipeline:** WASAPI Loopback (`NAudio`) / macOS `ScreenCaptureKit` → 24 log FFT bands + bass-flux kick onset pushed straight into mutable `useRef` buffers.
- **Lyrics & Offline AI:** Apple TTML → Kugou KRC → QQ QRC → NetEase → LRCLIB → Native browser lyrics + optional local `Meta MMS-300M INT8` ONNX CTC Viterbi aligner (`src/Plastinka.Host/Scripts/align_server.py`).

</details>

## License

Released under the [MIT License](LICENSE).
