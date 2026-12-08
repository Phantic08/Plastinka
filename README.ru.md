<div align="center">

<img src="browser-extension/icon128.png" width="84" height="84" alt="Иконка Plastinka" />

# Plastinka

**Живые музыкальные обои для рабочего стола — 8 визуализаторов (включая 3D Ликорис и Лотос), 10 стилей текста, неоновая подсветка краёв и офлайн GPU AI-синхронизация по словам.**

<p>
  <a href="README.md"><img src="https://img.shields.io/badge/🇬🇧_English-README-2563eb?style=for-the-badge" alt="English README" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Windows-x64.zip"><img src="https://img.shields.io/badge/Скачать-Windows_x64-10b981?style=for-the-badge" alt="Скачать для Windows" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-macOS-arm64.zip"><img src="https://img.shields.io/badge/Скачать-macOS_arm64-0f172a?style=for-the-badge" alt="Скачать для macOS" /></a>
  <a href="https://github.com/Phantic08/Plastinka/releases/latest"><img src="https://img.shields.io/badge/Все_релизы-v1.4.0-334155?style=for-the-badge" alt="Все релизы" /></a>
</p>

<p>
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011%20(x64)-0078d4?style=flat-square&logo=windows11&logoColor=white" alt="Windows" />
  <img src="https://img.shields.io/badge/macOS-13%2B%20Apple%20Silicon-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS" />
  <img src="https://img.shields.io/badge/Локальный_AI-GPU_DirectML_%2F_CUDA_%2F_CPU-f97316?style=flat-square" alt="Локальный GPU AI" />
  <img src="https://img.shields.io/badge/Язык-RU_%2F_EN-6366f1?style=flat-square" alt="RU / EN" />
  <img src="https://img.shields.io/badge/Портативно-Без_телеметрии-22c55e?style=flat-square" alt="Портативно" />
  <img src="https://img.shields.io/badge/Лицензия-MIT-64748b?style=flat-square" alt="MIT" />
</p>

<br/>

![Демо Plastinka](docs/media/plastinka-demo.gif)

*Полное видео 1080p @ 30fps со звуком: [`docs/media/plastinka-promo.mp4`](docs/media/plastinka-promo.mp4)*

</div>

---

## Быстрая установка (3 шага · ~2 минуты)

Без установщика, аккаунтов и прав администратора — просто распакуй в любую папку и запусти.

```mermaid
flowchart LR
    S1["1️⃣ Скачай и распакуй<br/>Plastinka-Windows-x64.zip"] --> S2["2️⃣ Запусти<br/>Plastinka.exe"]
    S2 --> S3["3️⃣ Расширение (30 сек)<br/>Таймкод 1 мс + родные тексты"]
    S3 -.-> S4["⚡ Опционально: GPU AI<br/>scripts/setup-ai.ps1"]
```

| Платформа | Скачать в 1 клик | Что внутри |
| :--- | :--- | :--- |
| **Windows 10 / 11 (x64)** | [**`Plastinka-Windows-x64.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Windows-x64.zip) | `Plastinka.exe` + `browser-extension/` (`v1.4.0`) + `scripts/setup-ai.ps1` |
| **macOS 13+ (Apple Silicon)** | [**`Plastinka-macOS-arm64.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-macOS-arm64.zip) | Нативный `Plastinka.app` + `browser-extension/` (`v1.4.0`) |
| **Только расширение** | [**`Plastinka-Browser-Extension.zip`**](https://github.com/Phantic08/Plastinka/releases/latest/download/Plastinka-Browser-Extension.zip) | Мост MV3 `v1.4.0` (Chrome / Edge / Яндекс / Brave / Opera) |

### 1. Распакуй и запусти
- **Windows:** Распакуй ZIP в постоянную папку (например, `C:\Apps\Plastinka`) и дважды кликни **`Plastinka.exe`**.
  - Нажми **`Ctrl + Shift + A`** (или кликни по иконке в трее / повторно открой `Plastinka.exe`), чтобы открыть **Настройки** (есть переключатель **RU / EN**).
  - *Окно Windows SmartScreen?* Нажми **Подробнее → Выполнить в любом случае** (открытый исходный код без платной подписи).
  - *Попросило .NET 8?* Один раз установи [**.NET 8 Desktop Runtime (x64)**](https://dotnet.microsoft.com/en-us/download/dotnet/8.0) и запусти снова.
- **macOS:** Распакуй, перетащи **`Plastinka.app`** в **Программы**, открой из строки меню (`◉ Plastinka`) и один раз дай доступ «Запись экрана» для захвата звука (BlackHole не нужен).

### 2. Поставь расширение браузера (`v1.4.0`) — Рекомендуется
Даёт **таймкод с точностью 1 мс**, **мгновенные HD-обложки** и **родные синхронные тексты** из YouTube Music, Spotify Web, Яндекс Музыки и YouTube при **0% нагрузки на CPU**. *(Папка уже лежит внутри архива!)*

1. Открой страницу расширений в браузере:
   - Chrome / Brave / Opera → `chrome://extensions`
   - Яндекс Браузер → `browser://extensions`
   - Microsoft Edge → `edge://extensions`
2. Включи **Режим разработчика** (переключатель справа сверху).
3. Нажми **Загрузить распакованное расширение** и выбери папку **`browser-extension`** *(удобно открыть прямо из **Настройки → Треки → Открыть папку**)*.
4. Включи любой трек во вкладке — индикатор в **Настройки → Треки** станет **зелёным**.

> **Обновляешься со старой версии?** Замени папку `browser-extension` и нажми **Обновить (`↻`)** на карточке расширения, чтобы версия сменилась на **`1.4.0`**.

### 3. *(Опционально)* Включи локальный GPU AI для текстов
По умолчанию Plastinka мгновенно берёт студийные пословные тексты из **Apple Music (TTML)**, **Kugou**, **QQ Music**, **NetEase**, **Spotify Web / Яндекс Музыки** и **LRCLIB** почти без нагрузки на ПК.

Если хочешь, чтобы **офлайн-нейросеть** (`Meta MMS-300M INT8`, 1100+ языков) сама размечала по словам треки без готового караоке:

```powershell
# Выполни один раз в папке с Plastinka (PowerShell):
.\scripts\setup-ai.ps1           # На видеокарте (NVIDIA / AMD / Intel DX12 через DirectML)
.\scripts\setup-ai.ps1 -CpuOnly  # Только на процессоре (CPU)
```

Перезапусти Plastinka → выбери **GPU / Авто / CPU** в **Настройки → Текст**. Каждый размеченный трек сохраняется в `.plastinka/lyrics_cache/` навсегда (`0 мс` и `0%` нагрузки при повторах).

---

## Что внутри

| Раздел | Возможности |
| :--- | :--- |
| **8 визуализаторов** *(клик = Play/Pause)* | **Ликорис 3D**, **Лотос 3D** (живые WebGL-скульптуры под цвет обложки), матовый **Винил**, **Аудиокассета**, **CD-диск**, **Живая сфера**, **Круговой спектр**, **Полосы** |
| **10 стилей текста** | **Живой курсор 3D**, **Монтаж 360°** *(чистая полая обводка + повороты камеры)*, **По всему экрану**, **Постер**, **Крупные слова**, **Караоке**, **Мессенджер**, **Машинка**, **Карточка**, **Код (IDE)** |
| **8 готовых тем** | `Ликорис 3D` · `Лотос Дзен` · `Монтаж 360°` · `Тёплый винил` · `Голограмма` · `Ночной дождь` · `Ночной код` · `Чистый бит` + свои наборы и автобэкап твоих настроек |
| **Эффекты краёв и фона** | Однотонная **Неон-змейка** с плавными углами и ускорением под бит, **Волна по контуру**, **Северное сияние**, **Импульс**, **По периметру**, **В углах** + **Дождь**, **Звёзды**, **Жидкий свет**, **Шёлк-волны**, **Пылинки** |
| **Два монитора и оптимизация** | Пауза отдельно для каждого перекрытого монитора, автопауза в играх, авто-eco FPS на втором экране, ~125 МБ RAM в фоне, выгрузка WebView2 настроек при скрытии |
| **Портативность и приватность** | Все настройки, кэш и ИИ лежат в папке `.plastinka/` рядом с `Plastinka.exe` — без облачных ключей и телеметрии |

---

## Скриншоты

| Винил + подсветка краёв | Код (IDE) + живая сфера |
| :---: | :---: |
| ![Винил](docs/media/preview-vinyl.png) | ![Код IDE](docs/media/preview-code.png) |

| Ретро-кассета + мессенджер | Перетаскивание виджетов |
| :---: | :---: |
| ![Кассета](docs/media/preview-cassette.png) | ![Кастомизация](docs/media/preview-customize.png) |

---

## Горячие клавиши

| Клавиши | Действие |
| :--- | :--- |
| **`Ctrl + Shift + A`** | Открыть / скрыть окно Настроек |
| **`Ctrl + Shift + P`** | Переключить тему (все 8 тем по кругу) |
| **`Ctrl + Shift + Space`** | Быстрый поиск трека |
| **`Esc`** | Выйти из режима расстановки виджетов |

---

## Частые вопросы

<details>
<summary><b>Быстрые ответы и решение проблем</b></summary>

- **Как снова открыть Настройки?** Нажми `Ctrl + Shift + A`, кликни по иконке в трее или дважды запусти `Plastinka.exe` — окно сразу поднимется поверх остальных.
- **Работает ли с десктопным Spotify / Яндекс Музыкой / Telegram / VLC?** Да, автоматически через Windows SMTC и WASAPI loopback (для обычных приложений расширение браузера не требуется).
- **Текст чуть спешит или отстаёт (например, в Bluetooth-наушниках)?** В **Настройки → Текст** подвинь **Подстройку для трека** или **Общий сдвиг** (`+` / `−`).
- **Где лежат настройки и кэш треков?** В папке `.plastinka/` рядом с `Plastinka.exe` (`config.json`, `lyrics_cache/`, `aligner/`). Удали её, чтобы сбросить всё начисто.
- **Как удалить программу?** Закрой Plastinka через трей (предварительно выключи *Автозагрузку*, если включал) и просто удали папку.

</details>

<details>
<summary><b>Сборка из исходников и архитектура</b> — подробно в <a href="docs/ARCHITECTURE.ru.md">docs/ARCHITECTURE.ru.md</a></summary>

```powershell
# Windows (.NET 8 SDK + Node 20 / pnpm)
cd src/ui && pnpm install && pnpm build
cd ../.. && .\scripts\build.ps1
```

```bash
# macOS 13+ (Swift 5.9+ + Node 20 / pnpm)
./scripts/build-mac.sh
```

- **Windows 10/11 и 24H2/25H2 Raised Desktop:** автоопределение классического `WorkerW` и DirectComposition (`SHELLDLL_DefView`), скрытие панели задач по наведению в режиме Overlay.
- **Аудио без задержек:** WASAPI Loopback (`NAudio`) / macOS `ScreenCaptureKit` → 24 логарифмические полосы FFT + детектор атаки баса напрямую в `useRef` без ре-рендеров React.
- **Тексты и локальный ИИ:** Apple TTML → Kugou KRC → QQ QRC → NetEase → LRCLIB → родные тексты браузера + опциональный `Meta MMS-300M INT8` ONNX CTC Viterbi (`src/Plastinka.Host/Scripts/align_server.py`).

</details>

## Лицензия

Проект распространяется под лицензией [MIT](LICENSE).
