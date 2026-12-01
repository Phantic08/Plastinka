import type { AppConfig, AudioSpectrum, QuickTrackItem } from '../types/aura';

interface WebView2Bridge {
  postMessage: (msg: unknown) => void;
  addEventListener: (type: 'message', listener: (ev: { data: unknown }) => void) => void;
  removeEventListener: (type: 'message', listener: (ev: { data: unknown }) => void) => void;
}

declare global {
  interface Window {
    chrome?: {
      webview?: WebView2Bridge;
    };
  }
}

export type HostMessageHandler = (type: string, payload: unknown) => void;
export type RawAudioHandler = (spec: AudioSpectrum) => void;

export const isWebViewHost = (): boolean => Boolean(window.chrome?.webview);

export function postToHost(type: string, payload: unknown = {}): void {
  const wv = window.chrome?.webview;
  if (wv) {
    wv.postMessage({ type, payload });
  }
}

// Reusable spectrum buffer to avoid GC allocations on 24Hz audio packets
const SHARED_BANDS: number[] = new Array(24).fill(0);
const SHARED_SPEC: AudioSpectrum = {
  bands: SHARED_BANDS,
  bass: 0,
  beat: 0,
  mid: 0,
  treble: 0,
  peak: 0,
  isSilent: true,
};

function parseCompactSpectrum(raw: string): AudioSpectrum | null {
  // Format: "s|bass|beat|mid|treble|silent|b0,b1,...,b23"
  const parts = raw.split('|');
  if (parts.length < 7) return null;

  SHARED_SPEC.bass = parseFloat(parts[1]) || 0;
  SHARED_SPEC.beat = parseFloat(parts[2]) || 0;
  SHARED_SPEC.mid = parseFloat(parts[3]) || 0;
  SHARED_SPEC.treble = parseFloat(parts[4]) || 0;
  SHARED_SPEC.isSilent = parts[5] === '1';

  const bandTokens = parts[6].split(',');
  let peak = 0;
  for (let i = 0; i < 24; i++) {
    const v = i < bandTokens.length ? (parseInt(bandTokens[i], 10) || 0) / 255 : 0;
    SHARED_BANDS[i] = v;
    if (v > peak) peak = v;
  }
  SHARED_SPEC.peak = peak;
  return SHARED_SPEC;
}

export function subscribeHostMessages(
  handler: HostMessageHandler,
  onRawAudio?: RawAudioHandler
): () => void {
  const wv = window.chrome?.webview;
  if (!wv) return () => {};

  const listener = (ev: { data: unknown }) => {
    try {
      const data = ev.data;
      if (typeof data === 'string') {
        if (data.startsWith('s|')) {
          const spec = parseCompactSpectrum(data);
          if (spec && onRawAudio) onRawAudio(spec);
          return;
        }
        const msg = JSON.parse(data);
        if (msg && typeof msg === 'object' && 'type' in msg) {
          handler((msg as { type: string }).type, (msg as { payload?: unknown }).payload);
        }
        return;
      }
      if (data && typeof data === 'object' && 'type' in data) {
        handler((data as { type: string }).type, (data as { payload?: unknown }).payload);
      }
    } catch { }
  };

  wv.addEventListener('message', listener);
  return () => wv.removeEventListener('message', listener);
}

export const hostApi = {
  ready: () => postToHost('ready'),
  hideSettingsWindow: () => postToHost('hideSettingsWindow'),
  showSettingsWindow: () => postToHost('showSettingsWindow'),
  refreshMedia: () => postToHost('refreshMedia'),
  retryLyrics: (query?: string) => postToHost('retryLyrics', query ? { query } : {}),
  openSpotlight: () => postToHost('openSpotlight'),
  updateConfig: (config: AppConfig) => postToHost('updateConfig', config),
  mediaControl: (action: string, positionMs?: number) =>
    postToHost('mediaControl', positionMs !== undefined ? { action, positionMs } : { action }),
  selectSession: (sessionId: string) => postToHost('selectSession', { sessionId }),
  searchTracks: (query: string, requestId: string) => postToHost('searchTracks', { query, requestId }),
  playTrack: (track: QuickTrackItem, mode?: string) => postToHost('playTrack', { track, mode }),
  builtinMediaUpdate: (media: unknown) => postToHost('builtinMediaUpdate', media),
  pinTrack: (track: QuickTrackItem) => postToHost('pinTrack', track),
  unpinTrack: (id: string) => postToHost('unpinTrack', { id }),
  setEditMode: (enabled: boolean) => postToHost('setEditMode', { enabled }),
  setMonitorConfig: (monitorMode: string, selectedMonitorId: string) =>
    postToHost('setMonitorConfig', { monitorMode, selectedMonitorId }),
  setDesktopMode: (mode: string) => postToHost('setDesktopMode', { mode }),
  setAutoStart: (enabled: boolean) => postToHost('setAutoStart', { enabled }),
  pickBackgroundFile: () => postToHost('pickBackgroundFile'),
  pickLocalAudioFile: () => postToHost('pickLocalAudioFile'),
  openExtensionFolder: () => postToHost('openExtensionFolder'),
  refreshWeather: () => postToHost('refreshWeather'),
  openUrl: (url: string) => postToHost('openUrl', { url }),
  setWallpaperPaused: (paused: boolean) => postToHost('setWallpaperPaused', { paused }),
  exitApp: () => postToHost('exitApp'),
};
