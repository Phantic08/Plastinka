export type UiLanguage = 'ru' | 'en';
export type MonitorMode = 'all' | 'primary' | 'single';
export type DesktopMode = 'wallpaper' | 'overlay';
export type PreferredLauncher = 'builtin' | 'ytmusic';
export type AccentMode = 'windows' | 'custom' | 'cover';
export type VinylCenterColorMode = 'accent' | 'windows' | 'custom' | 'cover';
export type BackgroundStyle = 'carbon' | 'aura' | 'obsidian' | 'custom';
export type BgEffect = 'none' | 'dust' | 'stars' | 'rain' | 'orbs' | 'waves' | 'grid';
export type BgPattern = 'none' | 'dots' | 'grid' | 'noise' | 'vignette';
export type LyricsStyle =
  | 'editorial'
  | 'kinetic'
  | 'cursor'
  | 'depth'
  | 'karaoke'
  | 'chat'
  | 'code'
  | 'poster'
  | 'typewriter'
  | 'scatter'
  | 'off';
export type LyricsWordMode = 'smooth' | 'word' | 'line';
export type AiLyricsDevice = 'gpu' | 'auto' | 'cpu';
export type VisualizerStyle = 'vinyl' | 'cassette' | 'cd' | 'orb' | 'radial' | 'bars' | 'lily' | 'lycoris' | 'off';
export type EdgeGlowStyle =
  | 'snake'
  | 'contour'
  | 'aurora'
  | 'ripple'
  | 'ambilight'
  | 'corners'
  | 'horizon'
  | 'beat-pump'
  | 'edge-bars'
  | 'combo';
export type PlayerStyle = 'full' | 'compact' | 'bar';
export type ClockStyle = 'large' | 'minimal';

export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface WidgetPosition {
  x: number;
  y: number;
}

export interface WidgetCustomSettings {
  scale: number;
  opacity: number;
}

export interface QuickTrackItem {
  id: string;
  title: string;
  artist: string;
  query: string;
  url: string;
  artworkUrl: string;
  source: string;
  durationSec: number;
}

export interface SavedPreset {
  id: string;
  name: string;
  snapshot: Partial<AppConfig>;
}

export interface AppConfig {
  activePresetId: string;
  language?: UiLanguage;
  monitorMode: MonitorMode;
  selectedMonitorId: string;
  desktopMode: DesktopMode;
  autoHideTaskbar?: boolean;
  autoPauseFullscreen: boolean;
  preferredLauncher: PreferredLauncher;
  accentMode: AccentMode;
  accentColor: string;
  vinylCenterColorMode: VinylCenterColorMode;
  vinylCenterColor: string;
  vinylShowCover: boolean;
  backgroundStyle: BackgroundStyle;
  customBackgroundPath: string;
  lyricsStyle: LyricsStyle;
  lyricsFullScreen?: boolean;
  lyricsWordMode: LyricsWordMode;
  aiLyricsAlign: boolean;
  aiLyricsDevice?: AiLyricsDevice;
  lyricsSize: number;
  lyricsOffsetMs: number;
  visualizerScale: number;
  visualizerSensitivity: number;
  visualizerStyle: VisualizerStyle;
  edgeGlowEnabled: boolean;
  edgeGlowStyle: EdgeGlowStyle;
  edgeGlowIntensity: number;
  edgeGlowThickness?: number;
  bgEffect?: BgEffect;
  bgPattern?: BgPattern;
  bgDim?: number;
  bgBlur?: number;
  glassOpacity: number;
  showTrackDock: boolean;
  showFloatingPlayer: boolean;
  showClock: boolean;
  showWeather: boolean;
  showSystemStats: boolean;
  showVuMeter: boolean;
  showAmbientDust: boolean;
  ecoFpsMode: boolean;
  playerStyle: PlayerStyle;
  clockStyle: ClockStyle;
  weatherCity: string;
  widgetPositions: Record<string, WidgetPosition>;
  widgetSettings: Record<string, WidgetCustomSettings>;
  trackOffsetsMs: Record<string, number>;
  pinnedTracks: QuickTrackItem[];
  recentTracks: QuickTrackItem[];
  customPresets: SavedPreset[];
  autoSavedUserPreset?: Partial<AppConfig> | null;
  selectedSessionId: string;
  builtinVolume: number;
}

export interface MediaSessionSummary {
  id: string;
  appName: string;
  title: string;
  artist: string;
  status: string;
  isActive: boolean;
}

export interface MediaState {
  hasMedia: boolean;
  source: string;
  sessionId: string;
  appName: string;
  rawTitle: string;
  title: string;
  artist: string;
  album: string;
  trackKey: string;
  status: string;
  positionMs: number;
  durationMs: number;
  playbackRate?: number;
  lastUpdatedUnixMs: number;
  thumbnailDataUrl: string;
  canSeek: boolean;
  isShuffle: boolean;
  repeatMode: string;
  sessions: MediaSessionSummary[];
}

export interface AudioSpectrum {
  bands: number[];
  bass: number;
  beat: number;
  mid: number;
  treble: number;
  peak: number;
  isSilent: boolean;
}

export interface LyricsWord {
  timeMs: number;
  endMs: number;
  text: string;
}

export interface LyricsLine {
  timeMs: number;
  endMs: number;
  text: string;
  words: LyricsWord[];
  aiAligned?: boolean;
}

export interface LyricsPayload {
  trackKey: string;
  found: boolean;
  synced: boolean;
  hasWordTiming?: boolean;
  source: string;
  lines: LyricsLine[];
  plainLyrics: string;
}

export interface MonitorInfo {
  id: string;
  index: number;
  name: string;
  isPrimary: boolean;
  width: number;
  height: number;
  x: number;
  y: number;
  isActive: boolean;
}

export interface SystemStats {
  cpuPercent: number;
  ramPercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
  isPausedForFullscreen: boolean;
}

export interface WeatherInfo {
  city: string;
  tempC: number;
  condition: string;
  icon: string;
}

export interface SearchResult {
  id: string;
  title: string;
  artist: string;
  url: string;
  artworkUrl: string;
  durationSec: number;
  source: string;
}

export interface BuiltinStreamPayload {
  track: QuickTrackItem;
  streamUrl: string;
  durationSec: number;
}

export interface InitPayload {
  config: AppConfig;
  monitors: MonitorInfo[];
  currentMonitorId: string;
  currentMonitorIndex: number;
  isPrimaryAudioHost: boolean;
  safeArea?: SafeAreaInsets;
  media: MediaState;
  lyrics: LyricsPayload | null;
  weather: WeatherInfo | null;
  systemStats: SystemStats | null;
  editMode: boolean;
  wallpaperPaused?: boolean;
  hasYtDlp: boolean;
  proxyPort: number;
  autoStart: boolean;
  windowsAccentColor: string;
  customBackgroundUrl: string;
  browserBridgeConnected?: boolean;
}
