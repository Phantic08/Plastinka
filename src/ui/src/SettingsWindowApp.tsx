import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlignLeft,
  BookmarkPlus,
  Check,
  Code2,
  Disc3,
  EyeOff,
  FolderOpen,
  Layers,
  ListMusic,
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
  Sliders,
  Sparkles,
  Star,
  Terminal,
  Trash2,
  Type,
  X,
  Zap,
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

type Tab = 'style' | 'lyrics' | 'widgets' | 'tracks' | 'system';

const ToggleRow: React.FC<{ label: string; sub?: string; checked: boolean; onToggle: () => void }> = ({
  label,
  sub,
  checked,
  onToggle,
}) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: 12.5, fontWeight: 600, color: '#f8fafc', lineHeight: 1.25 }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.50)', marginTop: 2, lineHeight: 1.35 }}>{sub}</div>}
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
  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
      <span style={{ color: 'rgba(255,255,255,0.82)', fontWeight: 500 }}>{label}</span>
      <span style={{ color: 'rgba(255,255,255,0.58)', fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>{valueText}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="aura-slider"
    />
  </div>
);

const LYRICS_CARD_ORDER: Array<{
  id: Exclude<LyricsStyle, 'off'>;
  icon: React.FC<{ size?: number; color?: string }>;
  experimental?: boolean;
}> = [
  { id: 'kinetic', icon: Type },
  { id: 'poster', icon: AlignLeft },
  { id: 'scatter', icon: Sparkles, experimental: true },
  { id: 'typewriter', icon: Terminal },
  { id: 'chat', icon: MessageCircle },
  { id: 'karaoke', icon: ListMusic },
  { id: 'editorial', icon: MessageSquareQuote },
  { id: 'code', icon: Code2 },
];

export const SettingsWindowApp: React.FC = () => {
  const inHost = isWebViewHost();
  const [tab, setTab] = useState<Tab>('style');
  const [selectedWidget, setSelectedWidget] = useState<
    'visualizer' | 'player' | 'trackDock' | 'clock' | 'vuMeter' | 'weather' | 'sysStats'
  >('visualizer');
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  const [media, setMedia] = useState<MediaState>(EMPTY_MEDIA);
  const [lyrics, setLyrics] = useState<LyricsPayload | null>(null);
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [windowsAccentColor, setWindowsAccentColor] = useState('#0078d4');
  const [autoStart, setAutoStart] = useState(false);
  const [wallpaperPaused, setWallpaperPaused] = useState(false);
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
        case 'media':
          setMedia(payload as MediaState);
          break;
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

  const setLanguage = (nextLang: UiLanguage) => {
    if (lang === nextLang) return;
    updateConfig({ language: nextLang }, false);
  };

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: `radial-gradient(ellipse 90% 42% at 50% -10%, rgba(${activeRgb}, 0.16) 0%, rgba(10, 12, 18, 0) 65%), linear-gradient(180deg, #0c0f17 0%, #06070c 100%)`,
        color: '#f4f6fb',
        overflow: 'hidden',
      }}
    >
      {/* Top Studio Header with RU | EN Switcher */}
      <div
        style={{
          padding: '12px 16px 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          borderBottom: '1px solid rgba(255,255,255,0.075)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div
            className={media.status === 'Playing' ? 'vinyl-spin-layer' : undefined}
            style={{
              width: 34,
              height: 34,
              borderRadius: '50%',
              background: 'radial-gradient(circle at 35% 35%, #232736 0%, #0b0d14 70%)',
              border: `2px solid ${activeColor}`,
              boxShadow: `0 0 18px rgba(${activeRgb}, 0.35)`,
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            <div style={{ width: 11, height: 11, borderRadius: '50%', background: activeColor, display: 'grid', placeItems: 'center' }}>
              <div style={{ width: 3, height: 3, borderRadius: '50%', background: '#090b12' }} />
            </div>
          </div>
          <div>
            <div style={{ fontFamily: 'var(--font-display)', fontSize: 15.5, fontWeight: 800, letterSpacing: '-0.025em', lineHeight: 1.1 }}>
              Plastinka
            </div>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.52)', marginTop: 1 }}>{t.brandSubtitle}</div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {/* Instant RU | EN Language Switcher */}
          <div className="lang-pill" role="group" aria-label="Language">
            <button className="lang-pill-btn" data-active={lang === 'ru' ? 'true' : 'false'} onClick={() => setLanguage('ru')}>
              RU
            </button>
            <button className="lang-pill-btn" data-active={lang === 'en' ? 'true' : 'false'} onClick={() => setLanguage('en')}>
              EN
            </button>
          </div>

          <button onClick={() => hostApi.hideSettingsWindow()} className="aura-btn aura-btn-accent" style={{ padding: '6px 11px', borderRadius: 10 }}>
            <EyeOff size={13} /> {t.hideToTray}
          </button>
        </div>
      </div>

      {/* Hero Now Playing Glass Card */}
      <div style={{ padding: '12px 16px 8px' }}>
        <div
          style={{
            borderRadius: 17,
            padding: 12,
            background: `linear-gradient(125deg, rgba(${activeRgb}, 0.14) 0%, rgba(255,255,255,0.04) 55%, rgba(255,255,255,0.02) 100%)`,
            border: `1px solid rgba(${activeRgb}, 0.24)`,
            boxShadow: '0 10px 26px rgba(0, 0, 0, 0.34), inset 0 1px 0 rgba(255,255,255,0.09)',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 13,
              overflow: 'hidden',
              flexShrink: 0,
              background: `linear-gradient(135deg, rgba(${activeRgb}, 0.55), #161925)`,
              boxShadow: `0 6px 18px rgba(0,0,0,0.45)`,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {media.thumbnailDataUrl ? (
              <img src={media.thumbnailDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={24} color="rgba(255,255,255,0.8)" />
            )}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 3, flexWrap: 'wrap' }}>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: media.status === 'Playing' ? '#34d399' : '#fbbf24',
                  boxShadow: media.status === 'Playing' ? '0 0 8px rgba(52,211,153,0.75)' : undefined,
                }}
              />
              <span style={{ fontSize: 10.5, fontWeight: 600, color: 'rgba(255,255,255,0.68)' }}>
                {media.hasMedia ? media.appName || t.playerDefault : t.nothingPlaying}
              </span>
              {media.hasMedia && (
                <span
                  style={{
                    fontSize: 10,
                    fontWeight: 600,
                    padding: '1px 6px',
                    borderRadius: 999,
                    background: lyrics?.found ? 'rgba(52, 211, 153, 0.14)' : 'rgba(255,255,255,0.06)',
                    color: lyrics?.found ? '#34d399' : 'rgba(255,255,255,0.48)',
                  }}
                >
                  {lyricsLoading ? t.lyricsSearching : lyrics?.found ? lyrics.source : t.noLyrics}
                </span>
              )}
            </div>

            <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: '#ffffff' }}>
              {media.hasMedia ? media.title : t.startAnyPlayer}
            </div>
            <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.58)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginTop: 1 }}>
              {media.hasMedia ? media.artist || t.activePlayer : t.autoCaptureHint}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
            <button title={t.prevTrack} onClick={() => hostApi.mediaControl('prev')} className="icon-circle-btn" style={{ width: 29, height: 29 }}>
              <SkipBack size={13} />
            </button>
            <button
              title={media.status === 'Playing' ? t.pause : t.play}
              onClick={() => hostApi.mediaControl('toggle')}
              style={{
                width: 35,
                height: 35,
                borderRadius: '50%',
                border: 'none',
                background: '#ffffff',
                color: '#090b12',
                display: 'grid',
                placeItems: 'center',
                cursor: 'pointer',
                boxShadow: `0 0 16px rgba(${activeRgb}, 0.42)`,
              }}
            >
              {media.status === 'Playing' ? <Pause size={14} fill="#090b12" /> : <Play size={14} fill="#090b12" style={{ marginLeft: 1 }} />}
            </button>
            <button title={t.nextTrack} onClick={() => hostApi.mediaControl('next')} className="icon-circle-btn" style={{ width: 29, height: 29 }}>
              <SkipForward size={13} />
            </button>
            <button
              title={t.refreshMedia}
              onClick={() => {
                hostApi.refreshMedia();
                hostApi.retryLyrics();
              }}
              className="icon-circle-btn"
              style={{ width: 28, height: 28 }}
            >
              <RefreshCw size={12} />
            </button>
          </div>
        </div>
      </div>

      {/* 5-Tab Clean Segmented Navigation */}
      <div style={{ padding: '4px 16px 10px' }}>
        <div className="studio-seg-bar" style={{ gridTemplateColumns: 'repeat(5, 1fr)' }}>
          {(
            [
              ['style', t.tabStyle, Palette],
              ['lyrics', t.tabLyrics, MessageSquareQuote],
              ['widgets', t.tabWidgets, Sliders],
              ['tracks', t.tabTracks, Music2],
              ['system', t.tabSystem, Monitor],
            ] as const
          ).map(([k, lbl, Icon]) => (
            <button key={k} onClick={() => setTab(k)} className="studio-seg-btn" data-active={tab === k ? 'true' : 'false'}>
              <Icon size={13} />
              <span>{lbl}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Body */}
      <div className="aura-scroll" style={{ flex: 1, overflowY: 'auto', padding: '2px 16px 16px', display: 'flex', flexDirection: 'column', gap: 13 }}>
        {/* ================= TAB 1: LOOK & STYLE ================= */}
        {tab === 'style' && (
          <>
            <div className="studio-card">
              <div className="studio-section-title">
                <Palette size={12} color={activeColor} /> {t.themesSection}
              </div>

              {config.autoSavedUserPreset && (
                <button
                  onClick={applyAutoUserPreset}
                  className={`aura-btn ${config.activePresetId === 'user-auto' ? 'aura-btn-accent' : ''}`}
                  style={{ width: '100%', justifyContent: 'space-between', padding: '9px 12px', borderRadius: 12 }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 700 }}>
                    <Star size={13} fill={config.activePresetId === 'user-auto' ? 'currentColor' : 'none'} />
                    {t.mySettings}
                  </span>
                  <span style={{ fontSize: 10.5, opacity: 0.72 }}>{t.restore}</span>
                </button>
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
                          padding: '6px 9px',
                          borderRadius: 12,
                          background: active ? `rgba(${activeRgb}, 0.22)` : 'rgba(255,255,255,0.045)',
                          border: active ? `1px solid ${activeColor}` : '1px solid rgba(255,255,255,0.08)',
                        }}
                      >
                        <button
                          onClick={() => applyCustomPreset(cp)}
                          style={{
                            flex: 1,
                            textAlign: 'left',
                            border: 'none',
                            background: 'transparent',
                            color: '#fff',
                            fontSize: 12.5,
                            fontWeight: 700,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <BookmarkPlus size={12} color={activeColor} />
                          {cp.name}
                        </button>
                        <button title={t.updatePresetTitle} onClick={() => overwriteCustomPreset(cp.id)} className="icon-circle-btn" style={{ width: 25, height: 25 }}>
                          <Save size={11} />
                        </button>
                        <button title={t.deleteTitle} onClick={() => deleteCustomPreset(cp.id)} className="icon-circle-btn" style={{ width: 25, height: 25 }}>
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && saveNamedPreset()}
                  placeholder={t.presetNamePlaceholder}
                  style={{
                    flex: 1,
                    background: 'rgba(255,255,255,0.055)',
                    border: '1px solid rgba(255,255,255,0.11)',
                    borderRadius: 11,
                    padding: '8px 11px',
                    color: '#fff',
                    fontSize: 12,
                    outline: 'none',
                  }}
                />
                <button onClick={saveNamedPreset} className="aura-btn aura-btn-accent" style={{ padding: '7px 12px', borderRadius: 11 }}>
                  <Save size={13} /> {t.save}
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                {BUILTIN_PRESETS.map((p) => {
                  const loc = t.presets[p.id];
                  const isActive = config.activePresetId === p.id;
                  return (
                    <button
                      key={p.id}
                      onClick={() => applyBuiltinPreset(p.id)}
                      style={{
                        textAlign: 'left',
                        borderRadius: 13,
                        padding: 9,
                        cursor: 'pointer',
                        border: isActive ? `1.5px solid ${activeColor}` : '1px solid rgba(255,255,255,0.09)',
                        background: isActive ? `rgba(${activeRgb}, 0.12)` : 'rgba(255,255,255,0.035)',
                        color: '#fff',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        transition: 'border-color 0.14s ease, background 0.14s ease',
                      }}
                    >
                      <div style={{ height: 24, borderRadius: 7, background: p.previewGradient, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 7px' }}>
                        <span style={{ fontSize: 9.5, fontWeight: 700, background: 'rgba(0,0,0,0.52)', padding: '2px 6px', borderRadius: 999 }}>
                          {loc?.badge ?? p.badge}
                        </span>
                        {isActive && <Check size={12} color="#ffffff" />}
                      </div>
                      <div style={{ fontSize: 12.5, fontWeight: 700 }}>{loc?.name ?? p.name}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Accent Color & Vinyl Center */}
            <div className="studio-card">
              <div className="studio-section-title">{t.accentSection}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
                <button className={`aura-btn ${config.accentMode === 'windows' ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ accentMode: 'windows' })}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: windowsAccentColor, border: '1px solid rgba(255,255,255,0.8)' }} />
                  {t.accentWindows}
                </button>
                <button className={`aura-btn ${config.accentMode === 'custom' ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ accentMode: 'custom' })}>
                  {t.accentCustom}
                </button>
                <button className={`aura-btn ${config.accentMode === 'cover' ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ accentMode: 'cover' })}>
                  {t.accentCover}
                </button>
              </div>
              {config.accentMode === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  {['#ff6b35', '#ff3b6b', '#7c5cff', '#00b4d8', '#2de39b', '#ffd166'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() => updateConfig({ accentColor: hex })}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 8,
                        background: hex,
                        border: config.accentColor.toLowerCase() === hex ? '2px solid #fff' : '1px solid rgba(255,255,255,0.2)',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                  <input type="color" value={config.accentColor} onChange={(e) => updateConfig({ accentColor: e.target.value })} style={{ width: 28, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }} />
                </div>
              )}

              <div style={{ height: 1, background: 'rgba(255,255,255,0.06)', margin: '2px 0' }} />

              <div className="studio-section-title">
                <Disc3 size={12} color={activeColor} /> {t.vinylCenterSection}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5 }}>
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
                    className={`aura-btn ${config.vinylCenterColorMode === m ? 'aura-btn-accent' : ''}`}
                    style={{ padding: '6px 5px', fontSize: 11 }}
                    onClick={() => updateConfig({ vinylCenterColorMode: m })}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              {config.vinylCenterColorMode === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  {['#ff6b35', '#e63946', '#8338ec', '#3a86ff', '#06d6a0', '#ffb703', '#f72585'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() => updateConfig({ vinylCenterColor: hex })}
                      style={{
                        width: 23,
                        height: 23,
                        borderRadius: '50%',
                        background: hex,
                        border: config.vinylCenterColor.toLowerCase() === hex ? '2px solid #fff' : '1px solid rgba(255,255,255,0.2)',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                  <input type="color" value={config.vinylCenterColor} onChange={(e) => updateConfig({ vinylCenterColor: e.target.value })} style={{ width: 28, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }} />
                </div>
              )}
              <ToggleRow label={t.vinylShowCover} checked={config.vinylShowCover} onToggle={() => updateConfig({ vinylShowCover: !config.vinylShowCover })} />
            </div>

            {/* Edge Lighting */}
            <div className="studio-card">
              <ToggleRow
                label={t.edgeGlowTitle}
                sub={t.edgeGlowSub}
                checked={config.edgeGlowEnabled}
                onToggle={() => updateConfig({ edgeGlowEnabled: !config.edgeGlowEnabled })}
              />
              {config.edgeGlowEnabled && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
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
                        <button key={s} className={`aura-btn ${activeGlow === s ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ edgeGlowStyle: s })}>
                          <Zap size={11} /> {lbl}
                        </button>
                      );
                    })}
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
            </div>

            {/* Desktop Background */}
            <div className="studio-card">
              <div className="studio-section-title">{t.bgSection}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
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
                    className={`aura-btn ${config.backgroundStyle === bg ? 'aura-btn-accent' : ''}`}
                    onClick={() => (bg === 'custom' ? hostApi.pickBackgroundFile() : updateConfig({ backgroundStyle: bg }))}
                  >
                    {bg === 'custom' && <FolderOpen size={12} />} {lbl}
                  </button>
                ))}
              </div>

              <div>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.62)', marginBottom: 6 }}>{t.bgAtmosphere}</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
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
                        className={`aura-btn ${activeFx === fx ? 'aura-btn-accent' : ''}`}
                        style={{ padding: '6px 5px', fontSize: 11 }}
                        onClick={() => updateConfig({ bgEffect: fx, showAmbientDust: fx !== 'none' })}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.62)', marginBottom: 6 }}>{t.bgTexture}</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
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
                      className={`aura-btn ${(config.bgPattern ?? 'dots') === pat ? 'aura-btn-accent' : ''}`}
                      style={{ padding: '6px 5px', fontSize: 11 }}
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
          </>
        )}

        {/* ================= TAB 2: DEDICATED LYRICS STUDIO ================= */}
        {tab === 'lyrics' && (
          <>
            <div className="studio-card">
              <ToggleRow
                label={t.showLyrics}
                checked={config.lyricsStyle !== 'off'}
                onToggle={() => updateConfig({ lyricsStyle: config.lyricsStyle === 'off' ? 'kinetic' : 'off' })}
              />

              {config.lyricsStyle !== 'off' && (
                <>
                  <div className="studio-section-title" style={{ marginTop: 2 }}>
                    <Sparkles size={12} color={activeColor} /> {t.lyricsStyleSection}
                  </div>

                  {/* Visual 2-column gallery of ALL 8 lyrics modes including EXP Full-Screen Scatter */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                    {LYRICS_CARD_ORDER.map(({ id, icon: Icon, experimental }) => {
                      const info = t.lyricsStyles[id];
                      const active = config.lyricsStyle === id;
                      return (
                        <button
                          key={id}
                          onClick={() => updateConfig({ lyricsStyle: id })}
                          style={{
                            textAlign: 'left',
                            padding: '10px 11px',
                            borderRadius: 13,
                            cursor: 'pointer',
                            border: active ? `1.5px solid ${activeColor}` : '1px solid rgba(255,255,255,0.09)',
                            background: active
                              ? `linear-gradient(145deg, rgba(${activeRgb}, 0.22) 0%, rgba(${activeRgb}, 0.08) 100%)`
                              : 'rgba(255,255,255,0.032)',
                            color: '#ffffff',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 4,
                            transition: 'border-color 0.14s ease, background 0.14s ease',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5, fontWeight: 700 }}>
                              <Icon size={14} color={active ? activeColor : 'rgba(255,255,255,0.72)'} />
                              {info.name}
                            </span>
                            {experimental && <span className="badge-exp">{t.expBadge}</span>}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.52)', lineHeight: 1.3 }}>
                            {info.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {config.lyricsStyle === 'scatter' && (
                    <div
                      style={{
                        padding: '8px 10px',
                        borderRadius: 11,
                        background: `rgba(${activeRgb}, 0.12)`,
                        border: `1px solid rgba(${activeRgb}, 0.35)`,
                        fontSize: 11,
                        color: 'rgba(255,255,255,0.84)',
                        lineHeight: 1.4,
                      }}
                    >
                      ✨ {t.scatterHint}
                    </div>
                  )}

                  {/* Word Highlight Mode */}
                  {config.lyricsStyle !== 'scatter' && config.lyricsStyle !== 'typewriter' && (
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.62)', marginBottom: 6 }}>
                        {t.lyricsHighlightSection}
                      </div>
                      <div className="studio-seg-bar" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                        {(
                          [
                            ['smooth', t.wordSmooth],
                            ['word', t.wordByWord],
                            ['line', t.wordByLine],
                          ] as const
                        ).map(([mode, lbl]) => (
                          <button
                            key={mode}
                            className="studio-seg-btn"
                            data-active={(config.lyricsWordMode || 'smooth') === mode ? 'true' : 'false'}
                            onClick={() => updateConfig({ lyricsWordMode: mode })}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <SliderRow
                    label={t.lyricsSizeLabel}
                    valueText={`${Math.round((config.lyricsSize || 1) * 100)}%`}
                    min={0.7}
                    max={1.45}
                    step={0.05}
                    value={config.lyricsSize || 1}
                    onChange={(v) => updateConfig({ lyricsSize: v })}
                  />
                </>
              )}
            </div>

            {/* Clean Sync & AI Controls Card (neatly tucked in Settings, off the desktop player!) */}
            <div className="studio-card">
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
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                      <span style={{ fontWeight: 600 }}>{t.trackSyncTitle}</span>
                      <span style={{ color: curTrackOff !== 0 ? activeColor : 'rgba(255,255,255,0.6)', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                        {curTrackOff >= 0 ? '+' : ''}
                        {(curTrackOff / 1000).toFixed(2)} {t.secUnit}
                      </span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: curTrackOff !== 0 ? '1fr 1fr 1fr 1fr auto' : '1fr 1fr 1fr 1fr', gap: 5 }}>
                      <button className="aura-btn" style={{ padding: '6px 4px', fontSize: 11 }} onClick={() => nudge(-1000)}>−1{t.secUnit}</button>
                      <button className="aura-btn" style={{ padding: '6px 4px', fontSize: 11 }} onClick={() => nudge(-200)}>−0.2{t.secUnit}</button>
                      <button className="aura-btn" style={{ padding: '6px 4px', fontSize: 11 }} onClick={() => nudge(200)}>+0.2{t.secUnit}</button>
                      <button className="aura-btn" style={{ padding: '6px 4px', fontSize: 11 }} onClick={() => nudge(1000)}>+1{t.secUnit}</button>
                      {curTrackOff !== 0 && (
                        <button className="aura-btn aura-btn-accent" style={{ padding: '6px 9px', fontSize: 11 }} onClick={reset}>0</button>
                      )}
                    </div>
                    <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.46)' }}>{t.trackSyncHint}</div>
                    <div style={{ height: 1, background: 'rgba(255,255,255,0.06)', margin: '2px 0' }} />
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

              <div style={{ height: 1, background: 'rgba(255,255,255,0.06)', margin: '2px 0' }} />

              <ToggleRow
                label={t.aiAlignTitle}
                sub={t.aiAlignSub}
                checked={config.aiLyricsAlign !== false}
                onToggle={() => updateConfig({ aiLyricsAlign: !(config.aiLyricsAlign !== false) })}
              />
            </div>
          </>
        )}

        {/* ================= TAB 3: WIDGETS ================= */}
        {tab === 'widgets' && (() => {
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
              <div className="studio-card">
                <div className="studio-section-title">{t.pickWidget}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {wItems.map((w) => (
                    <button
                      key={w.id}
                      onClick={() => setSelectedWidget(w.id)}
                      className={`aura-btn ${selectedWidget === w.id ? 'aura-btn-accent' : ''}`}
                      style={{ padding: '6px 11px', opacity: w.on ? 1 : 0.56, borderRadius: 11 }}
                    >
                      <span
                        style={{
                          width: 6,
                          height: 6,
                          borderRadius: '50%',
                          background: w.on ? '#34d399' : '#6b7280',
                          boxShadow: w.on ? '0 0 6px rgba(52,211,153,0.6)' : undefined,
                        }}
                      />
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="studio-card">
                {selectedWidget === 'visualizer' && (
                  <>
                    <ToggleRow
                      label={t.showVisualizer}
                      checked={config.visualizerStyle !== 'off'}
                      onToggle={() => updateConfig({ visualizerStyle: config.visualizerStyle === 'off' ? 'vinyl' : 'off' })}
                    />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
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
                        <button key={k} className={`aura-btn ${config.visualizerStyle === k ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ visualizerStyle: k })}>
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {selectedWidget === 'player' && (
                  <>
                    <ToggleRow label={t.showPlayer} checked={config.showFloatingPlayer} onToggle={() => updateConfig({ showFloatingPlayer: !config.showFloatingPlayer })} />
                    <div className="studio-seg-bar" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                      {(
                        [
                          ['compact', t.playerCompact],
                          ['bar', t.playerBar],
                          ['full', t.playerFull],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          className="studio-seg-btn"
                          data-active={(config.playerStyle || 'compact') === k ? 'true' : 'false'}
                          onClick={() => updateConfig({ playerStyle: k })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {selectedWidget === 'trackDock' && (
                  <ToggleRow label={t.showTrackDock} checked={config.showTrackDock} onToggle={() => updateConfig({ showTrackDock: !config.showTrackDock })} />
                )}

                {selectedWidget === 'clock' && (
                  <>
                    <ToggleRow label={t.showClock} checked={config.showClock} onToggle={() => updateConfig({ showClock: !config.showClock })} />
                    <div className="studio-seg-bar" style={{ gridTemplateColumns: '1fr 1fr' }}>
                      {(
                        [
                          ['large', t.clockLarge],
                          ['minimal', t.clockMinimal],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          className="studio-seg-btn"
                          data-active={(config.clockStyle || 'large') === k ? 'true' : 'false'}
                          onClick={() => updateConfig({ clockStyle: k })}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </>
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

                <div style={{ height: 1, background: 'rgba(255,255,255,0.06)', margin: '2px 0' }} />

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

              <div className="studio-card">
                <SliderRow
                  label={t.audioSensitivity}
                  valueText={`${Math.round(config.visualizerSensitivity * 100)}%`}
                  min={0.5}
                  max={2.2}
                  step={0.05}
                  value={config.visualizerSensitivity}
                  onChange={(v) => updateConfig({ visualizerSensitivity: v })}
                />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                  <button className="aura-btn aura-btn-accent" style={{ padding: '9px 10px' }} onClick={() => hostApi.setEditMode(true)}>
                    <Move size={13} /> {t.arrangeWidgets}
                  </button>
                  <button className="aura-btn" style={{ padding: '9px 10px' }} onClick={() => updateConfig({ widgetPositions: {}, widgetSettings: {} })}>
                    <RotateCcw size={13} /> {t.resetPositions}
                  </button>
                </div>
              </div>
            </>
          );
        })()}

        {/* ================= TAB 4: TRACKS & AUDIO SOURCE ================= */}
        {tab === 'tracks' && (
          <>
            {media.sessions.length > 0 && (
              <div className="studio-card">
                <div className="studio-section-title">{t.audioSource}</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <button
                    className={`aura-btn ${config.selectedSessionId === 'auto' ? 'aura-btn-accent' : ''}`}
                    style={{ justifyContent: 'flex-start', padding: '8px 11px' }}
                    onClick={() => {
                      updateConfig({ selectedSessionId: 'auto' });
                      hostApi.selectSession('auto');
                    }}
                  >
                    {config.selectedSessionId === 'auto' && <Check size={13} />}
                    {t.autoAnyPlayer}
                  </button>
                  {media.sessions.map((s) => (
                    <button
                      key={s.id}
                      className={`aura-btn ${s.isActive && config.selectedSessionId !== 'auto' ? 'aura-btn-accent' : ''}`}
                      style={{ justifyContent: 'space-between', padding: '8px 11px' }}
                      onClick={() => {
                        updateConfig({ selectedSessionId: s.id });
                        hostApi.selectSession(s.id);
                      }}
                    >
                      <span>{s.appName}</span>
                      <span style={{ fontSize: 10.5, opacity: 0.65, maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s.title || s.status}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="studio-card">
              <form onSubmit={runSearch} style={{ display: 'flex', gap: 6 }}>
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.searchPlaceholder}
                  style={{
                    flex: 1,
                    background: 'rgba(255,255,255,0.055)',
                    border: '1px solid rgba(255,255,255,0.11)',
                    borderRadius: 11,
                    padding: '8px 11px',
                    color: '#fff',
                    fontSize: 12.5,
                    outline: 'none',
                  }}
                />
                <button type="submit" className="aura-btn aura-btn-accent" style={{ borderRadius: 11 }}>
                  <Search size={13} /> {searching ? '...' : t.find}
                </button>
              </form>

              {searchResults.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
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
                      <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 9px', borderRadius: 11, background: 'rgba(255,255,255,0.04)' }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</div>
                          <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.52)' }}>{r.artist}</div>
                        </div>
                        <button className="aura-btn aura-btn-accent" style={{ padding: '5px 9px' }} onClick={() => hostApi.playTrack(item, config.preferredLauncher)}>
                          <Play size={11} />
                        </button>
                        <button className="aura-btn" style={{ padding: '5px 9px' }} onClick={() => hostApi.pinTrack(item)}>
                          {t.addFavoriteBtn}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 2 }}>
                <span className="studio-section-title">
                  {t.savedTracks} ({config.pinnedTracks.length})
                </span>
                <button className="aura-btn" style={{ padding: '5px 10px' }} onClick={() => hostApi.pickLocalAudioFile()}>
                  <FolderOpen size={12} /> {t.addMp3}
                </button>
              </div>

              {config.pinnedTracks.length === 0 ? (
                <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.48)', padding: '14px 10px', textAlign: 'center', borderRadius: 11, border: '1px dashed rgba(255,255,255,0.12)' }}>
                  {t.savedTracksEmpty}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {config.pinnedTracks.map((tr) => (
                    <div key={tr.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 9px', borderRadius: 11, background: 'rgba(255,255,255,0.035)' }}>
                      <button className="icon-circle-btn" style={{ width: 27, height: 27 }} onClick={() => hostApi.playTrack(tr, config.preferredLauncher)}>
                        <Play size={11} />
                      </button>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12.5, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tr.title}</div>
                        <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.52)' }}>{tr.artist}</div>
                      </div>
                      <button className="icon-circle-btn" style={{ width: 25, height: 25 }} onClick={() => hostApi.unpinTrack(tr.id)}>
                        <Trash2 size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* ================= TAB 5: DISPLAY & SYSTEM ================= */}
        {tab === 'system' && (
          <>
            <div className="studio-card">
              <div className="studio-section-title">
                <Monitor size={12} color={activeColor} /> {t.monitorsSection}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button className={`aura-btn ${config.monitorMode === 'all' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between', padding: '9px 12px' }} onClick={() => hostApi.setMonitorConfig('all', '')}>
                  <span>{t.monitorsAll}</span>
                  {config.monitorMode === 'all' && <Check size={14} />}
                </button>
                <button className={`aura-btn ${config.monitorMode === 'primary' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between', padding: '9px 12px' }} onClick={() => hostApi.setMonitorConfig('primary', '')}>
                  <span>{t.monitorsPrimary}</span>
                  {config.monitorMode === 'primary' && <Check size={14} />}
                </button>
                {monitors.map((m) => (
                  <button
                    key={m.id}
                    className={`aura-btn ${config.monitorMode === 'single' && config.selectedMonitorId === m.id ? 'aura-btn-accent' : ''}`}
                    style={{ justifyContent: 'space-between', padding: '9px 12px' }}
                    onClick={() => hostApi.setMonitorConfig('single', m.id)}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}><Monitor size={13} /> {m.name}</span>
                    <span style={{ fontSize: 11, opacity: 0.65 }}>{m.width}×{m.height}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="studio-card">
              <div className="studio-section-title">
                <Layers size={12} color={activeColor} /> {t.displayModeSection}
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button className={`aura-btn ${config.desktopMode === 'wallpaper' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start', padding: '9px 12px' }} onClick={() => hostApi.setDesktopMode('wallpaper')}>
                  <Layers size={13} /> {t.modeWallpaper}
                </button>
                <button className={`aura-btn ${config.desktopMode === 'overlay' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start', padding: '9px 12px' }} onClick={() => hostApi.setDesktopMode('overlay')}>
                  <Layers size={13} /> {t.modeOverlay}
                </button>
              </div>
            </div>

            <div className="studio-card">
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
          </>
        )}
      </div>

      {/* Studio Footer */}
      <div
        style={{
          padding: '10px 16px',
          borderTop: '1px solid rgba(255,255,255,0.075)',
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          background: 'rgba(0,0,0,0.28)',
        }}
      >
        <button className="aura-btn" style={{ color: '#f87171', borderColor: 'rgba(248,113,113,0.28)', padding: '8px 11px' }} onClick={() => hostApi.exitApp()}>
          <Power size={13} /> {t.quit}
        </button>

        <button className="aura-btn" style={{ padding: '8px 12px' }} onClick={() => hostApi.setEditMode(true)}>
          <Move size={13} /> {t.arrangeShort}
        </button>

        <button className="aura-btn aura-btn-accent" style={{ flex: 1, fontWeight: 700, padding: '8px 12px' }} onClick={() => hostApi.hideSettingsWindow()}>
          <EyeOff size={14} /> {t.hideToTrayFull}
        </button>
      </div>
    </div>
  );
};
