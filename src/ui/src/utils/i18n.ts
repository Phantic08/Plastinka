import type { LyricsStyle, MonitorInfo, UiLanguage } from '../types/aura';

export function resolveLang(lang?: string | null): UiLanguage {
  return lang === 'en' ? 'en' : 'ru';
}

const RU = {
  hideToTray: 'В трей',
  quit: 'Выход',
  arrangeWidgets: 'Двигать виджеты',
  done: 'Готово',
  reset: 'Сбросить',
  resetPositions: 'Сбросить позиции',
  save: 'Сохранить',
  find: 'Найти',
  on: 'Вкл',
  off: 'Выкл',
  languageAria: 'Язык',

  // Now Playing
  nothingPlaying: 'Ничего не играет',
  startAnyPlayer: 'Включи Spotify, YT Music или браузер',
  autoCaptureHint: 'Подхватится автоматически',
  waitingForTrack: 'Ожидание трека',
  noTrackUpper: 'НЕТ ТРЕКА',
  playerDefault: 'Плеер',
  builtinPlayer: 'Встроенный плеер',
  autoActivePlayer: 'Авто (активный плеер)',
  autoAnyPlayer: 'Автоматически (любой активный плеер)',
  lyricsSearching: 'Поиск текста...',
  noLyrics: 'Без текста',
  prevTrack: 'Предыдущий',
  nextTrack: 'Следующий',
  play: 'Воспроизвести',
  resume: 'Продолжить',
  pause: 'Пауза',
  clickToPause: 'Нажми — пауза',
  clickToPlay: 'Нажми — воспроизвести',
  shuffle: 'Перемешать',
  repeat: 'Повтор',
  refreshMedia: 'Обновить плеер и текст',
  pinFavorite: 'Добавить в избранное',
  inFavorites: 'В избранном',
  searchTrack: 'Поиск трека',
  settings: 'Настройки',
  lyricsLabel: 'Текст',
  statusPlaying: 'Играет',
  statusPaused: 'Пауза',
  statusStopped: 'Стоп',
  nowSpinning: 'СЕЙЧАС ИГРАЕТ',

  // Settings Tabs
  tabStyle: 'Стиль',
  tabLyrics: 'Текст',
  tabWidgets: 'Виджеты',
  tabTracks: 'Треки',
  tabSystem: 'Экран',
  systemSection: 'Система',

  // Themes & Presets
  themesSection: 'Темы оформления',
  mySettings: 'Мои настройки',
  restore: 'Вернуть',
  presetNamePlaceholder: 'Название своего набора...',
  presetDefaultName: 'Набор',
  updatePresetTitle: 'Обновить этот набор',
  deleteTitle: 'Удалить',

  // Colors
  accentSection: 'Основной цвет',
  accentWindows: 'Windows',
  accentCustom: 'Свой',
  accentCover: 'Из обложки',
  vinylCenterSection: 'Центр пластинки',
  vinylAccent: 'Основной',
  vinylWindows: 'Из Windows',
  vinylCustom: 'Свой цвет',
  vinylCover: 'Из обложки',
  vinylShowCover: 'Обложка в центре пластинки',

  // Background
  bgSection: 'Фон рабочего стола',
  bgCarbon: 'Тёмный',
  bgAura: 'Размытая обложка',
  bgObsidian: 'Чёрный',
  bgCustom: 'Свой файл / видео',
  bgAtmosphere: 'Атмосфера на фоне',
  bgFxNone: 'Выкл',
  bgFxDust: 'Пылинки',
  bgFxStars: 'Звёзды',
  bgFxRain: 'Дождь',
  bgFxOrbs: 'Жидкий свет',
  bgFxWaves: 'Шёлк-волны',
  bgTexture: 'Текстура фона',
  bgPatNone: 'Чистый',
  bgPatDots: 'Точки',
  bgPatGrid: 'Сетка',
  bgPatNoise: 'Плёнка',
  bgPatVignette: 'Виньетка',
  bgDim: 'Затемнение фона',
  bgBlur: 'Размытие фона',

  // Edge Glow
  edgeGlowTitle: 'Подсветка по краям',
  edgeGlowSub: 'Реагирует на ритм и басы музыки',
  glowSnake: 'Неон-змейка',
  glowContour: 'Волна по контуру',
  glowAurora: 'Северное сияние',
  glowRipple: 'Импульс от бита',
  glowAmbilight: 'По периметру',
  glowCorners: 'В углах',
  glowBrightness: 'Яркость подсветки',
  glowThickness: 'Толщина / размер',

  // Lyrics Tab
  showLyrics: 'Показывать текст песен',
  lyricsStyleSection: 'Стиль отображения текста',
  lyricsHighlightSection: 'Подсветка слов',
  wordSmooth: 'Плавно',
  wordByWord: 'По словам',
  wordByLine: 'По строкам',
  lyricsSizeLabel: 'Размер текста',
  lyricsFullScreenTitle: 'Текст на весь экран',
  lyricsFullScreenSub: 'Прозрачный слой на весь монитор (иконки и плеер остаются кликабельными)',
  aiAlignTitle: 'Локальный ИИ для пословной синхронизации',
  aiAlignSub: 'Работает на видеокарте (DirectML / CUDA) или CPU 1–10 сек на новый трек, затем 0% нагрузки из кэша.',
  aiDeviceTitle: 'Устройство для ИИ',
  aiDeviceSub: 'Видеокарта быстрее и почти не грузит процессор (при отсутствии GPU — авто-CPU)',
  aiDevGpu: 'GPU',
  aiDevAuto: 'Авто',
  aiDevCpu: 'CPU',
  extSection: 'Расширение браузера (рекомендуется)',
  extTitleConnected: 'Расширение подключено',
  extTitleIdle: 'Установи расширение браузера',
  extSubConnected: 'Активен 1 мс таймкод и захват родных синхронных текстов без нагрузки на CPU.',
  extSubIdle: 'Даёт 1 мс таймкод, мгновенные обложки и родные тексты для YT Music, Spotify Web и Яндекс Музыки.',
  extInstallHint: 'chrome://extensions → Режим разработчика → Загрузить распакованное расширение → папка browser-extension',
  extOpenFolder: 'Открыть папку',
  trackSyncTitle: 'Подстройка для этого трека',
  trackSyncHint: 'Отстаёт → жми «+» · Спешит → жми «−» (запоминается для трека)',
  globalSyncTitle: 'Общий сдвиг (все треки / Bluetooth)',
  scatterHint: 'Слова появляются по всему экрану в такт, оставляя центр с пластинкой свободным.',
  pageSubStyle: 'Темы, цвета и фон рабочего стола',
  pageSubLyrics: 'Формат отображения текста, размер и точная синхронизация',
  pageSubWidgets: 'Визуализатор, подсветка краёв и настройка отдельных виджетов',
  pageSubTracks: 'Расширение браузера и активный источник музыки',
  pageSubSystem: 'Мониторы, слой обоев, панель задач и производительность',
  secUnit: 'с',
  msUnit: 'мс',

  // Lyrics Styles
  lyricsStyles: {
    editorial: { name: 'Карточка', short: 'Карточка', desc: 'Аккуратная строка по центру' },
    kinetic: { name: 'Крупные слова', short: 'Крупно', desc: 'Крупный живой типографский текст' },
    karaoke: { name: 'Караоке', short: 'Караоке', desc: 'Прокручиваемый список как в Apple Music' },
    chat: { name: 'Мессенджер', short: 'Чат', desc: 'Строки приходят как сообщения в чате' },
    code: { name: 'Код (IDE)', short: 'Код', desc: 'Текст в стиле редактора TypeScript' },
    poster: { name: 'Постер', short: 'Постер', desc: 'Журнальная вёрстка с акцентом и счётчиком' },
    cursor: { name: 'Живой курсор', short: 'Курсор', desc: 'Прозрачная 3D-печать в цветах обложки со следящей камерой' },
    depth: { name: 'Монтаж 360°', short: 'Монтаж', desc: 'Повороты камеры 90°, плашки и удары слов в бит' },
    typewriter: { name: 'Машинка', short: 'Машинка', desc: 'Печать по буквам в такт с курсором' },
    scatter: { name: 'По всему экрану', short: 'Весь экран', desc: 'Слова разлетаются по всему монитору' },
    off: { name: 'Скрыт', short: 'Скрыт', desc: 'Не показывать текст' },
  } as Record<LyricsStyle, { name: string; short: string; desc: string }>,

  // Widgets Tab
  pickWidget: 'Настройка виджетов',
  widgetVisualizer: 'Визуализатор',
  widgetPlayer: 'Плеер',
  widgetLyrics: 'Текст',
  widgetTrackDock: 'Список треков',
  widgetClock: 'Часы',
  widgetVuMeter: 'Уровень звука',
  widgetWeather: 'Погода',
  widgetSysStats: 'Нагрузка ПК',
  showVisualizer: 'Показывать визуализатор',
  visVinyl: 'Пластинка',
  visCassette: 'Кассета',
  visCd: 'CD-диск',
  visOrb: 'Живая сфера',
  visRadial: 'Круговой спектр',
  visBars: 'Полосы',
  visLily: 'Лотос 3D',
  visLycoris: 'Ликорис 3D',
  visHide: 'Скрыть',
  showPlayer: 'Показывать плеер',
  playerCompact: 'Компактный',
  playerBar: 'Полоска',
  playerFull: 'Большой',
  showTrackDock: 'Показывать список треков',
  showClock: 'Показывать часы',
  clockLarge: 'Большие',
  clockMinimal: 'Компактные',
  showVuMeter: 'Показывать уровень звука',
  vuMeterSub: 'Полосы низких, средних и высоких частот',
  vuAudio: 'Звук',
  vuLow: 'Низ',
  vuMid: 'Сред',
  vuHigh: 'Выс',
  showWeather: 'Показывать погоду',
  showSysStats: 'Показывать нагрузку ПК',
  widgetScale: 'Размер виджета',
  widgetOpacity: 'Прозрачность',
  audioSensitivity: 'Чувствительность к звуку',

  // Tracks Tab & Quick Dock
  audioSource: 'Источник музыки',
  noActivePlayersHint: 'Включи музыку в Spotify, YT Music или браузере — плеер появится здесь автоматически.',
  addMp3: '+ MP3',
  addLocalAudio: 'Добавить MP3 / FLAC с ПК',
  searchMusic: 'Поиск музыки',
  dockPinned: 'Избранное',
  dockRecent: 'История',
  dockFindAdd: 'Найти и добавить трек',
  dockEmptyPinned: 'Список пуст. Нажми +, чтобы добавить треки, или сохрани текущий в плеере.',
  dockEmptyRecent: 'Включи музыку в любом плеере — история появится сама.',
  unknownArtist: 'Неизвестный артист',

  // System / Monitors Tab
  monitorsSection: 'Мониторы',
  monitorsAll: 'На всех мониторах',
  monitorsPrimary: 'Только основной монитор',
  primarySuffix: '(Основной)',
  displayModeSection: 'Режим отображения',
  modeWallpaper: 'Живые обои (за иконками)',
  modeOverlay: 'Поверх обоев (позади окон)',
  autoHideTaskbar: 'Скрывать панель задач',
  autoHideTaskbarSub: 'Появляется сразу при наведении мыши к нижнему краю экрана',
  pauseWallpaper: 'Пауза живых обоев',
  pauseWallpaperSub: 'Временно остановить анимацию на рабочем столе',
  ecoFps: 'Экономия ресурсов (30 FPS)',
  ecoFpsSub: 'Снижает нагрузку на процессор и видеокарту',
  autoPauseFs: 'Пауза в играх и полном экране',
  autoPauseFsSub: 'Отключает рендер, пока открыто полноэкранное окно',
  autoStartWin: 'Автозагрузка с Windows',

  // Edit Mode & Drawer & Spotlight & StatusWidgets
  editBannerText: 'Перетаскивай виджеты, тяни за уголок для размера или жми × чтобы скрыть',
  shrinkWidget: 'Уменьшить',
  enlargeWidget: 'Увеличить',
  hideWidget: 'Убрать виджет',
  dragResize: 'Потяни, чтобы изменить размер',
  showPanel: 'Панель',
  hidePanel: 'Скрыть панель',
  drawerTitle: 'Панель виджетов',
  drawerSub: 'Перенеси влево/вправо или сверни',
  movePanelLeft: 'Перенести панель влево',
  movePanelRight: 'Перенести панель вправо',
  collapsePanel: 'Свернуть панель',
  pinToDesktop: 'Закрепить на рабочем столе',
  weatherLoading: 'Погода загружается...',
  monitorWord: 'Монитор',
  gbUnit: 'ГБ',
  spotlightPlaceholder: 'Название трека или ссылка (YouTube Music / Spotify / Яндекс)...',
  spotlightPinnedLink: 'Закреплённая ссылка',
  spotlightPinAndPlay: 'Закрепить и включить',
  spotlightNoYtDlp: 'yt-dlp не найден — ссылки откроются в браузере',
  spotlightSearching: 'Ищем треки в YouTube Music...',
  spotlightEmpty: 'Введи название песни и нажми Enter — можно включить сразу или добавить в избранное',
  spotlightPlayNow: 'Играть',
  spotlightOpenYt: 'Открыть в YT Music',

  // Built-in presets localization
  presets: {
    'crimson-lycoris': { name: 'Ликорис 3D', badge: 'Цветок' },
    'zen-lotus': { name: 'Лотос Дзен', badge: 'Лотос' },
    'kinetic-stage': { name: 'Монтаж 360°', badge: 'Неон' },
    'vinyl-studio': { name: 'Тёплый винил', badge: 'Классика' },
    'karaoke-deck': { name: 'Голограмма', badge: 'CD' },
    'lofi-night': { name: 'Ночной дождь', badge: 'Кассета' },
    'code-ide': { name: 'Ночной код', badge: 'IDE' },
    'neon-pulse': { name: 'Чистый бит', badge: 'Минимал' },
  } as Record<string, { name: string; badge: string }>,
};

type LocaleDict = typeof RU;

const EN: LocaleDict = {
  hideToTray: 'To tray',
  quit: 'Quit',
  arrangeWidgets: 'Arrange widgets',
  done: 'Done',
  reset: 'Reset',
  resetPositions: 'Reset layout',
  save: 'Save',
  find: 'Search',
  on: 'On',
  off: 'Off',
  languageAria: 'Language',

  // Now Playing
  nothingPlaying: 'Nothing playing',
  startAnyPlayer: 'Play Spotify, YT Music, or browser audio',
  autoCaptureHint: 'Detects automatically',
  waitingForTrack: 'Waiting for music',
  noTrackUpper: 'NO TRACK',
  playerDefault: 'Player',
  builtinPlayer: 'Built-in player',
  autoActivePlayer: 'Auto (active player)',
  autoAnyPlayer: 'Automatic (any active player)',
  lyricsSearching: 'Finding lyrics...',
  noLyrics: 'No lyrics',
  prevTrack: 'Previous',
  nextTrack: 'Next',
  play: 'Play',
  resume: 'Resume',
  pause: 'Pause',
  clickToPause: 'Click to pause',
  clickToPlay: 'Click to play',
  shuffle: 'Shuffle',
  repeat: 'Repeat',
  refreshMedia: 'Refresh player & lyrics',
  pinFavorite: 'Pin to favorites',
  inFavorites: 'Pinned',
  searchTrack: 'Search track',
  settings: 'Settings',
  lyricsLabel: 'Lyrics',
  statusPlaying: 'Playing',
  statusPaused: 'Paused',
  statusStopped: 'Stopped',
  nowSpinning: 'NOW SPINNING',

  // Settings Tabs
  tabStyle: 'Style',
  tabLyrics: 'Lyrics',
  tabWidgets: 'Widgets',
  tabTracks: 'Tracks',
  tabSystem: 'Display',
  systemSection: 'System',

  // Themes & Presets
  themesSection: 'Themes',
  mySettings: 'My settings',
  restore: 'Restore',
  presetNamePlaceholder: 'Name your preset...',
  presetDefaultName: 'Preset',
  updatePresetTitle: 'Update preset',
  deleteTitle: 'Delete',

  // Colors
  accentSection: 'Accent color',
  accentWindows: 'Windows',
  accentCustom: 'Custom',
  accentCover: 'Album art',
  vinylCenterSection: 'Vinyl label color',
  vinylAccent: 'Accent',
  vinylWindows: 'Windows',
  vinylCustom: 'Custom',
  vinylCover: 'Album art',
  vinylShowCover: 'Show album cover on vinyl center',

  // Background
  bgSection: 'Desktop background',
  bgCarbon: 'Carbon',
  bgAura: 'Blurred cover',
  bgObsidian: 'Pure black',
  bgCustom: 'Custom image / video',
  bgAtmosphere: 'Ambient effects',
  bgFxNone: 'Off',
  bgFxDust: 'Dust',
  bgFxStars: 'Stars',
  bgFxRain: 'Rain',
  bgFxOrbs: 'Liquid orbs',
  bgFxWaves: 'Silk waves',
  bgTexture: 'Surface texture',
  bgPatNone: 'Clean',
  bgPatDots: 'Dots',
  bgPatGrid: 'Grid',
  bgPatNoise: 'Film grain',
  bgPatVignette: 'Vignette',
  bgDim: 'Background dim',
  bgBlur: 'Background blur',

  // Edge Glow
  edgeGlowTitle: 'Edge lighting',
  edgeGlowSub: 'Reacts live to rhythm & bass',
  glowSnake: 'Neon snake',
  glowContour: 'Contour wave',
  glowAurora: 'Aurora',
  glowRipple: 'Beat ripple',
  glowAmbilight: 'Ambilight',
  glowCorners: 'Corners',
  glowBrightness: 'Glow intensity',
  glowThickness: 'Thickness / reach',

  // Lyrics Tab
  showLyrics: 'Show lyrics',
  lyricsStyleSection: 'Lyrics display style',
  lyricsHighlightSection: 'Word highlighting',
  wordSmooth: 'Smooth',
  wordByWord: 'Per word',
  wordByLine: 'Per line',
  lyricsSizeLabel: 'Lyrics scale',
  lyricsFullScreenTitle: 'Full-screen lyrics',
  lyricsFullScreenSub: 'Transparent layer across the whole monitor (desktop icons & player stay clickable)',
  aiAlignTitle: 'Local AI word alignment',
  aiAlignSub: 'Runs on GPU (DirectML / CUDA) or CPU for 1–10s on new tracks, then 0% load from cache.',
  aiDeviceTitle: 'AI compute device',
  aiDeviceSub: 'GPU is faster and keeps CPU load minimal (auto-falls back to CPU if unavailable)',
  aiDevGpu: 'GPU',
  aiDevAuto: 'Auto',
  aiDevCpu: 'CPU',
  extSection: 'Browser extension (recommended)',
  extTitleConnected: 'Browser extension connected',
  extTitleIdle: 'Install the browser extension',
  extSubConnected: '1 ms hardware clock & native synced lyrics active with 0% CPU overhead.',
  extSubIdle: 'Unlocks 1 ms clock, instant covers & native synced lyrics for YT Music, Spotify Web & Yandex Music.',
  extInstallHint: 'chrome://extensions → Developer mode → Load unpacked → select browser-extension',
  extOpenFolder: 'Open folder',
  trackSyncTitle: 'Per-track sync nudge',
  trackSyncHint: 'Behind → press “+” · Ahead → press “−” (saved for this song)',
  globalSyncTitle: 'Global offset (all tracks / Bluetooth)',
  scatterHint: 'Words appear across the whole screen on beat while keeping the center vinyl clear.',
  pageSubStyle: 'Themes, accent color, and desktop background',
  pageSubLyrics: 'Lyrics presentation, scale, and playback sync',
  pageSubWidgets: 'Visualizer, edge glow, and individual widget settings',
  pageSubTracks: 'Browser extension bridge and active audio source',
  pageSubSystem: 'Displays, desktop layer, taskbar auto-hide, and performance',
  secUnit: 's',
  msUnit: 'ms',

  // Lyrics Styles
  lyricsStyles: {
    editorial: { name: 'Card', short: 'Card', desc: 'Clean centered studio line' },
    kinetic: { name: 'Kinetic Big', short: 'Big', desc: 'Bold live editorial typography' },
    karaoke: { name: 'Karaoke', short: 'Karaoke', desc: 'Apple Music style scrolling list' },
    chat: { name: 'Messenger', short: 'Chat', desc: 'Lines arrive as live chat bubbles' },
    code: { name: 'Code (IDE)', short: 'Code', desc: 'Minimal TypeScript editor aesthetic' },
    poster: { name: 'Swiss Poster', short: 'Poster', desc: 'Magazine bar with line index & contrast' },
    cursor: { name: 'Kinetic Cursor', short: 'Cursor', desc: 'Transparent 3D live typing matched to album colors' },
    depth: { name: 'Pivot 360°', short: 'Pivot 360°', desc: '90° rotating camera, poster lockups & beat punch' },
    typewriter: { name: 'Typewriter', short: 'Type', desc: 'Live character-by-character typing' },
    scatter: { name: 'Full-Screen Scatter', short: 'Full Screen', desc: 'Words pop playfully across the whole screen' },
    off: { name: 'Hidden', short: 'Off', desc: 'Hide lyrics' },
  },

  // Widgets Tab
  pickWidget: 'Widgets',
  widgetVisualizer: 'Visualizer',
  widgetPlayer: 'Player',
  widgetLyrics: 'Lyrics',
  widgetTrackDock: 'Track list',
  widgetClock: 'Clock',
  widgetVuMeter: 'VU meter',
  widgetWeather: 'Weather',
  widgetSysStats: 'PC stats',
  showVisualizer: 'Show visualizer',
  visVinyl: 'Vinyl record',
  visCassette: 'Cassette',
  visCd: 'Holographic CD',
  visOrb: 'Liquid orb',
  visRadial: 'Radial ring',
  visBars: 'Bars',
  visLily: '3D Lotus',
  visLycoris: '3D Spider Lily',
  visHide: 'Hide',
  showPlayer: 'Show desktop player',
  playerCompact: 'Compact',
  playerBar: 'Slim bar',
  playerFull: 'Large',
  showTrackDock: 'Show track list',
  showClock: 'Show clock & date',
  clockLarge: 'Large',
  clockMinimal: 'Compact',
  showVuMeter: 'Show audio level meter',
  vuMeterSub: 'Low, mid, and high frequency bars',
  vuAudio: 'Audio',
  vuLow: 'Low',
  vuMid: 'Mid',
  vuHigh: 'High',
  showWeather: 'Show weather',
  showSysStats: 'Show PC load stats',
  widgetScale: 'Widget scale',
  widgetOpacity: 'Opacity',
  audioSensitivity: 'Audio reactivity',

  // Tracks Tab & Quick Dock
  audioSource: 'Audio source',
  noActivePlayersHint: 'Play music in Spotify, YT Music, or a browser tab — active players appear here automatically.',
  addMp3: '+ MP3',
  addLocalAudio: 'Add local MP3 / FLAC',
  searchMusic: 'Search music',
  dockPinned: 'Favorites',
  dockRecent: 'Recent',
  dockFindAdd: 'Find & add track',
  dockEmptyPinned: 'List is empty. Click + to add tracks or pin the current song in the player.',
  dockEmptyRecent: 'Play music in any player — recent tracks appear here automatically.',
  unknownArtist: 'Unknown artist',

  // System / Monitors Tab
  monitorsSection: 'Displays',
  monitorsAll: 'All monitors',
  monitorsPrimary: 'Primary monitor only',
  primarySuffix: '(Primary)',
  displayModeSection: 'Desktop layer mode',
  modeWallpaper: 'Live wallpaper (behind icons)',
  modeOverlay: 'Overlay (above wallpaper, behind windows)',
  autoHideTaskbar: 'Auto-hide taskbar',
  autoHideTaskbarSub: 'Reveals instantly when hovering the bottom edge of the screen',
  pauseWallpaper: 'Pause live wallpaper',
  pauseWallpaperSub: 'Temporarily freeze desktop animation',
  ecoFps: 'Eco mode (30 FPS)',
  ecoFpsSub: 'Reduces CPU and GPU power draw',
  autoPauseFs: 'Pause in fullscreen & games',
  autoPauseFsSub: 'Stops rendering while a fullscreen app is open',
  autoStartWin: 'Start with Windows',

  // Edit Mode & Drawer & Spotlight & StatusWidgets
  editBannerText: 'Drag widgets anywhere, resize from corners, or click × to hide',
  shrinkWidget: 'Shrink',
  enlargeWidget: 'Enlarge',
  hideWidget: 'Hide widget',
  dragResize: 'Drag to resize',
  showPanel: 'Panel',
  hidePanel: 'Hide panel',
  drawerTitle: 'Widget panel',
  drawerSub: 'Snap left/right or collapse',
  movePanelLeft: 'Snap panel left',
  movePanelRight: 'Snap panel right',
  collapsePanel: 'Collapse panel',
  pinToDesktop: 'Pin to desktop',
  weatherLoading: 'Loading weather...',
  monitorWord: 'Display',
  gbUnit: 'GB',
  spotlightPlaceholder: 'Track name or URL (YouTube Music / Spotify / Yandex)...',
  spotlightPinnedLink: 'Pinned link',
  spotlightPinAndPlay: 'Pin & play',
  spotlightNoYtDlp: 'yt-dlp missing — links open in browser',
  spotlightSearching: 'Searching YouTube Music...',
  spotlightEmpty: 'Type a song title and press Enter to play immediately or pin it',
  spotlightPlayNow: 'Play',
  spotlightOpenYt: 'Open in YT Music',

  // Built-in presets localization
  presets: {
    'crimson-lycoris': { name: 'Spider Lily', badge: '3D Flower' },
    'zen-lotus': { name: 'Zen Lotus', badge: 'Lotus' },
    'kinetic-stage': { name: 'Pivot 360°', badge: 'Neon' },
    'vinyl-studio': { name: 'Warm Vinyl', badge: 'Classic' },
    'karaoke-deck': { name: 'Holo Deck', badge: 'CD' },
    'lofi-night': { name: 'Rainy Tape', badge: 'Lo-Fi' },
    'code-ide': { name: 'Midnight IDE', badge: 'Code' },
    'neon-pulse': { name: 'Pure Pulse', badge: 'Minimal' },
  },
};

const STRINGS: Record<UiLanguage, LocaleDict> = { ru: RU, en: EN };

export function getLocale(lang?: string | null): LocaleDict {
  return STRINGS[resolveLang(lang)];
}

/**
 * Localizes lyrics provider/source strings live (works for both canonical English tokens
 * and previously cached Russian disk entries when toggling RU ↔ EN).
 */
export function formatLyricsSource(raw?: string | null, lang?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const isEn = resolveLang(lang) === 'en';
  let out = s;

  if (isEn) {
    out = out
      .replace(/\(пословно\)/gi, '(word-sync)')
      .replace(/\(родные\)/gi, '(native)')
      .replace(/\(без таймкодов\)/gi, '(unsynced)')
      .replace(/\(обновляется\.\.\.\)/gi, '(updating...)')
      .replace(/\(субтитры\)/gi, '(captions)')
      .replace(/\bYouTube CC\b/gi, 'YouTube (captions)')
      .replace(/Другая версия/gi, 'Alternate version')
      .replace(/Ремикс/gi, 'Remix')
      .replace(/Без таймкодов/gi, 'Unsynced')
      .replace(/Яндекс Музыка/gi, 'Yandex Music')
      .replace(/Браузер/gi, 'Browser')
      .replace(/Плеер/gi, 'Player')
      .replace(/·\s*авто-сдвиг\s*([+-]?\d+(?:[.,]\d+)?)\s*с/gi, (_m, n: string) => `· auto-offset ${n.replace(',', '.')}s`);
  } else {
    out = out
      .replace(/\(word-sync\)/gi, '(пословно)')
      .replace(/\(native\)/gi, '(родные)')
      .replace(/\(unsynced\)/gi, '(без таймкодов)')
      .replace(/\(updating\.\.\.\)/gi, '(обновляется...)')
      .replace(/\(captions\)/gi, '(субтитры)')
      .replace(/\bYouTube CC\b/gi, 'YouTube (субтитры)')
      .replace(/\bAI GPU \+ Vocal\b/gi, 'ИИ GPU + вокал')
      .replace(/\bAI \+ Vocal\b/gi, 'ИИ + вокал')
      .replace(/\bAlternate version\b/gi, 'Другая версия')
      .replace(/\bRemix\b/gi, 'Ремикс')
      .replace(/\bUnsynced\b/gi, 'Без таймкодов')
      .replace(/\bYandex Music\b/gi, 'Яндекс Музыка')
      .replace(/\bBrowser\b/gi, 'Браузер')
      .replace(/\bPlayer\b/gi, 'Плеер')
      .replace(/·\s*auto-offset\s*([+-]?\d+(?:[.,]\d+)?)\s*s\b/gi, (_m, n: string) => `· авто-сдвиг ${n.replace(',', '.')}с`);
  }
  return out;
}

/**
 * Localizes player / session names sent by Windows SMTC, Browser Extension, or Built-in player.
 */
export function formatAppName(raw?: string | null, lang?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  const isEn = resolveLang(lang) === 'en';
  if (isEn) {
    return s
      .replace(/Встроенный плеер/gi, 'Built-in player')
      .replace(/Плеер устройства/gi, 'Device player')
      .replace(/Браузер\s*\(мост\)/gi, 'Browser (bridge)')
      .replace(/Яндекс Музыка/gi, 'Yandex Music')
      .replace(/Яндекс Браузер/gi, 'Yandex Browser')
      .replace(/Браузер/gi, 'Browser')
      .replace(/·\s*мост\b/gi, '· bridge')
      .replace(/\/\s*Веб\b/gi, '/ Web');
  }
  return s
    .replace(/\bBuilt-in player\b/gi, 'Встроенный плеер')
    .replace(/\bDevice player\b/gi, 'Плеер устройства')
    .replace(/\bBrowser\s*\(bridge\)/gi, 'Браузер (мост)')
    .replace(/\bYandex Music\b/gi, 'Яндекс Музыка')
    .replace(/\bYandex Browser\b/gi, 'Яндекс Браузер')
    .replace(/\bBrowser\b/gi, 'Браузер')
    .replace(/·\s*bridge\b/gi, '· мост')
    .replace(/\/\s*Web\b/gi, '/ Веб');
}

export function formatSessionStatus(status?: string | null, lang?: string | null): string {
  const t = getLocale(lang);
  if (status === 'Playing') return t.statusPlaying;
  if (status === 'Paused') return t.statusPaused;
  return t.statusStopped;
}

export function formatMonitorName(monitor: MonitorInfo, lang?: string | null): string {
  const t = getLocale(lang);
  return `${t.monitorWord} ${monitor.index + 1}${monitor.isPrimary ? ` ${t.primarySuffix}` : ''}`;
}
