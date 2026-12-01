import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlignLeft,
  Bookmark,
  Check,
  Code2,
  Disc3,
  EyeOff,
  FolderOpen,
  LayoutGrid,
  ListMusic,
  Maximize2,
  MessageCircle,
  MessageSquareQuote,
  Monitor,
  Move,
  Music2,
  Palette,
  Pause,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  SkipBack,
  SkipForward,
  Terminal,
  Trash2,
  Type,
  X,
} from 'lucide-react';
import type {
  AppConfig,
  InitPayload,
  LyricsPayload,
  LyricsStyle,
  MediaState,
  MonitorInfo,
  QuickTrackItem,
  SavedPreset,
  SearchResult,
  UiLanguage,
} from './types/aura';
import { hostApi, isWebViewHost, subscribeHostMessages } from './bridge/hostBridge';
import { BUILTIN_PRESETS, DEFAULT_CONFIG, EMPTY_MEDIA, extractPresetSnapshot } from './utils/presets';
import { hexToRgbString } from './utils/colorExtract';
import { getLocale, resolveLang } from './utils/i18n';

type Page = 'style' | 'lyrics' | 'widgets' | 'tracks' | 'system';

const ToggleRow: React.FC<{ label: string; sub?: string; checked: boolean; onToggle: () => void }> = ({
  label,
  sub,
  checked,
  onToggle,
}) => (
  <div className="pref-row">
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 13, fontWeight: 500, color: '#eceef2', lineHeight: 1.3 }}>{label}</div>
      {sub && <div style={{ fontSize: 11.5, color: '#7c828f', marginTop: 2, lineHeight: 1.35 }}>{sub}</div>}
    </div>
    <button className="aura-switch" data-checked={checked ? 'true' : 'false'} onClick={onToggle}>
      <span className="aura-switch-thumb" />
    </button>
  </div>
);

const SliderRow: React.FC<{
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, valueText, min, max, step, value, onChange }) => (
  <div className="pref-row">
    <span style={{ fontSize: 13, fontWeight: 500, color: '#eceef2', whiteSpace: 'nowrap' }}>{label}</span>
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, width: 210, flexShrink: 0 }}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="aura-slider"
      />
      <span
        style={{
          width: 44,
          textAlign: 'right',
          fontSize: 12,
          color: '#8b909a',
          fontVariantNumeric: 'tabular-nums',
          flexShrink: 0,
        }}
      >
        {valueText}
      </span>
    </div>
  </div>
);

const LYRICS_STYLES: Array<{
  id: Exclude<LyricsStyle, 'off'>;
  icon: React.FC<{ size?: number; color?: string }>;
  beta?: boolean;
}> = [
  { id: 'kinetic', icon: Type },
  { id: 'poster', icon: AlignLeft },
  { id: 'scatter', icon: Maximize2, beta: true },
  { id: 'typewriter', icon: Terminal },
  { id: 'chat', icon: MessageCircle },
  { id: 'karaoke', icon: ListMusic },
  { id: 'editorial', icon: MessageSquareQuote },
  { id: 'code', icon: Code2 },
];

export const SettingsWindowApp: React.FC = () => {
  const inHost = isWebViewHost();
  const [page, setPage] = useState<Page>('style');
  const [selectedWidget, setSelectedWidget] = useState<
    'visualizer' | 'player' | 'clock' | 'trackDock' | 'vuMeter' | 'weather' | 'sysStats'
  >('visualizer');
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [media, setMedia] = useState<MediaState>(EMPTY_MEDIA);
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [windowsAccentColor, setWindowsAccentColor] = useState('#0078d4');
  const [autoStart, setAutoStart] = useState(false);
  const [wallpaperPaused, setWallpaperPaused] = useState(false);
  const [browserBridgeConnected, setBrowserBridgeConnected] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  const lang: UiLanguage = resolveLang(config.language);
  const t = getLocale(lang);

  const activeColor = useMemo(
    () => (config.accentMode === 'windows' ? windowsAccentColor : config.accentColor),
    [config.accentMode, config.accentColor, windowsAccentColor]
  );
  const activeRgb = useMemo(() => hexToRgbString(activeColor), [activeColor]);

  const updateConfig = useCallback((patch: Partial<AppConfig>, markUserModified = true) => {
    setConfig((prev) => {
      const merged: AppConfig = { ...prev, ...patch };
      if (markUserModified && !('activePresetId' in patch) && !('language' in patch && Object.keys(patch).length === 1)) {
        merged.autoSavedUserPreset = extractPresetSnapshot(merged);
        merged.activePresetId = 'user-auto';
      }
      if (isWebViewHost()) hostApi.updateConfig(merged);
      return merged;
    });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--accent', activeColor);
    root.style.setProperty('--accent-rgb', activeRgb);
  }, [activeColor, activeRgb]);

  useEffect(() => {
    if (!inHost) return;
    const unsub = subscribeHostMessages((type, payload) => {
      switch (type) {
        case 'init': {
          const d = payload as InitPayload;
          if (d.config) setConfig({ ...DEFAULT_CONFIG, ...d.config });
          if (d.monitors) setMonitors(d.monitors);
          if (d.media) setMedia(d.media);
          if (d.lyrics) setLyrics(d.lyrics);
          if (d.windowsAccentColor) setWindowsAccentColor(d.windowsAccentColor);
          setAutoStart(Boolean(d.autoStart));
          setWallpaperPaused(Boolean(d.wallpaperPaused));
          if (typeof d.browserBridgeConnected === 'boolean') {
            setBrowserBridgeConnected(d.browserBridgeConnected);
          }
          break;
        }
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
          const nextMedia = payload as MediaState;
          setMedia(nextMedia);
          if (nextMedia?.source === 'browser') setBrowserBridgeConnected(true);
          break;
        }
        case 'lyricsLoading':
          setLyricsLoading(true);
          break;
        case 'lyrics':
          setLyricsLoading(false);
          setLyrics(payload as LyricsPayload);
          break;
        case 'autoStart':
          setAutoStart(Boolean((payload as { enabled?: boolean })?.enabled));
          break;
        case 'pauseState': {
          const ps = payload as { manualPaused?: boolean; paused?: boolean };
          if (typeof ps.manualPaused === 'boolean') setWallpaperPaused(ps.manualPaused);
          break;
        }
        case 'searchResults': {
          const sr = payload as { items?: SearchResult[] };
          setSearchResults(sr.items ?? []);
          setSearching(false);
          break;
        }
      }
    });
    hostApi.ready();
    return unsub;
  }, [inHost]);

  const applyBuiltinPreset = (id: string) => {
    const p = BUILTIN_PRESETS.find((x) => x.id === id);
    if (!p) return;
    const backup =
      config.activePresetId === 'user-auto' || !BUILTIN_PRESETS.some((x) => x.id === config.activePresetId)
        ? extractPresetSnapshot(config)
        : config.autoSavedUserPreset;
    updateConfig(
      {
        ...p.patch,
        widgetPositions: {},
        autoSavedUserPreset: backup ?? extractPresetSnapshot(config),
      },
      false
    );
  };

  const applyAutoUserPreset = () => {
    if (!config.autoSavedUserPreset) return;
    updateConfig({ ...config.autoSavedUserPreset, activePresetId: 'user-auto' }, false);
  };

  const saveNamedPreset = () => {
    const title = newPresetName.trim() || `${t.presetDefaultName} ${(config.customPresets?.length || 0) + 1}`;
    const snap = extractPresetSnapshot(config);
    const created: SavedPreset = {
      id: 'custom-' + Date.now().toString(36),
      name: title,
      snapshot: snap,
    };
    updateConfig(
      {
        activePresetId: created.id,
        customPresets: [created, ...(config.customPresets || [])],
        autoSavedUserPreset: snap,
      },
      false
    );
    setNewPresetName('');
  };

  const applyCustomPreset = (preset: SavedPreset) => {
    const backup =
      config.activePresetId === 'user-auto'
        ? extractPresetSnapshot(config)
        : config.autoSavedUserPreset;
    updateConfig(
      {
        ...preset.snapshot,
        activePresetId: preset.id,
        autoSavedUserPreset: backup,
      },
      false
    );
  };

  const overwriteCustomPreset = (id: string) => {
    const snap = extractPresetSnapshot(config);
    updateConfig(
      {
        activePresetId: id,
        customPresets: (config.customPresets || []).map((p) => (p.id === id ? { ...p, snapshot: snap } : p)),
      },
      false
    );
  };

  const deleteCustomPreset = (id: string) => {
    updateConfig(
      {
        customPresets: (config.customPresets || []).filter((p) => p.id !== id),
      },
      false
    );
  };

  const runSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    setSearching(true);
    hostApi.searchTracks(q, Date.now().toString(36));
  };

  const navItems: Array<{ id: Page; label: string; icon: React.FC<{ size?: number }> }> = [
    { id: 'style', label: t.tabStyle, icon: Palette },
    { id: 'lyrics', label: t.tabLyrics, icon: AlignLeft },
    { id: 'widgets', label: t.tabWidgets, icon: LayoutGrid },
    { id: 'tracks', label: t.tabTracks, icon: Music2 },
    { id: 'system', label: t.tabSystem, icon: Monitor },
  ];

  const pageMeta: Record<Page, { title: string; sub: string }> = {
    style: { title: t.tabStyle, sub: t.pageSubStyle },
    lyrics: { title: t.tabLyrics, sub: t.pageSubLyrics },
    widgets: { title: t.tabWidgets, sub: t.pageSubWidgets },
    tracks: { title: t.tabTracks, sub: t.pageSubTracks },
    system: { title: t.tabSystem, sub: t.pageSubSystem },
  };

  return (
    <div className="pref-shell">
      {/* ================= LEFT NAVIGATION SIDEBAR ================= */}
      <aside className="pref-sidebar">
        {/* Brand + RU/EN */}
        <div
          style={{
            padding: '15px 12px 12px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <circle cx="12" cy="12" r="10" stroke="#e4e7ec" strokeWidth="1.6" />
              <circle cx="12" cy="12" r="6" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
              <circle cx="12" cy="12" r="3" fill={activeColor} />
            </svg>
            <span style={{ fontSize: 14, fontWeight: 700, letterSpacing: '-0.02em', color: '#f3f4f6' }}>
              Plastinka
            </span>
          </div>

          <div className="pref-lang" role="group" aria-label="Language">
            <button
              className="pref-lang-btn"
              data-active={lang === 'ru' ? 'true' : 'false'}
              onClick={() => updateConfig({ language: 'ru' }, false)}
            >
              RU
            </button>
            <button
              className="pref-lang-btn"
              data-active={lang === 'en' ? 'true' : 'false'}
              onClick={() => updateConfig({ language: 'en' }, false)}
            >
              EN
            </button>
          </div>
        </div>

        {/* Navigation Links */}
        <nav style={{ padding: '4px 8px', display: 'flex', flexDirection: 'column', gap: 2, flex: 1 }}>
          {navItems.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setPage(id)}
              className="pref-nav-btn"
              data-active={page === id ? 'true' : 'false'}
            >
              <Icon size={15} />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        {/* Quiet Now-Playing Mini Dock */}
        <div
          style={{
            margin: '0 8px 8px',
            padding: 10,
            borderRadius: 9,
            background: '#13151b',
            border: '1px solid rgba(255,255,255,0.06)',
            display: 'flex',
            flexDirection: 'column',
            gap: 9,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <div
              style={{
                width: 36,
                height: 36,
                borderRadius: 6,
                overflow: 'hidden',
                flexShrink: 0,
                background: '#1d2028',
                display: 'grid',
                placeItems: 'center',
              }}
            >
              {media.thumbnailDataUrl ? (
                <img src={media.thumbnailDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              ) : (
                <Disc3 size={16} color="#747a86" />
              )}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#f3f4f6', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {media.hasMedia ? media.title : t.nothingPlaying}
              </div>
              <div style={{ fontSize: 11, color: '#7c828f', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 1 }}>
                {media.hasMedia ? media.artist || media.appName : t.autoCaptureHint}
              </div>
            </div>
          </div>

          {media.hasMedia && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10.5, color: '#7c828f' }}>
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: media.status === 'Playing' ? '#22c55e' : '#6b7280',
                  flexShrink: 0,
                }}
              />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {lyricsLoading ? t.lyricsSearching : lyrics?.found ? lyrics.source : media.appName || t.noLyrics}
              </span>
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
            <button title={t.prevTrack} onClick={() => hostApi.mediaControl('prev')} className="pref-btn-ghost" style={{ padding: 5 }}>
              <SkipBack size={13} />
            </button>
            <button
              title={media.status === 'Playing' ? t.pause : t.play}
              onClick={() => hostApi.mediaControl('toggle')}
              className="pref-btn"
              style={{ flex: 1, padding: '5px 0', background: '#22252f', borderColor: 'rgba(255,255,255,0.09)' }}
            >
              {media.status === 'Playing' ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <button title={t.nextTrack} onClick={() => hostApi.mediaControl('next')} className="pref-btn-ghost" style={{ padding: 5 }}>
              <SkipForward size={13} />
            </button>
            <button
              title={t.refreshMedia}
              onClick={() => {
                hostApi.refreshMedia();
                hostApi.retryLyrics();
              }}
              className="pref-btn-ghost"
              style={{ padding: 5 }}
            >
              <RefreshCw size={12} />
            </button>
          </div>
        </div>

        {/* Clean Bottom Actions */}
        <div
          style={{
            padding: '8px',
            borderTop: '1px solid rgba(255,255,255,0.06)',
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <button className="pref-btn" style={{ width: '100%', justifyContent: 'flex-start', padding: '7px 10px' }} onClick={() => hostApi.setEditMode(true)}>
            <Move size={13} /> {t.arrangeWidgets}
          </button>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              className="pref-btn-ghost"
              style={{ flex: 1, justifyContent: 'center', padding: '6px 8px' }}
              onClick={() => hostApi.hideSettingsWindow()}
            >
              <EyeOff size={13} /> {t.hideToTray}
            </button>
            <button
              className="pref-btn-ghost"
              style={{ padding: '6px 9px', color: '#a87070' }}
              title={t.quit}
              onClick={() => hostApi.exitApp()}
            >
              <Power size={13} />
            </button>
          </div>
        </div>
      </aside>

      {/* ================= RIGHT DETAIL WORKSPACE ================= */}
      <main className="pref-main aura-scroll">
        <div className="pref-container">
          {/* Crisp Page Title */}
          <header style={{ marginBottom: 2 }}>
            <h1 style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.02em', color: '#f3f4f6', lineHeight: 1.2 }}>
              {pageMeta[page].title}
            </h1>
            <p style={{ fontSize: 12, color: '#7c828f', marginTop: 4 }}>{pageMeta[page].sub}</p>
          </header>

          {/* ================= PAGE 1: APPEARANCE ================= */}
          {page === 'style' && (
            <>
              <section>
                <div className="pref-section-label">{t.themesSection}</div>
                <div className="pref-group">
                  <div className="pref-row-col">
                    {/* Compact 4-col preset swatches */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 7 }}>
                      {BUILTIN_PRESETS.map((p) => {
                        const loc = t.presets[p.id];
                        const isActive = config.activePresetId === p.id;
                        return (
                          <button
                            key={p.id}
                            onClick={() => applyBuiltinPreset(p.id)}
                            style={{
                              textAlign: 'left',
                              borderRadius: 8,
                              padding: 7,
                              cursor: 'pointer',
                              border: isActive ? `1.5px solid ${activeColor}` : '1px solid rgba(255,255,255,0.075)',
                              background: isActive ? '#20232d' : '#12141a',
                              color: '#eceef2',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 6,
                              transition: 'border-color 0.12s ease, background 0.12s ease',
                            }}
                          >
                            <div
                              style={{
                                height: 18,
                                borderRadius: 4,
                                background: p.previewGradient,
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'flex-end',
                                padding: '0 4px',
                              }}
                            >
                              {isActive && <Check size={11} color="#ffffff" />}
                            </div>
                            <div style={{ fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                              {loc?.name ?? p.name}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Saved custom presets + auto-backup */}
                    {config.autoSavedUserPreset && (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 2 }}>
                        <span style={{ fontSize: 12, color: '#8b909a' }}>{t.mySettings}</span>
                        <button
                          onClick={applyAutoUserPreset}
                          className={`pref-btn ${config.activePresetId === 'user-auto' ? 'pref-btn-active' : ''}`}
                          style={{ padding: '4px 10px', fontSize: 11.5 }}
                        >
                          {t.restore}
                        </button>
                      </div>
                    )}

                    {config.customPresets && config.customPresets.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        {config.customPresets.map((cp) => {
                          const active = config.activePresetId === cp.id;
                          return (
                            <div
                              key={cp.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '5px 8px',
                                borderRadius: 7,
                                background: active ? '#20232d' : '#12141a',
                                border: active ? `1px solid ${activeColor}` : '1px solid rgba(255,255,255,0.065)',
                              }}
                            >
                              <button
                                onClick={() => applyCustomPreset(cp)}
                                style={{
                                  flex: 1,
                                  textAlign: 'left',
                                  border: 'none',
                                  background: 'transparent',
                                  color: '#eceef2',
                                  fontSize: 12,
                                  fontWeight: 600,
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 6,
                                }}
                              >
                                <Bookmark size={12} color={active ? activeColor : '#747a86'} />
                                {cp.name}
                              </button>
                              <button title={t.updatePresetTitle} onClick={() => overwriteCustomPreset(cp.id)} className="pref-btn-ghost" style={{ padding: 4 }}>
                                <Save size={12} />
                              </button>
                              <button title={t.deleteTitle} onClick={() => deleteCustomPreset(cp.id)} className="pref-btn-ghost" style={{ padding: 4 }}>
                                <X size={12} />
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div style={{ display: 'flex', gap: 6, paddingTop: 2 }}>
                      <input
                        value={newPresetName}
                        onChange={(e) => setNewPresetName(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && saveNamedPreset()}
                        placeholder={t.presetNamePlaceholder}
                        className="pref-input"
                        style={{ flex: 1 }}
                      />
                      <button onClick={saveNamedPreset} className="pref-btn">
                        <Save size={12} /> {t.save}
                      </button>
                    </div>
                  </div>
                </div>
              </section>

              <section>
                <div className="pref-section-label">{t.accentSection}</div>
                <div className="pref-group">
                  <div className="pref-row">
                    <span style={{ fontSize: 13, fontWeight: 500 }}>{t.accentSection}</span>
                    <div className="pref-seg" style={{ gridTemplateColumns: 'repeat(3, auto)' }}>
                      <button className="pref-seg-btn" data-active={config.accentMode === 'windows' ? 'true' : 'false'} onClick={() => updateConfig({ accentMode: 'windows' })}>
                        {t.accentWindows}
                      </button>
                      <button className="pref-seg-btn" data-active={config.accentMode === 'custom' ? 'true' : 'false'} onClick={() => updateConfig({ accentMode: 'custom' })}>
                        {t.accentCustom}
                      </button>
                      <button className="pref-seg-btn" data-active={config.accentMode === 'cover' ? 'true' : 'false'} onClick={() => updateConfig({ accentMode: 'cover' })}>
                        {t.accentCover}
                      </button>
                    </div>
                  </div>
                  {config.accentMode === 'custom' && (
                    <div className="pref-row">
                      <span style={{ fontSize: 12, color: '#7c828f' }}>{t.accentCustom}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {['#ff6b35', '#ef4444', '#8b5cf6', '#06b6d4', '#22c55e', '#eab308'].map((hex) => (
                          <button
                            key={hex}
                            onClick={() => updateConfig({ accentColor: hex })}
                            style={{
                              width: 20,
                              height: 20,
                              borderRadius: '50%',
                              background: hex,
                              border: config.accentColor.toLowerCase() === hex ? '2px solid #ffffff' : '1px solid rgba(255,255,255,0.18)',
                              cursor: 'pointer',
                            }}
                          />
                        ))}
                        <input type="color" value={config.accentColor} onChange={(e) => updateConfig({ accentColor: e.target.value })} style={{ width: 24, height: 22, border: 'none', background: 'transparent', cursor: 'pointer' }} />
                      </div>
                    </div>
                  )}
                  <div className="pref-row">
                    <span style={{ fontSize: 13, fontWeight: 500 }}>{t.vinylCenterSection}</span>
                    <div className="pref-seg" style={{ gridTemplateColumns: 'repeat(4, auto)' }}>
                      {(
                        [
                          ['accent', t.vinylAccent],
                          ['windows', t.vinylWindows],
                          ['custom', t.vinylCustom],
                          ['cover', t.vinylCover],
                        ] as const
                      ).map(([m, lbl]) => (
                        <button
                          key={m}
                          className="pref-seg-btn"
                          style={{ padding: '5px 8px', fontSize: 11.5 }}
                          data-active={config.vinylCenterColorMode === m ? 'true' : 'false'}
                          onClick={() => updateConfig({ vinylCenterColorMode: m })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  {config.vinylCenterColorMode === 'custom' && (
                    <div className="pref-row">
                      <span style={{ fontSize: 12, color: '#7c828f' }}>{t.vinylCustom}</span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {['#ff6b35', '#e63946', '#8338ec', '#3a86ff', '#06d6a0', '#ffb703'].map((hex) => (
                          <button
                            key={hex}
                            onClick={() => updateConfig({ vinylCenterColor: hex })}
                            style={{
                              width: 20,
                              height: 20,
                              borderRadius: '50%',
                              background: hex,
                              border: config.vinylCenterColor.toLowerCase() === hex ? '2px solid #ffffff' : '1px solid rgba(255,255,255,0.18)',
                              cursor: 'pointer',
                            }}
                          />
                        ))}
                        <input type="color" value={config.vinylCenterColor} onChange={(e) => updateConfig({ vinylCenterColor: e.target.value })} style={{ width: 24, height: 22, border: 'none', background: 'transparent', cursor: 'pointer' }} />
                      </div>
                    </div>
                  )}
                  <ToggleRow label={t.vinylShowCover} checked={config.vinylShowCover} onToggle={() => updateConfig({ vinylShowCover: !config.vinylShowCover })} />
                </div>
              </section>

              <section>
                <div className="pref-section-label">{t.bgSection}</div>
                <div className="pref-group">
                  <div className="pref-row">
                    <span style={{ fontSize: 13, fontWeight: 500 }}>{t.bgSection}</span>
                    <div className="pref-seg" style={{ gridTemplateColumns: 'repeat(4, auto)' }}>
                      {(
                        [
                          ['carbon', t.bgCarbon],
                          ['aura', t.bgAura],
                          ['obsidian', t.bgObsidian],
                          ['custom', t.bgCustom],
                        ] as const
                      ).map(([bg, lbl]) => (
                        <button
                          key={bg}
                          className="pref-seg-btn"
                          style={{ padding: '5px 8px', fontSize: 11.5 }}
                          data-active={config.backgroundStyle === bg ? 'true' : 'false'}
                          onClick={() => (bg === 'custom' ? hostApi.pickBackgroundFile() : updateConfig({ backgroundStyle: bg }))}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="pref-row-col">
                    <div style={{ fontSize: 12.5, fontWeight: 500, color: '#c4c8d1' }}>{t.bgAtmosphere}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 5 }}>
                      {(
                        [
                          ['none', t.bgFxNone],
                          ['dust', t.bgFxDust],
                          ['stars', t.bgFxStars],
                          ['rain', t.bgFxRain],
                          ['orbs', t.bgFxOrbs],
                          ['waves', t.bgFxWaves],
                        ] as const
                      ).map(([fx, lbl]) => {
                        const rawFx = config.bgEffect ?? (config.showAmbientDust ? 'dust' : 'none');
                        const activeFx = rawFx === 'grid' ? 'waves' : rawFx;
                        return (
                          <button
                            key={fx}
                            className={`pref-btn ${activeFx === fx ? 'pref-btn-active' : ''}`}
                            style={{ padding: '5px 4px', fontSize: 11 }}
                            onClick={() => updateConfig({ bgEffect: fx, showAmbientDust: fx !== 'none' })}
                          >
                            {lbl}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="pref-row-col">
                    <div style={{ fontSize: 12.5, fontWeight: 500, color: '#c4c8d1' }}>{t.bgTexture}</div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 5 }}>
                      {(
                        [
                          ['none', t.bgPatNone],
                          ['dots', t.bgPatDots],
                          ['grid', t.bgPatGrid],
                          ['noise', t.bgPatNoise],
                          ['vignette', t.bgPatVignette],
                        ] as const
                      ).map(([pat, lbl]) => (
                        <button
                          key={pat}
                          className={`pref-btn ${(config.bgPattern ?? 'dots') === pat ? 'pref-btn-active' : ''}`}
                          style={{ padding: '5px 4px', fontSize: 11 }}
                          onClick={() => updateConfig({ bgPattern: pat })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                  <SliderRow
                    label={t.bgDim}
                    valueText={`${Math.round((config.bgDim ?? 0.45) * 100)}%`}
                    min={0}
                    max={0.9}
                    step={0.05}
                    value={config.bgDim ?? 0.45}
                    onChange={(v) => updateConfig({ bgDim: v })}
                  />
                  {(config.backgroundStyle === 'aura' || config.backgroundStyle === 'custom') && (
                    <SliderRow
                      label={t.bgBlur}
                      valueText={`${Math.round((config.bgBlur ?? 0.55) * 100)}%`}
                      min={0}
                      max={1}
                      step={0.05}
                      value={config.bgBlur ?? 0.55}
                      onChange={(v) => updateConfig({ bgBlur: v })}
                    />
                  )}
                </div>
              </section>
            </>
          )}

          {/* ================= PAGE 2: LYRICS ================= */}
          {page === 'lyrics' && (
            <>
              <section>
                <div className="pref-group">
                  <ToggleRow
                    label={t.showLyrics}
                    checked={config.lyricsStyle !== 'off'}
                    onToggle={() => updateConfig({ lyricsStyle: config.lyricsStyle === 'off' ? 'kinetic' : 'off' })}
                  />
                  {config.lyricsStyle !== 'off' && (
                    <div className="pref-row-col">
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                        {LYRICS_STYLES.map(({ id, icon: Icon, beta }) => {
                          const info = t.lyricsStyles[id];
                          const active = config.lyricsStyle === id;
                          return (
                            <button
                              key={id}
                              onClick={() => updateConfig({ lyricsStyle: id })}
                              style={{
                                textAlign: 'left',
                                padding: '10px 11px',
                                borderRadius: 8,
                                cursor: 'pointer',
                                border: active ? `1px solid ${activeColor}` : '1px solid rgba(255,255,255,0.065)',
                                background: active ? '#1e212b' : '#12141a',
                                color: '#eceef2',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 4,
                                transition: 'border-color 0.12s ease, background 0.12s ease',
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 12.5, fontWeight: 600 }}>
                                  <Icon size={14} color={active ? activeColor : '#8b909a'} />
                                  {info.name}
                                </span>
                                {beta && <span className="pref-tag">{t.expBadge}</span>}
                              </div>
                              <span style={{ fontSize: 11, color: '#7c828f', lineHeight: 1.35 }}>{info.desc}</span>
                            </button>
                          );
                        })}
                      </div>
                      {config.lyricsStyle === 'scatter' && (
                        <div style={{ fontSize: 11.5, color: '#8b909a', padding: '2px 2px 0' }}>{t.scatterHint}</div>
                      )}
                    </div>
                  )}
                </div>
              </section>

              {config.lyricsStyle !== 'off' && (
                <section>
                  <div className="pref-section-label">{t.lyricsHighlightSection}</div>
                  <div className="pref-group">
                    <div className="pref-row">
                      <span style={{ fontSize: 13, fontWeight: 500 }}>{t.lyricsHighlightSection}</span>
                      <div className="pref-seg" style={{ gridTemplateColumns: 'repeat(3, auto)' }}>
                        {(
                          [
                            ['smooth', t.wordSmooth],
                            ['word', t.wordByWord],
                            ['line', t.wordByLine],
                          ] as const
                        ).map(([mode, lbl]) => (
                          <button
                            key={mode}
                            className="pref-seg-btn"
                            data-active={(config.lyricsWordMode || 'smooth') === mode ? 'true' : 'false'}
                            onClick={() => updateConfig({ lyricsWordMode: mode })}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                    <SliderRow
                      label={t.lyricsSizeLabel}
                      valueText={`${Math.round((config.lyricsSize || 1) * 100)}%`}
                      min={0.7}
                      max={1.45}
                      step={0.05}
                      value={config.lyricsSize || 1}
                      onChange={(v) => updateConfig({ lyricsSize: v })}
                    />
                  </div>
                </section>
              )}

              <section>
                <div className="pref-section-label">{t.trackSyncTitle}</div>
                <div className="pref-group">
                  {media.hasMedia && media.trackKey && (() => {
                    const curTrackOff = config.trackOffsetsMs?.[media.trackKey] ?? 0;
                    const nudge = (d: number) =>
                      updateConfig({
                        trackOffsetsMs: {
                          ...(config.trackOffsetsMs ?? {}),
                          [media.trackKey]: Math.max(-25000, Math.min(25000, curTrackOff + d)),
                        },
                      });
                    const reset = () => {
                      const copy = { ...(config.trackOffsetsMs ?? {}) };
                      delete copy[media.trackKey];
                      updateConfig({ trackOffsetsMs: copy });
                    };
                    return (
                      <div className="pref-row-col">
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 500 }}>{t.trackSyncTitle}</div>
                            <div style={{ fontSize: 11.5, color: '#7c828f', marginTop: 2 }}>{t.trackSyncHint}</div>
                          </div>
                          <span style={{ fontSize: 12.5, fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: curTrackOff !== 0 ? activeColor : '#8b909a' }}>
                            {curTrackOff >= 0 ? '+' : ''}
                            {(curTrackOff / 1000).toFixed(2)} {t.secUnit}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 5 }}>
                          <button className="pref-btn" style={{ flex: 1 }} onClick={() => nudge(-1000)}>−1{t.secUnit}</button>
                          <button className="pref-btn" style={{ flex: 1 }} onClick={() => nudge(-200)}>−0.2{t.secUnit}</button>
                          <button className="pref-btn" style={{ flex: 1 }} onClick={() => nudge(200)}>+0.2{t.secUnit}</button>
                          <button className="pref-btn" style={{ flex: 1 }} onClick={() => nudge(1000)}>+1{t.secUnit}</button>
                          {curTrackOff !== 0 && (
                            <button className="pref-btn pref-btn-active" onClick={reset}>0</button>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  <SliderRow
                    label={t.globalSyncTitle}
                    valueText={`${config.lyricsOffsetMs >= 0 ? '+' : ''}${config.lyricsOffsetMs} ${t.msUnit}`}
                    min={-3000}
                    max={3000}
                    step={50}
                    value={config.lyricsOffsetMs}
                    onChange={(v) => updateConfig({ lyricsOffsetMs: Math.round(v) })}
                  />

                  <ToggleRow
                    label={t.aiAlignTitle}
                    sub={t.aiAlignSub}
                    checked={config.aiLyricsAlign !== false}
                    onToggle={() => updateConfig({ aiLyricsAlign: !(config.aiLyricsAlign !== false) })}
                  />

                  {config.aiLyricsAlign !== false && (
                    <div className="pref-row">
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, color: '#eceef2', lineHeight: 1.3 }}>{t.aiDeviceTitle}</div>
                        <div style={{ fontSize: 11.5, color: '#7c828f', marginTop: 2, lineHeight: 1.35 }}>{t.aiDeviceSub}</div>
                      </div>
                      <div className="pref-seg" style={{ gridTemplateColumns: 'repeat(3, auto)', flexShrink: 0 }}>
                        {(
                          [
                            ['gpu', t.aiDevGpu],
                            ['auto', t.aiDevAuto],
                            ['cpu', t.aiDevCpu],
                          ] as const
                        ).map(([dev, lbl]) => (
                          <button
                            key={dev}
                            className="pref-seg-btn"
                            data-active={(config.aiLyricsDevice || 'gpu') === dev ? 'true' : 'false'}
                            onClick={() => updateConfig({ aiLyricsDevice: dev }, false)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="pref-row">
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9, minWidth: 0 }}>
                      <span
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          marginTop: 5,
                          flexShrink: 0,
                          background: browserBridgeConnected || media.source === 'browser' ? '#22c55e' : '#f59e0b',
                        }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 500, color: '#eceef2', lineHeight: 1.3 }}>
                          {browserBridgeConnected || media.source === 'browser' ? t.extTitleConnected : t.extTitleIdle}
                        </div>
                        <div style={{ fontSize: 11.5, color: '#7c828f', marginTop: 2, lineHeight: 1.35 }}>
                          {browserBridgeConnected || media.source === 'browser' ? t.extSubConnected : t.extSubIdle}
                        </div>
                      </div>
                    </div>
                    <button
                      className="pref-btn"
                      style={{ flexShrink: 0 }}
                      onClick={() => hostApi.openExtensionFolder()}
                    >
                      <FolderOpen size={13} /> {t.extOpenFolder}
                    </button>
                  </div>
                </div>
              </section>
            </>
          )}

          {/* ================= PAGE 3: WIDGETS & VISUALS ================= */}
          {page === 'widgets' && (() => {
            const wItems = [
              { id: 'visualizer' as const, label: t.widgetVisualizer, on: config.visualizerStyle !== 'off' },
              { id: 'player' as const, label: t.widgetPlayer, on: config.showFloatingPlayer },
              { id: 'clock' as const, label: t.widgetClock, on: config.showClock },
              { id: 'trackDock' as const, label: t.widgetTrackDock, on: config.showTrackDock },
              { id: 'vuMeter' as const, label: t.widgetVuMeter, on: config.showVuMeter },
              { id: 'weather' as const, label: t.widgetWeather, on: config.showWeather },
              { id: 'sysStats' as const, label: t.widgetSysStats, on: config.showSystemStats },
            ];

            const curMeta = config.widgetSettings?.[selectedWidget] ?? { scale: 1, opacity: 1 };
            const setMeta = (patch: { scale?: number; opacity?: number }) =>
              updateConfig({
                widgetSettings: {
                  ...(config.widgetSettings ?? {}),
                  [selectedWidget]: { ...curMeta, ...patch },
                },
              });

            return (
              <>
                <section>
                  <div className="pref-section-label">{t.pickWidget}</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 10 }}>
                    {wItems.map((w) => (
                      <button
                        key={w.id}
                        onClick={() => setSelectedWidget(w.id)}
                        className={`pref-btn ${selectedWidget === w.id ? 'pref-btn-active' : ''}`}
                        style={{ opacity: w.on ? 1 : 0.6 }}
                      >
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: w.on ? '#22c55e' : '#555b66' }} />
                        {w.label}
                      </button>
                    ))}
                  </div>

                  <div className="pref-group">
                    {selectedWidget === 'visualizer' && (
                      <>
                        <ToggleRow
                          label={t.showVisualizer}
                          checked={config.visualizerStyle !== 'off'}
                          onToggle={() => updateConfig({ visualizerStyle: config.visualizerStyle === 'off' ? 'vinyl' : 'off' })}
                        />
                        <div className="pref-row-col">
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                            {(
                              [
                                ['vinyl', t.visVinyl],
                                ['cassette', t.visCassette],
                                ['cd', t.visCd],
                                ['orb', t.visOrb],
                                ['radial', t.visRadial],
                                ['bars', t.visBars],
                              ] as const
                            ).map(([k, lbl]) => (
                              <button
                                key={k}
                                className={`pref-btn ${config.visualizerStyle === k ? 'pref-btn-active' : ''}`}
                                onClick={() => updateConfig({ visualizerStyle: k })}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    {selectedWidget === 'player' && (
                      <>
                        <ToggleRow label={t.showPlayer} checked={config.showFloatingPlayer} onToggle={() => updateConfig({ showFloatingPlayer: !config.showFloatingPlayer })} />
                        <div className="pref-row">
                          <span style={{ fontSize: 13, fontWeight: 500 }}>{t.widgetPlayer}</span>
                          <div className="pref-seg" style={{ gridTemplateColumns: 'repeat(3, auto)' }}>
                            {(
                              [
                                ['compact', t.playerCompact],
                                ['bar', t.playerBar],
                                ['full', t.playerFull],
                              ] as const
                            ).map(([k, lbl]) => (
                              <button
                                key={k}
                                className="pref-seg-btn"
                                data-active={(config.playerStyle || 'compact') === k ? 'true' : 'false'}
                                onClick={() => updateConfig({ playerStyle: k })}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    {selectedWidget === 'clock' && (
                      <>
                        <ToggleRow label={t.showClock} checked={config.showClock} onToggle={() => updateConfig({ showClock: !config.showClock })} />
                        <div className="pref-row">
                          <span style={{ fontSize: 13, fontWeight: 500 }}>{t.widgetClock}</span>
                          <div className="pref-seg" style={{ gridTemplateColumns: 'repeat(2, auto)' }}>
                            {(
                              [
                                ['large', t.clockLarge],
                                ['minimal', t.clockMinimal],
                              ] as const
                            ).map(([k, lbl]) => (
                              <button
                                key={k}
                                className="pref-seg-btn"
                                data-active={(config.clockStyle || 'large') === k ? 'true' : 'false'}
                                onClick={() => updateConfig({ clockStyle: k })}
                              >
                                {lbl}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    {selectedWidget === 'trackDock' && (
                      <ToggleRow label={t.showTrackDock} checked={config.showTrackDock} onToggle={() => updateConfig({ showTrackDock: !config.showTrackDock })} />
                    )}
                    {selectedWidget === 'vuMeter' && (
                      <ToggleRow label={t.showVuMeter} sub={t.vuMeterSub} checked={config.showVuMeter} onToggle={() => updateConfig({ showVuMeter: !config.showVuMeter })} />
                    )}
                    {selectedWidget === 'weather' && (
                      <ToggleRow label={t.showWeather} checked={config.showWeather} onToggle={() => updateConfig({ showWeather: !config.showWeather })} />
                    )}
                    {selectedWidget === 'sysStats' && (
                      <ToggleRow label={t.showSysStats} checked={config.showSystemStats} onToggle={() => updateConfig({ showSystemStats: !config.showSystemStats })} />
                    )}

                    <SliderRow
                      label={t.widgetScale}
                      valueText={`${Math.round(curMeta.scale * 100)}%`}
                      min={0.55}
                      max={1.55}
                      step={0.05}
                      value={curMeta.scale}
                      onChange={(v) => setMeta({ scale: v })}
                    />
                    <SliderRow
                      label={t.widgetOpacity}
                      valueText={`${Math.round(curMeta.opacity * 100)}%`}
                      min={0.2}
                      max={1.0}
                      step={0.05}
                      value={curMeta.opacity}
                      onChange={(v) => setMeta({ opacity: v })}
                    />
                  </div>
                </section>

                <section>
                  <div className="pref-section-label">{t.edgeGlowTitle}</div>
                  <div className="pref-group">
                    <ToggleRow
                      label={t.edgeGlowTitle}
                      sub={t.edgeGlowSub}
                      checked={config.edgeGlowEnabled}
                      onToggle={() => updateConfig({ edgeGlowEnabled: !config.edgeGlowEnabled })}
                    />
                    {config.edgeGlowEnabled && (
                      <>
                        <div className="pref-row-col">
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                            {(
                              [
                                ['snake', t.glowSnake],
                                ['contour', t.glowContour],
                                ['aurora', t.glowAurora],
                                ['ripple', t.glowRipple],
                                ['ambilight', t.glowAmbilight],
                                ['corners', t.glowCorners],
                              ] as const
                            ).map(([s, lbl]) => {
                              const activeGlow = config.edgeGlowStyle === 'horizon' ? 'snake' : config.edgeGlowStyle;
                              return (
                                <button
                                  key={s}
                                  className={`pref-btn ${activeGlow === s ? 'pref-btn-active' : ''}`}
                                  style={{ padding: '5px 6px', fontSize: 11.5 }}
                                  onClick={() => updateConfig({ edgeGlowStyle: s })}
                                >
                                  {lbl}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        <SliderRow
                          label={t.glowBrightness}
                          valueText={`${Math.round(config.edgeGlowIntensity * 100)}%`}
                          min={0.2}
                          max={1.5}
                          step={0.05}
                          value={config.edgeGlowIntensity}
                          onChange={(v) => updateConfig({ edgeGlowIntensity: v })}
                        />
                        <SliderRow
                          label={t.glowThickness}
                          valueText={`${Math.round((config.edgeGlowThickness ?? 1.0) * 100)}%`}
                          min={0.4}
                          max={1.8}
                          step={0.05}
                          value={config.edgeGlowThickness ?? 1.0}
                          onChange={(v) => updateConfig({ edgeGlowThickness: v })}
                        />
                      </>
                    )}
                    <SliderRow
                      label={t.audioSensitivity}
                      valueText={`${Math.round(config.visualizerSensitivity * 100)}%`}
                      min={0.5}
                      max={2.2}
                      step={0.05}
                      value={config.visualizerSensitivity}
                      onChange={(v) => updateConfig({ visualizerSensitivity: v })}
                    />
                    <div className="pref-row">
                      <button className="pref-btn pref-btn-active" onClick={() => hostApi.setEditMode(true)}>
                        <Move size={13} /> {t.arrangeWidgets}
                      </button>
                      <button className="pref-btn" onClick={() => updateConfig({ widgetPositions: {}, widgetSettings: {} })}>
                        <RotateCcw size={13} /> {t.resetPositions}
                      </button>
                    </div>
                  </div>
                </section>
              </>
            );
          })()}

          {/* ================= PAGE 4: MUSIC & AUDIO SOURCE ================= */}
          {page === 'tracks' && (
            <>
              <section>
                <div className="pref-section-label">{t.extSection}</div>
                <div className="pref-group">
                  <div className="pref-row">
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
                      <span
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          marginTop: 5,
                          flexShrink: 0,
                          background: browserBridgeConnected || media.source === 'browser' ? '#22c55e' : '#f59e0b',
                        }}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: '#eceef2', lineHeight: 1.3 }}>
                          {browserBridgeConnected || media.source === 'browser' ? t.extTitleConnected : t.extTitleIdle}
                        </div>
                        <div style={{ fontSize: 11.5, color: '#8b909a', marginTop: 3, lineHeight: 1.4 }}>
                          {browserBridgeConnected || media.source === 'browser' ? t.extSubConnected : t.extSubIdle}
                        </div>
                      </div>
                    </div>
                    <button
                      className="pref-btn pref-btn-active"
                      style={{ flexShrink: 0 }}
                      onClick={() => hostApi.openExtensionFolder()}
                    >
                      <FolderOpen size={13} /> {t.extOpenFolder}
                    </button>
                  </div>
                  <div className="pref-row" style={{ paddingTop: 8, paddingBottom: 9 }}>
                    <code style={{ fontSize: 11, color: '#8b909a', fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', lineHeight: 1.45 }}>
                      {t.extInstallHint}
                    </code>
                  </div>
                </div>
              </section>

              {media.sessions.length > 0 && (
                <section>
                  <div className="pref-section-label">{t.audioSource}</div>
                  <div className="pref-group">
                    <button
                      onClick={() => {
                        updateConfig({ selectedSessionId: 'auto' });
                        hostApi.selectSession('auto');
                      }}
                      className="pref-row"
                      style={{ width: '100%', border: 'none', background: 'transparent', color: '#eceef2', cursor: 'pointer', textAlign: 'left' }}
                    >
                      <span style={{ fontSize: 13, fontWeight: config.selectedSessionId === 'auto' ? 600 : 500 }}>{t.autoAnyPlayer}</span>
                      {config.selectedSessionId === 'auto' && <Check size={14} color={activeColor} />}
                    </button>
                    {media.sessions.map((s) => {
                      const active = s.isActive && config.selectedSessionId !== 'auto';
                      return (
                        <button
                          key={s.id}
                          onClick={() => {
                            updateConfig({ selectedSessionId: s.id });
                            hostApi.selectSession(s.id);
                          }}
                          className="pref-row"
                          style={{
                            width: '100%',
                            border: 'none',
                            borderTop: '1px solid rgba(255,255,255,0.055)',
                            background: 'transparent',
                            color: '#eceef2',
                            cursor: 'pointer',
                            textAlign: 'left',
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: active ? 600 : 500 }}>{s.appName}</div>
                            {s.title && (
                              <div style={{ fontSize: 11.5, color: '#7c828f', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 360 }}>
                                {s.title}
                              </div>
                            )}
                          </div>
                          {active && <Check size={14} color={activeColor} />}
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              <section>
                <div className="pref-section-label">{t.savedTracks} ({config.pinnedTracks.length})</div>
                <div className="pref-group">
                  <div className="pref-row-col">
                    <form onSubmit={runSearch} style={{ display: 'flex', gap: 6 }}>
                      <input
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={t.searchPlaceholder}
                        className="pref-input"
                        style={{ flex: 1 }}
                      />
                      <button type="submit" className="pref-btn">
                        <Search size={13} /> {searching ? '...' : t.find}
                      </button>
                      <button type="button" className="pref-btn" onClick={() => hostApi.pickLocalAudioFile()}>
                        <FolderOpen size={13} /> {t.addMp3}
                      </button>
                    </form>

                    {searchResults.length > 0 && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {searchResults.slice(0, 5).map((r) => {
                          const item: QuickTrackItem = {
                            id: r.id,
                            title: r.title,
                            artist: r.artist,
                            query: `${r.artist} ${r.title}`.trim(),
                            url: r.url,
                            artworkUrl: r.artworkUrl,
                            source: 'ytmusic',
                            durationSec: r.durationSec,
                          };
                          return (
                            <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 7, background: '#12141a' }}>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 12.5, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</div>
                                <div style={{ fontSize: 11, color: '#7c828f' }}>{r.artist}</div>
                              </div>
                              <button className="pref-btn" style={{ padding: '4px 8px' }} onClick={() => hostApi.playTrack(item, config.preferredLauncher)}>
                                <Play size={11} />
                              </button>
                              <button className="pref-btn" style={{ padding: '4px 8px' }} onClick={() => hostApi.pinTrack(item)}>
                                {t.addFavoriteBtn}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {config.pinnedTracks.length === 0 ? (
                    <div className="pref-row" style={{ justifyContent: 'center', color: '#7c828f', fontSize: 12 }}>
                      {t.savedTracksEmpty}
                    </div>
                  ) : (
                    config.pinnedTracks.map((tr) => (
                      <div key={tr.id} className="pref-row">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                          <button className="pref-btn" style={{ padding: 5 }} onClick={() => hostApi.playTrack(tr, config.preferredLauncher)}>
                            <Play size={11} />
                          </button>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 12.5, fontWeight: 500, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tr.title}</div>
                            <div style={{ fontSize: 11, color: '#7c828f' }}>{tr.artist}</div>
                          </div>
                        </div>
                        <button className="pref-btn-ghost" style={{ padding: 5 }} onClick={() => hostApi.unpinTrack(tr.id)}>
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </>
          )}

          {/* ================= PAGE 5: DISPLAY & SYSTEM ================= */}
          {page === 'system' && (
            <>
              <section>
                <div className="pref-section-label">{t.monitorsSection}</div>
                <div className="pref-group">
                  <button
                    onClick={() => hostApi.setMonitorConfig('all', '')}
                    className="pref-row"
                    style={{ width: '100%', border: 'none', background: 'transparent', color: '#eceef2', cursor: 'pointer', textAlign: 'left' }}
                  >
                    <span style={{ fontSize: 13, fontWeight: config.monitorMode === 'all' ? 600 : 500 }}>{t.monitorsAll}</span>
                    {config.monitorMode === 'all' && <Check size={14} color={activeColor} />}
                  </button>
                  <button
                    onClick={() => hostApi.setMonitorConfig('primary', '')}
                    className="pref-row"
                    style={{ width: '100%', border: 'none', borderTop: '1px solid rgba(255,255,255,0.055)', background: 'transparent', color: '#eceef2', cursor: 'pointer', textAlign: 'left' }}
                  >
                    <span style={{ fontSize: 13, fontWeight: config.monitorMode === 'primary' ? 600 : 500 }}>{t.monitorsPrimary}</span>
                    {config.monitorMode === 'primary' && <Check size={14} color={activeColor} />}
                  </button>
                  {monitors.map((m) => {
                    const active = config.monitorMode === 'single' && config.selectedMonitorId === m.id;
                    return (
                      <button
                        key={m.id}
                        onClick={() => hostApi.setMonitorConfig('single', m.id)}
                        className="pref-row"
                        style={{ width: '100%', border: 'none', borderTop: '1px solid rgba(255,255,255,0.055)', background: 'transparent', color: '#eceef2', cursor: 'pointer', textAlign: 'left' }}
                      >
                        <span style={{ fontSize: 13, fontWeight: active ? 600 : 500 }}>{m.name}</span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12, color: '#7c828f', fontVariantNumeric: 'tabular-nums' }}>
                          {m.width}×{m.height}
                          {active && <Check size={14} color={activeColor} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section>
                <div className="pref-section-label">{t.displayModeSection}</div>
                <div className="pref-group">
                  <button
                    onClick={() => hostApi.setDesktopMode('wallpaper')}
                    className="pref-row"
                    style={{ width: '100%', border: 'none', background: 'transparent', color: '#eceef2', cursor: 'pointer', textAlign: 'left' }}
                  >
                    <span style={{ fontSize: 13, fontWeight: config.desktopMode === 'wallpaper' ? 600 : 500 }}>{t.modeWallpaper}</span>
                    {config.desktopMode === 'wallpaper' && <Check size={14} color={activeColor} />}
                  </button>
                  <button
                    onClick={() => hostApi.setDesktopMode('overlay')}
                    className="pref-row"
                    style={{ width: '100%', border: 'none', borderTop: '1px solid rgba(255,255,255,0.055)', background: 'transparent', color: '#eceef2', cursor: 'pointer', textAlign: 'left' }}
                  >
                    <span style={{ fontSize: 13, fontWeight: config.desktopMode === 'overlay' ? 600 : 500 }}>{t.modeOverlay}</span>
                    {config.desktopMode === 'overlay' && <Check size={14} color={activeColor} />}
                  </button>
                  <ToggleRow
                    label={t.autoHideTaskbar}
                    sub={t.autoHideTaskbarSub}
                    checked={Boolean(config.autoHideTaskbar)}
                    onToggle={() => updateConfig({ autoHideTaskbar: !config.autoHideTaskbar }, false)}
                  />
                </div>
              </section>

              <section>
                <div className="pref-section-label">{t.tabSystem}</div>
                <div className="pref-group">
                  <ToggleRow
                    label={t.pauseWallpaper}
                    sub={t.pauseWallpaperSub}
                    checked={wallpaperPaused}
                    onToggle={() => {
                      const next = !wallpaperPaused;
                      setWallpaperPaused(next);
                      hostApi.setWallpaperPaused(next);
                    }}
                  />
                  <ToggleRow
                    label={t.ecoFps}
                    sub={t.ecoFpsSub}
                    checked={config.ecoFpsMode}
                    onToggle={() => updateConfig({ ecoFpsMode: !config.ecoFpsMode })}
                  />
                  <ToggleRow
                    label={t.autoPauseFs}
                    sub={t.autoPauseFsSub}
                    checked={config.autoPauseFullscreen}
                    onToggle={() => updateConfig({ autoPauseFullscreen: !config.autoPauseFullscreen })}
                  />
                  <ToggleRow
                    label={t.autoStartWin}
                    checked={autoStart}
                    onToggle={() => hostApi.setAutoStart(!autoStart)}
                  />
                </div>
              </section>
            </>
          )}
        </div>
      </main>
    </div>
  );
};
