import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Disc3,
  EyeOff,
  FolderOpen,
  Layers,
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
  Star,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type {
  AppConfig,
  InitPayload,
  LyricsPayload,
  MediaState,
  MonitorInfo,
  QuickTrackItem,
  SavedPreset,
  SearchResult,
} from './types/aura';
import { hostApi, isWebViewHost, subscribeHostMessages } from './bridge/hostBridge';
import { BUILTIN_PRESETS, DEFAULT_CONFIG, EMPTY_MEDIA, extractPresetSnapshot } from './utils/presets';
import { hexToRgbString } from './utils/colorExtract';

type Tab = 'main' | 'widgets' | 'tracks' | 'monitors';

const ToggleRow: React.FC<{ label: string; sub?: string; checked: boolean; onToggle: () => void }> = ({
  label,
  sub,
  checked,
  onToggle,
}) => (
  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
    <div>
      <div style={{ fontSize: 12.5, fontWeight: 600, color: '#fff' }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.52)', marginTop: 1 }}>{sub}</div>}
    </div>
    <button className="aura-switch" data-checked={checked ? 'true' : 'false'} onClick={onToggle}>
      <span className="aura-switch-thumb" />
    </button>
  </div>
);

export const SettingsWindowApp: React.FC = () => {
  const inHost = isWebViewHost();
  const [tab, setTab] = useState<Tab>('main');
  const [selectedWidget, setSelectedWidget] = useState<'visualizer' | 'player' | 'lyrics' | 'trackDock' | 'clock' | 'vuMeter' | 'weather' | 'sysStats'>('player');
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

  const activeColor = useMemo(
    () => (config.accentMode === 'windows' ? windowsAccentColor : config.accentColor),
    [config.accentMode, config.accentColor, windowsAccentColor]
  );

  const updateConfig = useCallback((patch: Partial<AppConfig>, markUserModified = true) => {
    setConfig((prev) => {
      const merged: AppConfig = { ...prev, ...patch };
      // Continuously keep "★ Мой стиль" updated whenever the user tweaks settings!
      if (markUserModified && !('activePresetId' in patch)) {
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
    root.style.setProperty('--accent-rgb', hexToRgbString(activeColor));
  }, [activeColor]);

  useEffect(() => {
    if (!inHost) return;
    const unsub = subscribeHostMessages((type, payload) => {
      switch (type) {
        case 'init': {
          const d = payload as InitPayload;
          if (d.config) setConfig(d.config);
          if (d.monitors) setMonitors(d.monitors);
          if (d.media) setMedia(d.media);
          if (d.lyrics) setLyrics(d.lyrics);
          if (d.windowsAccentColor) setWindowsAccentColor(d.windowsAccentColor);
          setAutoStart(Boolean(d.autoStart));
          setWallpaperPaused(Boolean(d.wallpaperPaused));
          break;
        }
        case 'config':
          setConfig(payload as AppConfig);
          break;
        case 'applyPreset': {
          const d = payload as { config?: AppConfig };
          if (d?.config) setConfig(d.config);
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
    // Preserve current custom tweaks into "★ Мой стиль" before loading another preset!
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
    const title = newPresetName.trim() || `Набор ${(config.customPresets?.length || 0) + 1}`;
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

  const activeRgb = hexToRgbString(activeColor);

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        display: 'flex',
        flexDirection: 'column',
        background: 'linear-gradient(180deg, #0d1018 0%, #07080d 100%)',
        color: '#f4f6fb',
        overflow: 'hidden',
      }}
    >
      {/* Top bar */}
      <div
        style={{
          padding: '11px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <div
            style={{
              width: 30,
              height: 30,
              borderRadius: '50%',
              background: '#0e1017',
              border: `2px solid ${activeColor}`,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            <div style={{ width: 10, height: 10, borderRadius: '50%', background: activeColor }} />
          </div>
          <div>
            <div style={{ fontSize: 14.5, fontWeight: 800, letterSpacing: '-0.02em', lineHeight: 1.15 }}>Plastinka</div>
            <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.52)' }}>Живые музыкальные обои</div>
          </div>
        </div>

        <button onClick={() => hostApi.hideSettingsWindow()} className="aura-btn aura-btn-accent" style={{ padding: '6px 11px' }}>
          <EyeOff size={13} /> Скрыть в трей
        </button>
      </div>

      {/* Live Auto-Captured Device Audio Card */}
      <div style={{ padding: '10px 14px 6px' }}>
        <div
          style={{
            borderRadius: 15,
            padding: 10,
            background: 'rgba(255,255,255,0.045)',
            border: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <div
            style={{
              width: 46,
              height: 46,
              borderRadius: 11,
              overflow: 'hidden',
              flexShrink: 0,
              background: `linear-gradient(135deg, rgba(${activeRgb}, 0.55), #161925)`,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {media.thumbnailDataUrl ? (
              <img src={media.thumbnailDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={22} color="rgba(255,255,255,0.78)" />
            )}
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 2 }}>
              <span
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: '50%',
                  background: media.status === 'Playing' ? '#34d399' : '#fbbf24',
                }}
              />
              <span style={{ fontSize: 10.5, fontWeight: 600, color: 'rgba(255,255,255,0.62)' }}>
                {media.hasMedia ? `${media.appName || 'Плеер'}` : 'Музыка не играет'}
              </span>
              {media.hasMedia && (
                <span style={{ fontSize: 10, color: lyrics?.found ? '#34d399' : 'rgba(255,255,255,0.42)' }}>
                  · {lyricsLoading ? 'Поиск текста...' : lyrics?.found ? `Текст: ${lyrics.source}` : 'Без текста'}
                </span>
              )}
            </div>

            <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.title : 'Включи YT Music, браузер или Spotify'}
            </div>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.55)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.artist || 'Активный плеер' : 'Подхватится автоматически'}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
            <button title="Предыдущий" onClick={() => hostApi.mediaControl('prev')} className="icon-circle-btn" style={{ width: 27, height: 27 }}>
              <SkipBack size={12} />
            </button>
            <button
              title={media.status === 'Playing' ? 'Пауза' : 'Воспроизвести'}
              onClick={() => hostApi.mediaControl('toggle')}
              className="icon-circle-btn"
              style={{ width: 31, height: 31, background: '#fff', color: '#090b12' }}
            >
              {media.status === 'Playing' ? <Pause size={13} fill="#090b12" /> : <Play size={13} fill="#090b12" style={{ marginLeft: 1 }} />}
            </button>
            <button title="Следующий" onClick={() => hostApi.mediaControl('next')} className="icon-circle-btn" style={{ width: 27, height: 27 }}>
              <SkipForward size={12} />
            </button>
            <button
              title="Обновить плеер и текст"
              onClick={() => {
                hostApi.refreshMedia();
                hostApi.retryLyrics();
              }}
              className="icon-circle-btn"
              style={{ width: 26, height: 26 }}
            >
              <RefreshCw size={11} />
            </button>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5, padding: '6px 14px 10px' }}>
        {(
          [
            ['main', 'Оформление', Palette],
            ['widgets', 'Виджеты', Sliders],
            ['tracks', 'Треки', Music2],
            ['monitors', 'Экран', Monitor],
          ] as const
        ).map(([k, lbl, Icon]) => (
          <button key={k} onClick={() => setTab(k)} className={`aura-btn ${tab === k ? 'aura-btn-accent' : ''}`} style={{ padding: '7px 5px', fontSize: 11.5 }}>
            <Icon size={13} /> {lbl}
          </button>
        ))}
      </div>

      {/* Body */}
      <div className="aura-scroll" style={{ flex: 1, overflowY: 'auto', padding: '4px 14px 14px', display: 'flex', flexDirection: 'column', gap: 13 }}>
        {tab === 'main' && (
          <>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'rgba(255,255,255,0.48)', marginBottom: 6 }}>
                Темы оформления
              </div>

              {/* Auto-remembered user tweaks card — NEVER lost when clicking other presets! */}
              {config.autoSavedUserPreset && (
                <button
                  onClick={applyAutoUserPreset}
                  className={`aura-btn ${config.activePresetId === 'user-auto' ? 'aura-btn-accent' : ''}`}
                  style={{ width: '100%', justifyContent: 'space-between', padding: '9px 11px', marginBottom: 7 }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                    <Star size={13} fill={config.activePresetId === 'user-auto' ? 'currentColor' : 'none'} />
                    Мои настройки
                  </span>
                  <span style={{ fontSize: 10.5, opacity: 0.7 }}>Вернуть</span>
                </button>
              )}

              {/* Named custom presets saved by the user */}
              {config.customPresets && config.customPresets.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginBottom: 8 }}>
                  {config.customPresets.map((cp) => {
                    const active = config.activePresetId === cp.id;
                    return (
                      <div
                        key={cp.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 5,
                          padding: '5px 8px',
                          borderRadius: 11,
                          background: active ? `rgba(${activeRgb}, 0.22)` : 'rgba(255,255,255,0.045)',
                          border: active ? `1px solid ${activeColor}` : '1px solid rgba(255,255,255,0.09)',
                        }}
                      >
                        <button
                          onClick={() => applyCustomPreset(cp)}
                          style={{ flex: 1, textAlign: 'left', border: 'none', background: 'transparent', color: '#fff', fontSize: 12.5, fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                        >
                          <BookmarkPlus size={12} color={activeColor} />
                          {cp.name}
                        </button>
                        <button
                          title="Обновить этот набор"
                          onClick={() => overwriteCustomPreset(cp.id)}
                          className="icon-circle-btn"
                          style={{ width: 24, height: 24 }}
                        >
                          <Save size={11} />
                        </button>
                        <button
                          title="Удалить"
                          onClick={() => deleteCustomPreset(cp.id)}
                          className="icon-circle-btn"
                          style={{ width: 24, height: 24 }}
                        >
                          <X size={11} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Save new named preset bar */}
              <div style={{ display: 'flex', gap: 6, marginBottom: 9 }}>
                <input
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && saveNamedPreset()}
                  placeholder="Название своего набора..."
                  style={{
                    flex: 1,
                    background: 'rgba(255,255,255,0.06)',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 10,
                    padding: '7px 10px',
                    color: '#fff',
                    fontSize: 12,
                    outline: 'none',
                  }}
                />
                <button onClick={saveNamedPreset} className="aura-btn aura-btn-accent" style={{ padding: '7px 11px' }}>
                  <Save size={13} /> Сохранить
                </button>
              </div>

              {/* Built-in themes */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                {BUILTIN_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => applyBuiltinPreset(p.id)}
                    style={{
                      textAlign: 'left',
                      borderRadius: 12,
                      padding: 9,
                      cursor: 'pointer',
                      border: config.activePresetId === p.id ? `1.5px solid ${activeColor}` : '1px solid rgba(255,255,255,0.1)',
                      background: 'rgba(255,255,255,0.04)',
                      color: '#fff',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 5,
                    }}
                  >
                    <div style={{ height: 22, borderRadius: 6, background: p.previewGradient, display: 'flex', alignItems: 'center', padding: '0 6px' }}>
                      <span style={{ fontSize: 9.5, fontWeight: 700, background: 'rgba(0,0,0,0.48)', padding: '1px 6px', borderRadius: 999 }}>{p.badge}</span>
                    </div>
                    <div style={{ fontSize: 12.5, fontWeight: 700 }}>{p.name}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* 3-way Theme Accent Color: Windows | Custom | Album Cover */}
            <div style={{ padding: 11, borderRadius: 14, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.07)', display: 'flex', flexDirection: 'column', gap: 9 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'rgba(255,255,255,0.52)' }}>
                Основной цвет
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                <button
                  className={`aura-btn ${config.accentMode === 'windows' ? 'aura-btn-accent' : ''}`}
                  onClick={() => updateConfig({ accentMode: 'windows' })}
                >
                  <span style={{ width: 10, height: 10, borderRadius: '50%', background: windowsAccentColor, border: '1px solid #fff' }} />
                  Windows
                </button>
                <button
                  className={`aura-btn ${config.accentMode === 'custom' ? 'aura-btn-accent' : ''}`}
                  onClick={() => updateConfig({ accentMode: 'custom' })}
                >
                  Свой
                </button>
                <button
                  className={`aura-btn ${config.accentMode === 'cover' ? 'aura-btn-accent' : ''}`}
                  onClick={() => updateConfig({ accentMode: 'cover' })}
                >
                  Из обложки
                </button>
              </div>
              {config.accentMode === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {['#ff6b35', '#ff3b6b', '#7c5cff', '#00b4d8', '#2de39b', '#ffd166'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() => updateConfig({ accentColor: hex })}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 7,
                        background: hex,
                        border: config.accentColor.toLowerCase() === hex ? '2px solid #fff' : '1px solid rgba(255,255,255,0.2)',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                  <input
                    type="color"
                    value={config.accentColor}
                    onChange={(e) => updateConfig({ accentColor: e.target.value })}
                    style={{ width: 28, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }}
                  />
                </div>
              )}
            </div>

            {/* Dedicated Vinyl Record Center Label Color */}
            <div style={{ padding: 11, borderRadius: 14, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.07)', display: 'flex', flexDirection: 'column', gap: 9 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'rgba(255,255,255,0.52)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Disc3 size={13} color={activeColor} /> Цвет центра пластинки
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                {(
                  [
                    ['accent', 'Основной'],
                    ['windows', 'Из Windows'],
                    ['custom', 'Свой цвет'],
                    ['cover', 'Из обложки'],
                  ] as const
                ).map(([m, lbl]) => (
                  <button
                    key={m}
                    className={`aura-btn ${config.vinylCenterColorMode === m ? 'aura-btn-accent' : ''}`}
                    onClick={() => updateConfig({ vinylCenterColorMode: m })}
                  >
                    {m === 'windows' && <span style={{ width: 9, height: 9, borderRadius: '50%', background: windowsAccentColor }} />}
                    {lbl}
                  </button>
                ))}
              </div>
              {config.vinylCenterColorMode === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {['#ff6b35', '#e63946', '#8338ec', '#3a86ff', '#06d6a0', '#ffb703', '#f72585'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() => updateConfig({ vinylCenterColor: hex })}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: hex,
                        border: config.vinylCenterColor.toLowerCase() === hex ? '2px solid #fff' : '1px solid rgba(255,255,255,0.2)',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                  <input
                    type="color"
                    value={config.vinylCenterColor}
                    onChange={(e) => updateConfig({ vinylCenterColor: e.target.value })}
                    style={{ width: 28, height: 24, border: 'none', background: 'transparent', cursor: 'pointer' }}
                  />
                </div>
              )}
              <ToggleRow
                label="Обложка в центре пластинки"
                checked={config.vinylShowCover}
                onToggle={() => updateConfig({ vinylShowCover: !config.vinylShowCover })}
              />
            </div>

            {/* Beat-reactive Monitor Edges */}
            <div style={{ padding: 11, borderRadius: 14, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.07)', display: 'flex', flexDirection: 'column', gap: 9 }}>
              <ToggleRow
                label="Подсветка по краям"
                sub="Реагирует на ритм и басы музыки"
                checked={config.edgeGlowEnabled}
                onToggle={() => updateConfig({ edgeGlowEnabled: !config.edgeGlowEnabled })}
              />
              {config.edgeGlowEnabled && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                    {(
                      [
                        ['snake', 'Волна-змейка'],
                        ['contour', 'Волна по контуру'],
                        ['aurora', 'Северное сияние'],
                        ['ripple', 'Импульс от бита'],
                        ['ambilight', 'По периметру'],
                        ['corners', 'В углах'],
                      ] as const
                    ).map(([s, lbl]) => {
                      const activeGlow = config.edgeGlowStyle === 'horizon' ? 'snake' : config.edgeGlowStyle;
                      return (
                        <button
                          key={s}
                          className={`aura-btn ${activeGlow === s ? 'aura-btn-accent' : ''}`}
                          onClick={() => updateConfig({ edgeGlowStyle: s })}
                        >
                          <Zap size={11} /> {lbl}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                      <span>Яркость подсветки</span>
                      <span style={{ opacity: 0.65 }}>{Math.round(config.edgeGlowIntensity * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.2}
                      max={1.5}
                      step={0.05}
                      value={config.edgeGlowIntensity}
                      onChange={(e) => updateConfig({ edgeGlowIntensity: parseFloat(e.target.value) })}
                      className="aura-slider"
                    />
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                      <span>Толщина / размер</span>
                      <span style={{ opacity: 0.65 }}>{Math.round((config.edgeGlowThickness ?? 1.0) * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min={0.4}
                      max={1.8}
                      step={0.05}
                      value={config.edgeGlowThickness ?? 1.0}
                      onChange={(e) => updateConfig({ edgeGlowThickness: parseFloat(e.target.value) })}
                      className="aura-slider"
                    />
                  </div>
                </>
              )}
            </div>

            {/* Rich Background Customization Card */}
            <div style={{ padding: 11, borderRadius: 14, background: 'rgba(255,255,255,0.035)', border: '1px solid rgba(255,255,255,0.07)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: 'rgba(255,255,255,0.52)' }}>
                Фон рабочего стола
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                {(
                  [
                    ['carbon', 'Тёмный'],
                    ['aura', 'Размытая обложка'],
                    ['obsidian', 'Чёрный'],
                    ['custom', 'Своя картинка / видео'],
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
                <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.62)', marginBottom: 5 }}>
                  Атмосфера на фоне
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                  {(
                    [
                      ['none', 'Выкл'],
                      ['dust', 'Пылинки'],
                      ['stars', 'Звёзды'],
                      ['rain', 'Дождь'],
                      ['orbs', 'Жидкий свет'],
                      ['waves', 'Шёлк-волны'],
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
                <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.62)', marginBottom: 5 }}>
                  Текстура фона
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                  {(
                    [
                      ['none', 'Чистый'],
                      ['dots', 'Точки'],
                      ['grid', 'Сетка'],
                      ['noise', 'Плёнка'],
                      ['vignette', 'Виньетка'],
                    ] as const
                  ).map(([pat, lbl]) => {
                    const activePat = config.bgPattern ?? 'dots';
                    return (
                      <button
                        key={pat}
                        className={`aura-btn ${activePat === pat ? 'aura-btn-accent' : ''}`}
                        style={{ padding: '6px 5px', fontSize: 11 }}
                        onClick={() => updateConfig({ bgPattern: pat })}
                      >
                        {lbl}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                  <span>Затемнение фона</span>
                  <span style={{ opacity: 0.65 }}>{Math.round((config.bgDim ?? 0.45) * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={0.9}
                  step={0.05}
                  value={config.bgDim ?? 0.45}
                  onChange={(e) => updateConfig({ bgDim: parseFloat(e.target.value) })}
                  className="aura-slider"
                />
              </div>

              {(config.backgroundStyle === 'aura' || config.backgroundStyle === 'custom') && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                    <span>Размытие фона</span>
                    <span style={{ opacity: 0.65 }}>{Math.round((config.bgBlur ?? 0.55) * 100)}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={config.bgBlur ?? 0.55}
                    onChange={(e) => updateConfig({ bgBlur: parseFloat(e.target.value) })}
                    className="aura-slider"
                  />
                </div>
              )}
            </div>

            <button className="aura-btn" style={{ width: '100%', padding: '9px 12px', fontWeight: 600 }} onClick={() => hostApi.setEditMode(true)}>
              <Move size={14} /> Настроить расположение виджетов
            </button>
          </>
        )}

        {tab === 'widgets' && (() => {
          const wItems = [
            { id: 'visualizer' as const, label: 'Визуализатор', on: config.visualizerStyle !== 'off' },
            { id: 'player' as const, label: 'Плеер', on: config.showFloatingPlayer },
            { id: 'lyrics' as const, label: 'Текст', on: config.lyricsStyle !== 'off' },
            { id: 'trackDock' as const, label: 'Список треков', on: config.showTrackDock },
            { id: 'clock' as const, label: 'Часы', on: config.showClock },
            { id: 'vuMeter' as const, label: 'Уровень звука', on: config.showVuMeter },
            { id: 'weather' as const, label: 'Погода', on: config.showWeather },
            { id: 'sysStats' as const, label: 'Нагрузка ПК', on: config.showSystemStats },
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
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(255,255,255,0.48)', marginBottom: 6 }}>
                  Выбери виджет
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {wItems.map((w) => (
                    <button
                      key={w.id}
                      onClick={() => setSelectedWidget(w.id)}
                      className={`aura-btn ${selectedWidget === w.id ? 'aura-btn-accent' : ''}`}
                      style={{ padding: '6px 10px', opacity: w.on ? 1 : 0.52 }}
                    >
                      <span style={{ width: 6, height: 6, borderRadius: '50%', background: w.on ? '#34d399' : '#6b7280' }} />
                      {w.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Per-widget full customizer card */}
              <div style={{ padding: 12, borderRadius: 14, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.09)', display: 'flex', flexDirection: 'column', gap: 11 }}>
                {selectedWidget === 'visualizer' && (
                  <>
                    <ToggleRow label="Показывать визуализатор" checked={config.visualizerStyle !== 'off'} onToggle={() => updateConfig({ visualizerStyle: config.visualizerStyle === 'off' ? 'vinyl' : 'off' })} />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                      {(
                        [
                          ['vinyl', 'Пластинка'],
                          ['cassette', 'Кассета'],
                          ['cd', 'CD-диск'],
                          ['orb', 'Живая сфера'],
                          ['radial', 'Круговой спектр'],
                          ['bars', 'Полосы'],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button key={k} className={`aura-btn ${config.visualizerStyle === k ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ visualizerStyle: k })}>{lbl}</button>
                      ))}
                    </div>
                  </>
                )}

                {selectedWidget === 'player' && (
                  <>
                    <ToggleRow label="Показывать плеер" checked={config.showFloatingPlayer} onToggle={() => updateConfig({ showFloatingPlayer: !config.showFloatingPlayer })} />
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                      {([['compact', 'Компактный'], ['bar', 'Полоска'], ['full', 'Большой']] as const).map(([k, lbl]) => (
                        <button key={k} className={`aura-btn ${(config.playerStyle || 'compact') === k ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ playerStyle: k })}>{lbl}</button>
                      ))}
                    </div>
                  </>
                )}

                {selectedWidget === 'lyrics' && (
                  <>
                    <ToggleRow label="Показывать текст песен" checked={config.lyricsStyle !== 'off'} onToggle={() => updateConfig({ lyricsStyle: config.lyricsStyle === 'off' ? 'kinetic' : 'off' })} />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                      {([['kinetic', 'Крупные слова'], ['chat', 'Мессенджер'], ['code', 'Код (IDE)'], ['editorial', 'Карточка'], ['karaoke', 'Караоке']] as const).map(([k, lbl]) => (
                        <button key={k} className={`aura-btn ${config.lyricsStyle === k ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ lyricsStyle: k })}>{lbl}</button>
                      ))}
                    </div>
                    {config.lyricsStyle !== 'off' && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                        <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.72)', fontWeight: 600 }}>Подсветка текста</div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                          {(
                            [
                              ['smooth', 'Плавно'],
                              ['word', 'По словам'],
                              ['line', 'По строкам'],
                            ] as const
                          ).map(([mode, lbl]) => (
                            <button
                              key={mode}
                              className={`aura-btn ${(config.lyricsWordMode || 'smooth') === mode ? 'aura-btn-accent' : ''}`}
                              onClick={() => updateConfig({ lyricsWordMode: mode })}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    <ToggleRow
                      label="Локальный ИИ для пословной синхры"
                      sub="Грузит CPU 3–15 сек на новый трек (потом 0% из кэша). Можно выключить."
                      checked={config.aiLyricsAlign !== false}
                      onToggle={() => updateConfig({ aiLyricsAlign: !(config.aiLyricsAlign !== false) })}
                    />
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
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '8px 9px', borderRadius: 10, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                            <span>Сдвиг для этого трека</span>
                            <span style={{ color: curTrackOff !== 0 ? activeColor : 'rgba(255,255,255,0.6)', fontWeight: 700 }}>
                              {curTrackOff >= 0 ? '+' : ''}{(curTrackOff / 1000).toFixed(2)} с
                            </span>
                          </div>
                          <div style={{ display: 'grid', gridTemplateColumns: curTrackOff !== 0 ? '1fr 1fr 1fr 1fr auto' : '1fr 1fr 1fr 1fr', gap: 4 }}>
                            <button className="aura-btn" style={{ padding: '5px 4px', fontSize: 10.5 }} onClick={() => nudge(-1000)}>−1с</button>
                            <button className="aura-btn" style={{ padding: '5px 4px', fontSize: 10.5 }} onClick={() => nudge(-200)}>−0.2с</button>
                            <button className="aura-btn" style={{ padding: '5px 4px', fontSize: 10.5 }} onClick={() => nudge(200)}>+0.2с</button>
                            <button className="aura-btn" style={{ padding: '5px 4px', fontSize: 10.5 }} onClick={() => nudge(1000)}>+1с</button>
                            {curTrackOff !== 0 && (
                              <button className="aura-btn aura-btn-accent" style={{ padding: '5px 7px', fontSize: 10.5 }} onClick={reset}>0</button>
                            )}
                          </div>
                          <div style={{ fontSize: 10, color: 'rgba(255,255,255,0.45)' }}>
                            Текст отстаёт → жми «+» · Спешит → жми «−» (запоминается навсегда)
                          </div>
                        </div>
                      );
                    })()}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5 }}>
                        <span>Общий сдвиг (все треки / Bluetooth)</span>
                        <span style={{ opacity: 0.65 }}>{config.lyricsOffsetMs >= 0 ? '+' : ''}{config.lyricsOffsetMs} мс</span>
                      </div>
                      <input type="range" min={-3000} max={3000} step={50} value={config.lyricsOffsetMs} onChange={(e) => updateConfig({ lyricsOffsetMs: parseInt(e.target.value, 10) })} className="aura-slider" />
                    </div>
                  </>
                )}

                {selectedWidget === 'trackDock' && (
                  <ToggleRow label="Показывать список треков" checked={config.showTrackDock} onToggle={() => updateConfig({ showTrackDock: !config.showTrackDock })} />
                )}

                {selectedWidget === 'clock' && (
                  <>
                    <ToggleRow label="Показывать часы" checked={config.showClock} onToggle={() => updateConfig({ showClock: !config.showClock })} />
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                      {([['large', 'Большие'], ['minimal', 'Маленькие']] as const).map(([k, lbl]) => (
                        <button key={k} className={`aura-btn ${(config.clockStyle || 'large') === k ? 'aura-btn-accent' : ''}`} onClick={() => updateConfig({ clockStyle: k })}>{lbl}</button>
                      ))}
                    </div>
                  </>
                )}

                {selectedWidget === 'vuMeter' && (
                  <ToggleRow label="Показывать уровень звука" sub="Полосы низких, средних и высоких частот" checked={config.showVuMeter} onToggle={() => updateConfig({ showVuMeter: !config.showVuMeter })} />
                )}

                {selectedWidget === 'weather' && (
                  <ToggleRow label="Показывать погоду" checked={config.showWeather} onToggle={() => updateConfig({ showWeather: !config.showWeather })} />
                )}

                {selectedWidget === 'sysStats' && (
                  <ToggleRow label="Показывать нагрузку ПК" checked={config.showSystemStats} onToggle={() => updateConfig({ showSystemStats: !config.showSystemStats })} />
                )}

                {/* Individual Size & Opacity sliders for the selected widget */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span>Размер виджета</span>
                    <span style={{ opacity: 0.65 }}>{Math.round(curMeta.scale * 100)}%</span>
                  </div>
                  <input type="range" min={0.55} max={1.55} step={0.05} value={curMeta.scale} onChange={(e) => setMeta({ scale: parseFloat(e.target.value) })} className="aura-slider" />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span>Прозрачность</span>
                    <span style={{ opacity: 0.65 }}>{Math.round(curMeta.opacity * 100)}%</span>
                  </div>
                  <input type="range" min={0.2} max={1.0} step={0.05} value={curMeta.opacity} onChange={(e) => setMeta({ opacity: parseFloat(e.target.value) })} className="aura-slider" />
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                  <span>Чувствительность к звуку</span>
                  <span style={{ opacity: 0.65 }}>{Math.round(config.visualizerSensitivity * 100)}%</span>
                </div>
                <input type="range" min={0.5} max={2.2} step={0.05} value={config.visualizerSensitivity} onChange={(e) => updateConfig({ visualizerSensitivity: parseFloat(e.target.value) })} className="aura-slider" />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <button className="aura-btn aura-btn-accent" onClick={() => hostApi.setEditMode(true)}>
                  <Move size={13} /> Двигать виджеты
                </button>
                <button className="aura-btn" onClick={() => updateConfig({ widgetPositions: {}, widgetSettings: {} })}>
                  <RotateCcw size={13} /> Сбросить позиции
                </button>
              </div>
            </>
          );
        })()}

        {tab === 'tracks' && (
          <>
            {media.sessions.length > 0 && (
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(255,255,255,0.48)', marginBottom: 6 }}>
                  Источник музыки
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  <button
                    className={`aura-btn ${config.selectedSessionId === 'auto' ? 'aura-btn-accent' : ''}`}
                    style={{ justifyContent: 'flex-start' }}
                    onClick={() => {
                      updateConfig({ selectedSessionId: 'auto' });
                      hostApi.selectSession('auto');
                    }}
                  >
                    {config.selectedSessionId === 'auto' && <Check size={13} />}
                    Автоматически (любой активный плеер)
                  </button>
                  {media.sessions.map((s) => (
                    <button
                      key={s.id}
                      className={`aura-btn ${s.isActive && config.selectedSessionId !== 'auto' ? 'aura-btn-accent' : ''}`}
                      style={{ justifyContent: 'space-between' }}
                      onClick={() => {
                        updateConfig({ selectedSessionId: s.id });
                        hostApi.selectSession(s.id);
                      }}
                    >
                      <span>{s.appName}</span>
                      <span style={{ fontSize: 10.5, opacity: 0.65, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {s.title || s.status}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={runSearch} style={{ display: 'flex', gap: 6 }}>
              <input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Поиск музыки в YouTube Music..."
                style={{
                  flex: 1,
                  background: 'rgba(255,255,255,0.06)',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: 10,
                  padding: '8px 10px',
                  color: '#fff',
                  fontSize: 12.5,
                  outline: 'none',
                }}
              />
              <button type="submit" className="aura-btn aura-btn-accent">
                <Search size={13} /> {searching ? '...' : 'Найти'}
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
                    <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 8px', borderRadius: 10, background: 'rgba(255,255,255,0.04)' }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</div>
                        <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.52)' }}>{r.artist}</div>
                      </div>
                      <button className="aura-btn aura-btn-accent" style={{ padding: '4px 8px' }} onClick={() => hostApi.playTrack(item, config.preferredLauncher)}>
                        <Play size={11} />
                      </button>
                      <button className="aura-btn" style={{ padding: '4px 8px' }} onClick={() => hostApi.pinTrack(item)}>
                        + Избранное
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(255,255,255,0.48)' }}>
                Сохранённые треки ({config.pinnedTracks.length})
              </span>
              <button className="aura-btn" style={{ padding: '4px 9px' }} onClick={() => hostApi.pickLocalAudioFile()}>
                <FolderOpen size={12} /> + MP3
              </button>
            </div>

            {config.pinnedTracks.length === 0 ? (
              <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.48)', padding: '12px 10px', textAlign: 'center', borderRadius: 10, border: '1px dashed rgba(255,255,255,0.12)' }}>
                Добавляй треки через поиск или кнопкой «+ MP3».
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                {config.pinnedTracks.map((t) => (
                  <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 9px', borderRadius: 11, background: 'rgba(255,255,255,0.035)' }}>
                    <button className="icon-circle-btn" style={{ width: 26, height: 26 }} onClick={() => hostApi.playTrack(t, config.preferredLauncher)}>
                      <Play size={11} />
                    </button>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.title}</div>
                      <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.52)' }}>{t.artist}</div>
                    </div>
                    <button className="icon-circle-btn" style={{ width: 24, height: 24 }} onClick={() => hostApi.unpinTrack(t.id)}>
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {tab === 'monitors' && (
          <>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(255,255,255,0.48)', marginBottom: 6 }}>
                Мониторы
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button className={`aura-btn ${config.monitorMode === 'all' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between', padding: '9px 12px' }} onClick={() => hostApi.setMonitorConfig('all', '')}>
                  <span>На всех мониторах</span>
                  {config.monitorMode === 'all' && <Check size={14} />}
                </button>
                <button className={`aura-btn ${config.monitorMode === 'primary' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between', padding: '9px 12px' }} onClick={() => hostApi.setMonitorConfig('primary', '')}>
                  <span>Только основной монитор</span>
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

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(255,255,255,0.48)', marginBottom: 6 }}>
                Режим отображения
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button className={`aura-btn ${config.desktopMode === 'wallpaper' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start', padding: '9px 12px' }} onClick={() => hostApi.setDesktopMode('wallpaper')}>
                  <Layers size={13} /> Живые обои (за иконками)
                </button>
                <button className={`aura-btn ${config.desktopMode === 'overlay' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start', padding: '9px 12px' }} onClick={() => hostApi.setDesktopMode('overlay')}>
                  <Layers size={13} /> Поверх обоев (позади окон)
                </button>
              </div>
            </div>

            <ToggleRow
              label="Пауза живых обоев"
              sub="Временно остановить анимацию на рабочем столе"
              checked={wallpaperPaused}
              onToggle={() => {
                const next = !wallpaperPaused;
                setWallpaperPaused(next);
                hostApi.setWallpaperPaused(next);
              }}
            />
            <ToggleRow
              label="Экономия ресурсов (30 FPS)"
              sub="Снижает нагрузку на процессор и видеокарту"
              checked={config.ecoFpsMode}
              onToggle={() => updateConfig({ ecoFpsMode: !config.ecoFpsMode })}
            />
            <ToggleRow
              label="Пауза в играх и полном экране"
              sub="Отключает рендер, пока открыто полноэкранное окно"
              checked={config.autoPauseFullscreen}
              onToggle={() => updateConfig({ autoPauseFullscreen: !config.autoPauseFullscreen })}
            />
            <ToggleRow
              label="Автозагрузка с Windows"
              checked={autoStart}
              onToggle={() => hostApi.setAutoStart(!autoStart)}
            />
          </>
        )}
      </div>

      {/* Footer */}
      <div
        style={{
          padding: '10px 14px',
          borderTop: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          background: 'rgba(0,0,0,0.22)',
        }}
      >
        <button className="aura-btn" style={{ color: '#f87171', borderColor: 'rgba(248,113,113,0.28)' }} onClick={() => hostApi.exitApp()}>
          <Power size={13} /> Выход
        </button>

        <button className="aura-btn aura-btn-accent" style={{ flex: 1, fontWeight: 700, padding: '8px 12px' }} onClick={() => hostApi.hideSettingsWindow()}>
          <EyeOff size={14} /> Скрыть в трей
        </button>
      </div>
    </div>
  );
};
