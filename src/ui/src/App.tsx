import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Monitor, Pin, RotateCcw, SlidersHorizontal } from 'lucide-react';
import type {
  AppConfig,
  AudioSpectrum,
  BuiltinStreamPayload,
  InitPayload,
  LyricsPayload,
  LyricsStyle,
  MediaState,
  MonitorInfo,
  QuickTrackItem,
  SafeAreaInsets,
  SearchResult,
  SystemStats,
  WeatherInfo,
  WidgetPosition,
} from './types/aura';
import { hostApi, isWebViewHost, subscribeHostMessages } from './bridge/hostBridge';
import { extractPaletteFromImage, hexToRgbString } from './utils/colorExtract';
import { computeSafeSlots } from './utils/layoutEngine';
import { BUILTIN_PRESETS, DEFAULT_CONFIG, EMPTY_MEDIA, extractPresetSnapshot } from './utils/presets';
import { getLocale, resolveLang } from './utils/i18n';
import { BackgroundStage } from './components/BackgroundStage';
import { EdgeGlow } from './components/EdgeGlow';
import { VinylStage } from './components/VinylStage';
import { TrackDock } from './components/TrackDock';
import { LyricsContainer } from './components/LyricsContainer';
import { FloatingPlayer } from './components/FloatingPlayer';
import { ClockWidget, SystemStatsWidget, WeatherWidget } from './components/StatusWidgets';
import { VuMeterWidget } from './components/VuMeterWidget';
import { DraggableWidget } from './components/DraggableWidget';
import { CustomizerDrawer } from './components/CustomizerDrawer';
import { SpotlightSearch } from './components/SpotlightSearch';

const EMPTY_SPECTRUM: AudioSpectrum = {
  bands: new Array(32).fill(0),
  bass: 0,
  beat: 0,
  mid: 0,
  treble: 0,
  peak: 0,
  isSilent: true,
};

const DEFAULT_SAFE: SafeAreaInsets = { top: 0, right: 0, bottom: 48, left: 0 };

export const App: React.FC = () => {
  const inHost = isWebViewHost();

  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [monitorIndex, setMonitorIndex] = useState(0);
  const [isPrimaryAudioHost, setIsPrimaryAudioHost] = useState(true);
  const [safeArea, setSafeArea] = useState<SafeAreaInsets>(DEFAULT_SAFE);
  const [viewport, setViewport] = useState(() => ({ w: window.innerWidth, h: window.innerHeight }));

  const [media, setMedia] = useState<MediaState>(EMPTY_MEDIA);
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsAligning, setLyricsAligning] = useState(false);
  const [weather, setWeather] = useState<WeatherInfo | null>(null);
  const [systemStats, setSystemStats] = useState<SystemStats | null>(null);

  const [windowsAccentColor, setWindowsAccentColor] = useState('#0078d4');
  const [editMode, setEditMode] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [spotlightOpen, setSpotlightOpen] = useState(false);
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasYtDlp, setHasYtDlp] = useState(true);
  const [autoStart, setAutoStart] = useState(false);
  const [customBgUrl, setCustomBgUrl] = useState('');
  const [paused, setPaused] = useState(false);
  const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);
  const [extractedAccent, setExtractedAccent] = useState<{ primary: string; secondary: string; glowRgb: string } | null>(null);

  const spectrumRef = useRef<AudioSpectrum>(EMPTY_SPECTRUM);
  const audioWakeRef = useRef<Set<() => void>>(new Set());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const builtinTrackRef = useRef<QuickTrackItem | null>(null);
  const searchReqRef = useRef<string>('');
  const configRef = useRef<AppConfig>(config);
  configRef.current = config;

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const slots = useMemo(
    () => computeSafeSlots(config, viewport.w, viewport.h, safeArea),
    [config, viewport.w, viewport.h, safeArea]
  );

  const activeAccentHex = useMemo(() => {
    if (config.accentMode === 'windows') return windowsAccentColor || config.accentColor;
    if (config.accentMode === 'cover' && extractedAccent) return extractedAccent.primary;
    return config.accentColor;
  }, [config.accentMode, config.accentColor, windowsAccentColor, extractedAccent]);

  const activeAccentRgb = useMemo(() => hexToRgbString(activeAccentHex), [activeAccentHex]);
  const activeSecondaryHex = extractedAccent?.secondary ?? '#7c5cff';

  const vinylLabelHex = useMemo(() => {
    switch (config.vinylCenterColorMode) {
      case 'windows':
        return windowsAccentColor || activeAccentHex;
      case 'custom':
        return config.vinylCenterColor || activeAccentHex;
      case 'cover':
        return extractedAccent?.primary ?? activeAccentHex;
      default:
        return activeAccentHex;
    }
  }, [config.vinylCenterColorMode, config.vinylCenterColor, windowsAccentColor, extractedAccent, activeAccentHex]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--accent', activeAccentHex);
    root.style.setProperty('--accent-rgb', activeAccentRgb);
    root.style.setProperty('--accent-secondary', activeSecondaryHex);
    root.style.setProperty('--glass-opacity', String(config.glassOpacity));
  }, [activeAccentHex, activeAccentRgb, activeSecondaryHex, config.glassOpacity]);

  useEffect(() => {
    let alive = true;
    if (!media.thumbnailDataUrl) {
      setExtractedAccent(null);
      return;
    }
    extractPaletteFromImage(media.thumbnailDataUrl).then((pal) => {
      if (alive && pal) setExtractedAccent(pal);
    });
    return () => {
      alive = false;
    };
  }, [media.thumbnailDataUrl]);

  const updateConfig = useCallback((patch: Partial<AppConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      if (isWebViewHost()) hostApi.updateConfig(next);
      return next;
    });
  }, []);

  const emitBuiltinMediaState = useCallback((audio: HTMLAudioElement, overrideStatus?: string) => {
    const track = builtinTrackRef.current;
    if (!track) return;
    const status = overrideStatus ?? (audio.paused ? 'Paused' : 'Playing');
    const dto: MediaState = {
      hasMedia: true,
      source: 'builtin',
      sessionId: 'plastinka-builtin',
      appName: 'Встроенный плеер',
      rawTitle: track.title,
      title: track.title,
      artist: track.artist,
      album: '',
      trackKey: `${track.artist.toLowerCase()}|${track.title.toLowerCase()}`,
      status,
      positionMs: (audio.currentTime || 0) * 1000,
      durationMs: Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration * 1000 : track.durationSec * 1000,
      lastUpdatedUnixMs: Date.now(),
      thumbnailDataUrl: track.artworkUrl || '',
      canSeek: true,
      isShuffle: false,
      repeatMode: audio.loop ? 'Track' : 'None',
      sessions: [],
    };
    setMedia((prev) => ({ ...dto, sessions: prev.sessions }));
    if (isWebViewHost()) hostApi.builtinMediaUpdate(dto);
  }, []);

  useEffect(() => {
    if (!inHost) return;

    const unsub = subscribeHostMessages((type, payload) => {
      switch (type) {
        case 'init': {
          const data = payload as InitPayload;
          if (data.config) setConfig({ ...DEFAULT_CONFIG, ...data.config });
          if (data.monitors) setMonitors(data.monitors);
          if (data.safeArea) setSafeArea(data.safeArea);
          setMonitorIndex(data.currentMonitorIndex ?? 0);
          setIsPrimaryAudioHost(Boolean(data.isPrimaryAudioHost));
          if (data.media) setMedia(data.media);
          if (data.lyrics) setLyrics(data.lyrics);
          if (data.weather) setWeather(data.weather);
          if (data.systemStats) setSystemStats(data.systemStats);
          if (data.windowsAccentColor) setWindowsAccentColor(data.windowsAccentColor);
          setEditMode(Boolean(data.editMode));
          setHasYtDlp(Boolean(data.hasYtDlp));
          setAutoStart(Boolean(data.autoStart));
          if (data.customBackgroundUrl) setCustomBgUrl(data.customBackgroundUrl);
          break;
        }
        case 'safeArea':
          setSafeArea(payload as SafeAreaInsets);
          break;
        case 'config':
          setConfig({ ...DEFAULT_CONFIG, ...(payload as AppConfig) });
          break;
        case 'applyPreset': {
          const d = payload as { config?: AppConfig };
          if (d?.config) setConfig({ ...DEFAULT_CONFIG, ...d.config });
          break;
        }
        case 'windowsAccentColor': {
          const hex = (payload as { hex?: string })?.hex;
          if (hex) setWindowsAccentColor(hex);
          break;
        }
        case 'monitors':
          setMonitors(payload as MonitorInfo[]);
          break;
        case 'media': {
          const nextM = payload as MediaState;
          setMedia(nextM);
          setLoadingTrackId(null);
          // Only drop stale lyrics from a DIFFERENT song — never wipe freshly arrived lyrics for nextM.trackKey!
          setLyrics((prev) => (prev && nextM.trackKey && prev.trackKey && prev.trackKey !== nextM.trackKey ? null : prev));
          break;
        }
        case 'spectrum':
          spectrumRef.current = payload as AudioSpectrum;
          audioWakeRef.current.forEach((fn) => fn());
          break;
        case 'lyricsLoading': {
          const loadingKey = (payload as { trackKey?: string })?.trackKey ?? '';
          // Never wipe already-loaded lyrics if they already match this exact trackKey!
          setLyrics((prev) => (prev && loadingKey && prev.trackKey === loadingKey ? prev : null));
          setLyricsLoading(true);
          setLyricsAligning(false);
          break;
        }
        case 'lyricsAligning':
          setLyricsAligning(Boolean((payload as { aligning?: boolean })?.aligning));
          break;
        case 'lyrics':
          setLyricsLoading(false);
          setLyrics(payload as LyricsPayload);
          break;
        case 'weather':
          setWeather(payload as WeatherInfo);
          break;
        case 'systemStats':
          setSystemStats(payload as SystemStats);
          break;
        case 'editMode': {
          const en = Boolean((payload as { enabled?: boolean })?.enabled);
          setEditMode(en);
          // Keep full screen completely unobstructed when entering edit mode so right-side widgets are easy to grab!
          setDrawerOpen(false);
          break;
        }
        case 'openSpotlight':
          setSpotlightOpen(true);
          break;
        case 'pauseState':
          setPaused(Boolean((payload as { paused?: boolean })?.paused));
          break;
        case 'autoStart':
          setAutoStart(Boolean((payload as { enabled?: boolean })?.enabled));
          break;
        case 'customBackground':
          setCustomBgUrl((payload as { url?: string })?.url ?? '');
          break;
        case 'trackLoading':
          setLoadingTrackId((payload as { trackId?: string })?.trackId ?? null);
          break;
        case 'searchResults': {
          const sr = payload as { requestId?: string; items?: SearchResult[] };
          if (!searchReqRef.current || sr.requestId === searchReqRef.current) {
            setSearchResults(sr.items ?? []);
            setSearching(false);
          }
          break;
        }
        case 'playBuiltinStream': {
          const stream = payload as BuiltinStreamPayload;
          const audio = audioRef.current;
          if (!audio || !stream?.streamUrl) break;
          builtinTrackRef.current = stream.track;
          audio.src = stream.streamUrl;
          audio.volume = configRef.current.builtinVolume ?? 0.8;
          audio.play().catch(() => { });
          setLoadingTrackId(null);
          break;
        }
        case 'stopBuiltinAudio': {
          const audio = audioRef.current;
          if (audio) {
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
          }
          builtinTrackRef.current = null;
          break;
        }
        case 'builtinControl': {
          const audio = audioRef.current;
          if (!audio) break;
          const ctrl = payload as { action?: string; positionMs?: number };
          if (ctrl.action === 'toggle') {
            if (audio.paused) audio.play().catch(() => { });
            else audio.pause();
          } else if (ctrl.action === 'play') audio.play().catch(() => { });
          else if (ctrl.action === 'pause') audio.pause();
          else if (ctrl.action === 'stop') {
            audio.pause();
            audio.currentTime = 0;
            emitBuiltinMediaState(audio, 'Stopped');
            builtinTrackRef.current = null;
          } else if (ctrl.action === 'seek' && typeof ctrl.positionMs === 'number') {
            audio.currentTime = ctrl.positionMs / 1000;
            emitBuiltinMediaState(audio);
          } else if (ctrl.action === 'repeat') {
            audio.loop = !audio.loop;
            emitBuiltinMediaState(audio);
          } else if (ctrl.action === 'next' || ctrl.action === 'prev') {
            const list = configRef.current.pinnedTracks;
            if (list.length > 0 && builtinTrackRef.current) {
              const curIdx = list.findIndex((t) => t.id === builtinTrackRef.current?.id);
              const step = ctrl.action === 'next' ? 1 : -1;
              const nextTrack = list[(curIdx + step + list.length) % list.length];
              if (nextTrack) hostApi.playTrack(nextTrack, 'builtin');
            }
          }
          break;
        }
      }
    }, (rawSpec) => {
      // Zero-JSON 24Hz spectrum packet — write to ref and wake sleeping canvases only when audio arrives!
      spectrumRef.current = rawSpec;
      audioWakeRef.current.forEach((fn) => fn());
    });

    hostApi.ready();
    return unsub;
  }, [inHost, emitBuiltinMediaState]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (spotlightOpen) setSpotlightOpen(false);
        else if (editMode) {
          setDrawerOpen(false);
          setEditMode(false);
          if (inHost) hostApi.setEditMode(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [spotlightOpen, editMode, inHost]);

  const applyPreset = (presetId: string) => {
    const preset = BUILTIN_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    // Automatically back up user's current tweaks so switching presets NEVER loses them!
    const isBuiltInNow = BUILTIN_PRESETS.some((p) => p.id === config.activePresetId);
    const shouldBackup = !isBuiltInNow || config.activePresetId === 'user-auto' || Object.keys(config.widgetPositions || {}).length > 0 || Object.keys(config.widgetSettings || {}).length > 0;
    updateConfig({
      ...preset.patch,
      widgetPositions: {},
      ...(shouldBackup ? { autoSavedUserPreset: extractPresetSnapshot(config) } : {}),
    });
  };

  const handleWidgetMove = (id: string, pos: WidgetPosition) => {
    updateConfig({ widgetPositions: { ...config.widgetPositions, [id]: pos } });
  };

  const handleWidgetResize = (id: string, scale: number) => {
    const prev = config.widgetSettings?.[id] ?? { scale: 1, opacity: 1 };
    updateConfig({
      widgetSettings: {
        ...(config.widgetSettings ?? {}),
        [id]: { ...prev, scale },
      },
    });
  };

  const getWidgetMeta = (id: string) => ({
    scale: config.widgetSettings?.[id]?.scale ?? 1,
    opacity: config.widgetSettings?.[id]?.opacity ?? 1,
  });

  const handleSearch = (query: string) => {
    const reqId = Date.now().toString(36);
    searchReqRef.current = reqId;
    setSearching(true);
    if (inHost) hostApi.searchTracks(query, reqId);
  };

  const handlePlayTrack = (track: QuickTrackItem, mode?: string) => {
    setLoadingTrackId(track.id);
    if (inHost) hostApi.playTrack(track, mode ?? config.preferredLauncher);
  };

  const handlePinTrack = (track: QuickTrackItem) => {
    if (inHost) hostApi.pinTrack(track);
  };

  const handlePinCurrent = () => {
    if (!media.hasMedia) return;
    handlePinTrack({
      id: 'pin-' + Date.now().toString(36),
      title: media.title,
      artist: media.artist,
      query: `${media.artist} ${media.title}`.trim(),
      url: `https://music.youtube.com/search?q=${encodeURIComponent(`${media.artist} ${media.title}`.trim())}`,
      artworkUrl: '',
      source: media.appName.toLowerCase().includes('spotify') ? 'spotify' : 'ytmusic',
      durationSec: media.durationMs / 1000,
    });
  };

  const lang = resolveLang(config.language);
  const t = getLocale(lang);

  const handleCycleLyrics = () => {
    const order: LyricsStyle[] = ['editorial', 'kinetic', 'karaoke', 'chat', 'code', 'poster', 'typewriter', 'scatter', 'off'];
    const next = order[(order.indexOf(config.lyricsStyle) + 1) % order.length];
    updateConfig({ lyricsStyle: next });
  };

  const activeTrackPersonalOffsetMs = media.trackKey ? (config.trackOffsetsMs?.[media.trackKey] ?? 0) : 0;
  const activeTrackOffsetMs = activeTrackPersonalOffsetMs + (config.lyricsOffsetMs || 0);

  const handleNudgeLyricsOffset = (deltaMs: number) => {
    if (media.trackKey) {
      const cur = config.trackOffsetsMs?.[media.trackKey] ?? 0;
      const next = Math.max(-25000, Math.min(25000, cur + deltaMs));
      updateConfig({
        trackOffsetsMs: {
          ...(config.trackOffsetsMs ?? {}),
          [media.trackKey]: next,
        },
      });
    } else {
      updateConfig({ lyricsOffsetMs: (config.lyricsOffsetMs || 0) + deltaMs });
    }
  };

  const isPinnedCurrent = useMemo(
    () => media.hasMedia && config.pinnedTracks.some((t) => t.title.toLowerCase() === media.title.toLowerCase()),
    [media.hasMedia, media.title, config.pinnedTracks]
  );

  const karaokeMaxHeightPx = Math.max(300, viewport.h - safeArea.top - safeArea.bottom - 110);

  return (
    <div className="aura-root">
      {isPrimaryAudioHost && (
        <audio
          ref={audioRef}
          crossOrigin="anonymous"
          onPlay={(e) => emitBuiltinMediaState(e.currentTarget, 'Playing')}
          onPause={(e) => emitBuiltinMediaState(e.currentTarget, 'Paused')}
          onLoadedMetadata={(e) => emitBuiltinMediaState(e.currentTarget)}
          onEnded={() => {
            const list = config.pinnedTracks;
            if (list.length > 1 && builtinTrackRef.current) {
              const idx = list.findIndex((t) => t.id === builtinTrackRef.current?.id);
              const next = list[(idx + 1) % list.length];
              if (next) handlePlayTrack(next, 'builtin');
            }
          }}
        />
      )}

      <BackgroundStage
        styleMode={config.backgroundStyle}
        bgPattern={config.bgPattern ?? 'dots'}
        bgDim={config.bgDim ?? 0.45}
        bgBlur={config.bgBlur ?? 0.55}
        accentRgb={activeAccentRgb}
        secondaryHex={activeSecondaryHex}
        coverUrl={media.thumbnailDataUrl}
        customBgUrl={customBgUrl}
      />

      <EdgeGlow
        enabled={config.edgeGlowEnabled}
        styleMode={config.edgeGlowStyle}
        intensity={config.edgeGlowIntensity}
        thickness={config.edgeGlowThickness ?? 1.0}
        sensitivity={config.visualizerSensitivity}
        bgEffect={config.bgEffect ?? (config.showAmbientDust ? 'dust' : 'none')}
        ecoFps={config.ecoFpsMode}
        accentRgb={activeAccentRgb}
        secondaryHex={activeSecondaryHex}
        spectrumRef={spectrumRef}
        audioWakeRef={audioWakeRef}
        paused={paused}
      />

      {/* Clock Widget */}
      {config.showClock && (
        <DraggableWidget
          id="clock"
          label={t.widgetClock}
          editMode={editMode}
          defaultPos={slots.clock.pos}
          savedPos={config.widgetPositions.clock}
          autoScale={slots.clock.autoScale}
          userScale={getWidgetMeta('clock').scale}
          userOpacity={getWidgetMeta('clock').opacity}
          safeArea={safeArea}
          onMove={handleWidgetMove}
          onResize={handleWidgetResize}
          onHide={() => updateConfig({ showClock: false })}
        >
          <ClockWidget accentRgb={activeAccentRgb} styleMode={config.clockStyle} lang={lang} />
        </DraggableWidget>
      )}

      {/* Vinyl / Visualizer */}
      {config.visualizerStyle !== 'off' && (
        <DraggableWidget
          id="visualizer"
          label={t.widgetVisualizer}
          editMode={editMode}
          defaultPos={slots.visualizer.pos}
          savedPos={config.widgetPositions.visualizer}
          autoScale={slots.visualizer.autoScale}
          userScale={getWidgetMeta('visualizer').scale * config.visualizerScale}
          userOpacity={getWidgetMeta('visualizer').opacity}
          safeArea={safeArea}
          zIndex={8}
          onMove={handleWidgetMove}
          onResize={(id, sc) => {
            updateConfig({ visualizerScale: 1 });
            handleWidgetResize(id, sc);
          }}
          onHide={() => updateConfig({ visualizerStyle: 'off' })}
        >
          <VinylStage
            styleMode={config.visualizerStyle}
            sensitivity={config.visualizerSensitivity}
            ecoFps={config.ecoFpsMode}
            accentHex={activeAccentHex}
            accentRgb={activeAccentRgb}
            vinylLabelHex={vinylLabelHex}
            vinylShowCover={config.vinylShowCover}
            coverUrl={media.thumbnailDataUrl}
            trackTitle={media.title}
            artist={media.artist}
            isPlaying={media.status === 'Playing'}
            spectrumRef={spectrumRef}
            audioWakeRef={audioWakeRef}
            paused={paused}
            onTogglePlay={() => inHost && hostApi.mediaControl('toggle')}
          />
        </DraggableWidget>
      )}

      {/* Track Dock */}
      {config.showTrackDock && (
        <DraggableWidget
          id="trackDock"
          label={t.widgetTrackDock}
          editMode={editMode}
          defaultPos={slots.trackDock.pos}
          savedPos={config.widgetPositions.trackDock}
          autoScale={slots.trackDock.autoScale}
          userScale={getWidgetMeta('trackDock').scale}
          userOpacity={getWidgetMeta('trackDock').opacity}
          safeArea={safeArea}
          zIndex={15}
          onMove={handleWidgetMove}
          onResize={handleWidgetResize}
          onHide={() => updateConfig({ showTrackDock: false })}
        >
          <TrackDock
            pinnedTracks={config.pinnedTracks}
            recentTracks={config.recentTracks}
            activeTitle={media.title}
            loadingTrackId={loadingTrackId}
            accentHex={activeAccentHex}
            accentRgb={activeAccentRgb}
            lang={lang}
            onPlayTrack={handlePlayTrack}
            onPinTrack={handlePinTrack}
            onOpenSearch={() => {
              if (!editMode && inHost) hostApi.setEditMode(true);
              setSpotlightOpen(true);
            }}
          />
        </DraggableWidget>
      )}

      {/* Synced Lyrics: Full-Screen Scatter renders directly on root viewport; all other styles stay draggable */}
      {config.lyricsStyle === 'scatter' ? (
        <LyricsContainer
          styleMode="scatter"
          wordMode={config.lyricsWordMode || 'smooth'}
          media={media}
          lyrics={lyrics}
          lyricsLoading={lyricsLoading}
          lyricsAligning={lyricsAligning}
          paused={paused}
          offsetMs={activeTrackOffsetMs}
          sizeScale={config.lyricsSize * getWidgetMeta('lyrics').scale}
          accentHex={activeAccentHex}
          accentRgb={activeAccentRgb}
          karaokeMaxHeightPx={karaokeMaxHeightPx}
          onSeek={(ms) => hostApi.mediaControl('seek', ms)}
          onRetryLyrics={(q) => hostApi.retryLyrics(q)}
          onNudgeOffset={handleNudgeLyricsOffset}
        />
      ) : (
        config.lyricsStyle !== 'off' && (
          <DraggableWidget
            id="lyrics"
            label={t.widgetLyrics}
            editMode={editMode}
            defaultPos={slots.lyrics.pos}
            savedPos={config.widgetPositions.lyrics}
            autoScale={slots.lyrics.autoScale}
            userScale={getWidgetMeta('lyrics').scale}
            userOpacity={getWidgetMeta('lyrics').opacity}
            safeArea={safeArea}
            zIndex={16}
            onMove={handleWidgetMove}
            onResize={handleWidgetResize}
            onHide={() => updateConfig({ lyricsStyle: 'off' })}
          >
            <LyricsContainer
              styleMode={config.lyricsStyle}
              wordMode={config.lyricsWordMode || 'smooth'}
              media={media}
              lyrics={lyrics}
              lyricsLoading={lyricsLoading}
              lyricsAligning={lyricsAligning}
              paused={paused}
              offsetMs={activeTrackOffsetMs}
              sizeScale={config.lyricsSize}
              accentHex={activeAccentHex}
              accentRgb={activeAccentRgb}
              karaokeMaxHeightPx={karaokeMaxHeightPx}
              onSeek={(ms) => hostApi.mediaControl('seek', ms)}
              onRetryLyrics={(q) => hostApi.retryLyrics(q)}
              onNudgeOffset={handleNudgeLyricsOffset}
            />
          </DraggableWidget>
        )
      )}

      {/* Floating Player (Full / Compact / Bar) */}
      {config.showFloatingPlayer && (
        <DraggableWidget
          id="player"
          label={t.widgetPlayer}
          editMode={editMode}
          defaultPos={slots.player.pos}
          savedPos={config.widgetPositions.player}
          autoScale={slots.player.autoScale}
          userScale={getWidgetMeta('player').scale}
          userOpacity={getWidgetMeta('player').opacity}
          safeArea={safeArea}
          zIndex={18}
          onMove={handleWidgetMove}
          onResize={handleWidgetResize}
          onHide={() => updateConfig({ showFloatingPlayer: false })}
        >
          <FloatingPlayer
            media={media}
            paused={paused}
            playerStyle={config.playerStyle || 'compact'}
            accentHex={activeAccentHex}
            accentRgb={activeAccentRgb}
            lyricsStyle={config.lyricsStyle}
            lang={lang}
            isPinnedCurrent={isPinnedCurrent}
            builtinVolume={config.builtinVolume}
            onControl={(action, posMs) => inHost && hostApi.mediaControl(action, posMs)}
            onSelectSession={(sid) => {
              updateConfig({ selectedSessionId: sid });
              if (inHost) hostApi.selectSession(sid);
            }}
            onCycleLyrics={handleCycleLyrics}
            onPinCurrent={handlePinCurrent}
            onOpenSearch={() => {
              if (!editMode && inHost) hostApi.setEditMode(true);
              setSpotlightOpen(true);
            }}
            onOpenCustomizer={() => hostApi.showSettingsWindow()}
            onChangeBuiltinVolume={(v) => {
              if (audioRef.current) audioRef.current.volume = v;
              updateConfig({ builtinVolume: v });
            }}
          />
        </DraggableWidget>
      )}

      {/* Weather */}
      {config.showWeather && (
        <DraggableWidget
          id="weather"
          label={t.widgetWeather}
          editMode={editMode}
          defaultPos={slots.weather.pos}
          savedPos={config.widgetPositions.weather}
          autoScale={slots.weather.autoScale}
          userScale={getWidgetMeta('weather').scale}
          userOpacity={getWidgetMeta('weather').opacity}
          safeArea={safeArea}
          zIndex={14}
          onMove={handleWidgetMove}
          onResize={handleWidgetResize}
          onHide={() => updateConfig({ showWeather: false })}
        >
          <WeatherWidget weather={weather} accentHex={activeAccentHex} lang={lang} />
        </DraggableWidget>
      )}

      {/* System Monitor */}
      {config.showSystemStats && (
        <DraggableWidget
          id="sysStats"
          label={t.widgetSysStats}
          editMode={editMode}
          defaultPos={slots.sysStats.pos}
          savedPos={config.widgetPositions.sysStats}
          autoScale={slots.sysStats.autoScale}
          userScale={getWidgetMeta('sysStats').scale}
          userOpacity={getWidgetMeta('sysStats').opacity}
          safeArea={safeArea}
          zIndex={14}
          onMove={handleWidgetMove}
          onResize={handleWidgetResize}
          onHide={() => updateConfig({ showSystemStats: false })}
        >
          <SystemStatsWidget
            stats={systemStats}
            monitorIndex={monitorIndex}
            totalMonitors={monitors.length}
            accentHex={activeAccentHex}
            lang={lang}
          />
        </DraggableWidget>
      )}

      {/* Studio VU Signal Meter Widget */}
      {config.showVuMeter && (
        <DraggableWidget
          id="vuMeter"
          label={t.widgetVuMeter}
          editMode={editMode}
          defaultPos={slots.vuMeter.pos}
          savedPos={config.widgetPositions.vuMeter}
          autoScale={slots.vuMeter.autoScale}
          userScale={getWidgetMeta('vuMeter').scale}
          userOpacity={getWidgetMeta('vuMeter').opacity}
          safeArea={safeArea}
          zIndex={14}
          onMove={handleWidgetMove}
          onResize={handleWidgetResize}
          onHide={() => updateConfig({ showVuMeter: false })}
        >
          <VuMeterWidget
            accentHex={activeAccentHex}
            accentRgb={activeAccentRgb}
            appName={media.appName}
            isPlaying={media.status === 'Playing'}
            ecoFps={config.ecoFpsMode}
            spectrumRef={spectrumRef}
            audioWakeRef={audioWakeRef}
            paused={paused}
          />
        </DraggableWidget>
      )}

      {/* Edit Mode Banner */}
      {editMode && (
        <div
          className="glass-pill"
          style={{
            position: 'fixed',
            top: safeArea.top + 14,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 55,
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 14px',
            borderRadius: 999,
            borderColor: `rgba(${activeAccentRgb}, 0.72)`,
          }}
        >
          <Monitor size={14} color={activeAccentHex} />
          <span style={{ fontSize: 12, fontWeight: 600 }}>
            {t.editBannerText}
          </span>
          <button
            className={`aura-btn ${drawerOpen ? 'aura-btn-accent' : ''}`}
            style={{ padding: '4px 9px', borderRadius: 999 }}
            onClick={() => setDrawerOpen((v) => !v)}
          >
            <SlidersHorizontal size={11} /> {drawerOpen ? t.hidePanel : t.showPanel}
          </button>
          <button
            className="aura-btn"
            style={{ padding: '4px 9px', borderRadius: 999 }}
            onClick={() => updateConfig({ widgetPositions: {}, widgetSettings: {} })}
          >
            <RotateCcw size={11} /> {t.reset}
          </button>
          <button
            className="aura-btn aura-btn-accent"
            style={{ padding: '4px 10px', borderRadius: 999 }}
            onClick={() => {
              setDrawerOpen(false);
              setEditMode(false);
              if (inHost) hostApi.setEditMode(false);
            }}
          >
            <Pin size={12} /> {t.done}
          </button>
        </div>
      )}

      <CustomizerDrawer
        open={drawerOpen}
        config={config}
        monitors={monitors}
        media={media}
        windowsAccentColor={windowsAccentColor}
        autoStart={autoStart}
        onClose={() => {
          setDrawerOpen(false);
        }}
        onChangeConfig={updateConfig}
        onApplyPreset={applyPreset}
        onSetMonitors={(mode, monId) => {
          updateConfig({ monitorMode: mode, selectedMonitorId: monId });
          if (inHost) hostApi.setMonitorConfig(mode, monId);
        }}
        onSetDesktopMode={(mode) => {
          updateConfig({ desktopMode: mode });
          if (inHost) hostApi.setDesktopMode(mode);
        }}
        onSetAutoStart={(en) => {
          setAutoStart(en);
          if (inHost) hostApi.setAutoStart(en);
        }}
        onPickBackground={() => inHost && hostApi.pickBackgroundFile()}
        onPickLocalAudio={() => inHost && hostApi.pickLocalAudioFile()}
        onOpenSearch={() => setSpotlightOpen(true)}
        onUnpinTrack={(id) => inHost && hostApi.unpinTrack(id)}
        onSelectSession={(sid) => {
          updateConfig({ selectedSessionId: sid });
          if (inHost) hostApi.selectSession(sid);
        }}
        onPinToDesktop={() => {
          setDrawerOpen(false);
          setEditMode(false);
          if (inHost) hostApi.setEditMode(false);
        }}
      />

      <SpotlightSearch
        open={spotlightOpen}
        results={searchResults}
        searching={searching}
        hasYtDlp={hasYtDlp}
        accentHex={activeAccentHex}
        lang={lang}
        onClose={() => setSpotlightOpen(false)}
        onSearch={handleSearch}
        onPlay={handlePlayTrack}
        onPin={handlePinTrack}
        onPickLocalAudio={() => inHost && hostApi.pickLocalAudioFile()}
      />
    </div>
  );
};
