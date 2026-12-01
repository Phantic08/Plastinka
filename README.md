<div align="center">

<img src="browser-extension/icon128.png" width="84" height="84" alt="Plastinka icon" />

# Plastinka

**Turn your desktop into a living music studio — zero-lag beat visuals, 6 interactive centerpieces, 8 lyrics styles & GPU-accelerated offline AI word sync.**

<p>
  <a href="README.ru.md"><img src="https://img.shields.io/badge/🇷🇺_Русский-README-e11d48?style=for-the-badge" alt="Russian README" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Windows-x64.zip"><img src="https://img.shields.io/badge/Download-Windows_ZIP-10b981?style=for-the-badge" alt="Download Windows ZIP" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases/latest"><img src="https://img.shields.io/badge/All_Releases-macOS_%2B_Extension-0f172a?style=for-the-badge" alt="All Releases" /></a>
  <a href="docs/ARCHITECTURE.md"><img src="https://img.shields.io/badge/Architecture-Deep_Dive-1e293b?style=for-the-badge" alt="Architecture Deep Dive" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20(25H2)-0078d4?style=flat-square&logo=windows11&logoColor=white" alt="Windows 10/11" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20Apple%20Silicon-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS 13+" />
  <img src="https://img.shields.io/badge/Local_AI-GPU_DirectML_%2F_CUDA_%2F_CPU-f97316?style=flat-square" alt="Local GPU AI" />
  <img src="https://img.shields.io/badge/UI-RU_%2F_EN-6366f1?style=flat-square" alt="RU / EN UI" />
  <img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" />
</p>

<br/>

![Plastinka Live Demo](docs/media/plastinka-demo.gif)

*Full 1080p @ 30fps promo video with studio audio: [`docs/media/plastinka-promo.mp4`](docs/media/plastinka-promo.mp4)*

</div>

---

## Download & Easy Install (2 Minutes)

Pick your platform — everything comes in ready-to-run portable ZIP archives (no installer, no admin rights required):

| Platform | Direct 1-Click Download | What's Inside |
| :--- | :--- | :--- |
| **Windows 10 / 11 (x64)** | [**`Plastinka-Windows-x64.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Windows-x64.zip) | Standalone `Plastinka.exe` + `browser-extension/` (v1.3.0) + `scripts/setup-ai.ps1` |
| **macOS 13+ (Apple Silicon)** | [**`Plastinka-macOS-arm64.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-macOS-arm64.zip) | Native `Plastinka.app` + `browser-extension/` (v1.3.0) |
| **Browser Extension Only** | [**`Plastinka-Browser-Extension.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Browser-Extension.zip) | Standalone MV3 extension v1.3.0 for Chrome / Edge / Yandex / Brave / Opera |

*(Prefer to browse versions? Visit the [GitHub Releases page](https://github.com/Phantic08/Plastinka/releases/latest).)*

### Step 1 — Run Plastinka
- **Windows 10 / 11:** Unzip **`Plastinka-Windows-x64.zip`** into any folder and double-click **`Plastinka.exe`**. It attaches cleanly behind your desktop icons. Press **`Ctrl + Shift + A`** anytime to open Settings (supports **RU / EN**).
- **macOS 13+ (Apple Silicon):** Unzip **`Plastinka-macOS-arm64.zip`**, move **`Plastinka.app`** to Applications, launch it from the menu bar (`◉ Plastinka`), and grant Screen Recording permission once so native **ScreenCaptureKit** powers the audio visualizer (no BlackHole needed).

### Step 2 — Install the Browser Extension (`v1.3.0`) — Highly Recommended!

> [!IMPORTANT]
> **Why you shouldn't skip the Browser Extension:**
> Windows/macOS media APIs only report rough playback timestamps (~1–2s lag on web players). The **Plastinka Browser Bridge** fixes this completely at **0% CPU overhead**:
> - **1 ms hardware `<audio>` / `<video>` clock** — zero drift on YouTube Music, Spotify Web, Yandex Music, SoundCloud & VK.
> - **Native master-synced lyrics directly from Spotify Web & Yandex Music** — exact studio timing without guessing.
> - **Instant high-res album covers & exact `videoId` detection** — even when tracks skip rapidly.

**How to install in 30 seconds** *(the `browser-extension/` folder is already included in the ZIP!)*:
1. Open your browser's extensions page:
   - Chrome / Brave / Opera: **`chrome://extensions`**
   - Microsoft Edge: **`edge://extensions`**
   - Yandex Browser: **`browser://extensions`**
2. Toggle **Developer mode** (top-right corner).
3. Click **Load unpacked** and select the **`browser-extension/`** folder *(tip: click **Open folder** directly inside **Plastinka Settings → Tracks**!)*.
4. Play any song in a browser tab — the status dot in **Settings → Tracks** turns green immediately. *(Updating from v1.2? Replace the folder and click the reload icon on the extension card so it shows **`1.3.0`**.)*

### Step 3 — Optional: Enable GPU-Accelerated Local AI Word Sync
By default, Plastinka fetches studio word-by-word karaoke timings from **Apple Music (TTML)**, **Kugou (KRC)**, **QQ Music (QRC)**, **NetEase**, and **LRCLIB** with virtually zero CPU usage.

If you also want **100% offline AI word-by-word alignment** (`Meta MMS-300M INT8`, 1,100+ languages) for songs that only have plain or line-level lyrics:
1. Open PowerShell in the unzipped Plastinka folder and run:
   ```powershell
   .\scripts\setup-ai.ps1           # GPU mode (NVIDIA / AMD / Intel DX12 via DirectML — recommended)
   # or:
   .\scripts\setup-ai.ps1 -CpuOnly  # CPU-only fallback
   ```
2. Restart Plastinka and choose **GPU / Auto / CPU** anytime in **Settings → Lyrics**.

> [!NOTE]
> **GPU vs CPU Performance & System Load:**
> - **GPU (`DirectML` on NVIDIA / AMD / Intel DX12, `CUDA`, `CoreML`):** Automatically selects your discrete GPU on hybrid laptops (`~1.5s` per 12s audio chunk on an NVIDIA MX150 — **2.4× faster than CPU** with minimal CPU load).
> - **CPU fallback:** Uses `~40–80%` CPU for `3–15 seconds` when aligning a **brand-new track** without karaoke timings.
> - **Permanent Disk Cache:** Every aligned song is cached permanently — all future replays load in **`0 ms` with `0%` AI load**. You can toggle Local AI off anytime in **Settings → Lyrics**.

---

## How It Works

```mermaid
flowchart LR
    A["🎵 Any Music App<br/>YT Music · Spotify · Yandex · Local"] --> B["🔊 System Audio Tap<br/>16 ms FFT + Beat Detection"]
    A --> C["⏱️ 1 ms Hardware Sync<br/>Browser Extension + SMTC"]
    C --> D["🧠 Word-Synced Lyrics<br/>Apple TTML · Karaoke DBs · GPU AI"]
    B --> E["🖥️ Live Desktop Layer<br/>Behind Icons · Hover Taskbar · Game Pause"]
    D --> E
```

1. **Works with whatever is already playing** — YouTube Music, Spotify, Yandex Music, SoundCloud, Telegram, VLC, or local MP3/FLAC files. No logins or accounts.
2. **Reacts to every kick and vocal in `16 ms`** — reads your system audio stream directly into 24 logarithmic FFT bands driving vinyl thumps, shockwaves, and edge lighting.
3. **Highlights lyrics word by word without drift** — prioritizes Apple Music TTML & native browser lyrics, reconciles master intro offsets automatically, and optionally aligns remaining tracks offline on your GPU.
4. **Stays out of your way** — mounts behind desktop icons (or Overlay mode with smart **hover-reveal auto-hide taskbar**), lets you drag widgets live (`Esc` exits instantly without reloading), and auto-pauses in fullscreen games.

---

## Highlights

- **6 interactive centerpieces (click to Play/Pause):** Matte **Vinyl Record** with articulated tonearm, smoked-glass **Audio Cassette** with twin spinning reels, **Holographic CD**, liquid morphing **Audio Orb**, **Radial Spectrum**, and **Mirrored Bars**.
- **8 synced lyrics modes:** **Kinetic Big**, **Swiss Poster**, **Full-Screen Scatter** *(Beta — words appear across the monitor keeping the center clear)*, **Typewriter**, **Messenger** chat bubbles, **Karaoke** scrolling list, **Editorial Card**, and frameless **Code (IDE)** TypeScript — all sharing one zero-jump playback clock with smooth / per-word / per-line highlight options.
- **Native 2-column Settings & `RU / EN` switcher:** Clean monochrome layout with instant live preview, 8 built-in themes, custom preset snapshots, and per-track sync nudge.
- **Night-mode edge & background aesthetics:** Beat-surging **Wave-Snake**, **Contour Wave**, **Northern Lights**, **Beat Ripple**, **Ambilight**, and **Corners** (independent **Brightness** & **Thickness** sliders) + **Starfield**, **Glass Rain**, **Liquid Orbs**, **Silk Waves**, and **Film Grain**.
- **Smart Overlay & Auto-Hide Taskbar:** Switch between **Behind desktop icons** and **Overlay** mode with instant hover-reveal taskbar (appears immediately when your mouse touches the bottom edge, respects Start Menu & popups).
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

## Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + Shift + A` | Open / hide Settings window |
| `Ctrl + Shift + Space` | Quick track search |
| `Ctrl + Shift + P` | Cycle visual presets |
| `Esc` | Exit widget drag-and-drop Edit Mode (returns instantly to Settings) |

---

## Under the Hood (For Power Users & Developers)

<details>
<summary><b>Click to expand technical architecture overview</b> — or read the full <a href="docs/ARCHITECTURE.md">Technical Deep Dive (docs/ARCHITECTURE.md)</a></summary>

<br/>

- **Desktop Composition (Windows 10/11 & 24H2/25H2 Raised Desktop):** Auto-detects both classic `Progman -> 0x052C -> WorkerW` and modern Windows 11 Build `26100/26200` sibling `SHELLDLL_DefView` DirectComposition layouts, parenting `DesktopSurfaceForm` strictly behind desktop icons and above the static wallpaper without tearing down WebView2 on Edit Mode exit. `TaskbarAutoHideManager` provides instant hover-reveal taskbar hiding in Overlay mode while safely restoring `Shell_TrayWnd` on exit.
- **Zero-Reconciliation Audio Pipeline:** Shared-mode **WASAPI Loopback** (`NAudio`) on Windows and **ScreenCaptureKit** on macOS compute 24 logarithmic FFT bands (`35 Hz–14 kHz`) + spectral bass-flux kick onset, pushing flat ASCII packets (`s|bass|beat|...|b0..b23`) directly into mutable `useRef` slots that wake sleeping Canvas loops only while audio is active (0% idle GPU/CPU).
- **Monotonic Phase-Locked Clock (PLL):** Browser bridge (`127.0.0.1:47821`) hooks `<video>`, `<audio>`, and JS `new Audio(...)` elements directly; `usePlaybackClock.ts` eliminates jitter via gentle `±14%` rate gliding (never jumping backwards over word boundaries or mode switches) and instant snapping on seeks (`> 900 ms`).
- **Multi-Tier Master-Reconciled Lyrics + GPU Meta MMS-300M INT8 ONNX Aligner:** Queries Apple Music TTML → Kugou KRC → QQ Music QRC → NetEase YRC/LRC → LRCLIB → Browser native synced lyrics, automatically reconciling Chinese-master intro-silence offsets against exact-duration LRCLIB (`ReconcileMasterIntroOffset`). Missing word timings run locally via `onnxruntime-directml` (auto-selecting the highest-VRAM discrete DXGI adapter on hybrid laptops), `CUDA`, `CoreML`, or CPU CTC Viterbi forced alignment (`uroman` across 1,100+ languages), then cache permanently for `0 ms` instant replays.
- **Privacy & Security:** 100% local execution, loopback-only bridge (`127.0.0.1`), audio PCM buffers never leave RAM, on-demand Settings WebView disposal reclaims ~150 MB RAM on hide, and the full Python aligner source is auditable in [`src/Plastinka.Host/Scripts/align_server.py`](src/Plastinka.Host/Scripts/align_server.py).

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
