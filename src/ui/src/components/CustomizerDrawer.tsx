import React, { useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Disc3,
  FolderOpen,
  Layers,
  Monitor,
  Music2,
  Palette,
  Pin,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { AppConfig, LyricsStyle, MediaState, MonitorInfo, UiLanguage } from '../types/aura';
import { BUILTIN_PRESETS } from '../utils/presets';
import { getLocale, resolveLang } from '../utils/i18n';

interface CustomizerDrawerProps {
  open: boolean;
  config: AppConfig;
  monitors: MonitorInfo[];
  media: MediaState;
  windowsAccentColor: string;
  autoStart: boolean;
  onClose: () => void;
  onChangeConfig: (patch: Partial<AppConfig>) => void;
  onApplyPreset: (presetId: string) => void;
  onSetMonitors: (mode: 'all' | 'primary' | 'single', monitorId: string) => void;
  onSetDesktopMode: (mode: 'wallpaper' | 'overlay') => void;
  onSetAutoStart: (enabled: boolean) => void;
  onPickBackground: () => void;
  onPickLocalAudio: () => void;
  onOpenSearch: () => void;
  onUnpinTrack: (id: string) => void;
  onSelectSession: (sessionId: string) => void;
  onPinToDesktop: () => void;
}

type TabKey = 'style' | 'widgets' | 'tracks' | 'monitors';

const SwitchRow: React.FC<{ label: string; sub?: string; checked: boolean; onToggle: () => void }> = ({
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

const SliderRow: React.FC<{
  label: string;
  valueLabel: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, valueLabel, min, max, step, value, onChange }) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
      <span style={{ color: 'rgba(255,255,255,0.82)', fontWeight: 500 }}>{label}</span>
      <span style={{ color: 'rgba(255,255,255,0.55)', fontVariantNumeric: 'tabular-nums' }}>{valueLabel}</span>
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

export const CustomizerDrawer: React.FC<CustomizerDrawerProps> = ({
  open,
  config,
  monitors,
  media,
  windowsAccentColor,
  autoStart,
  onClose,
  onChangeConfig,
  onApplyPreset,
  onSetMonitors,
  onSetDesktopMode,
  onSetAutoStart,
  onPickBackground,
  onPickLocalAudio,
  onOpenSearch,
  onUnpinTrack,
  onSelectSession,
  onPinToDesktop,
}) => {
  const [tab, setTab] = useState<TabKey>('style');
  const [side, setSide] = useState<'right' | 'left'>('right');
  if (!open) return null;

  const lang: UiLanguage = resolveLang(config.language);
  const t = getLocale(lang);

  const lyricsOptions: LyricsStyle[] = ['kinetic', 'poster', 'scatter', 'typewriter', 'chat', 'karaoke', 'editorial', 'code', 'off'];

  return (
    <div
      className="glass-panel"
      style={{
        position: 'fixed',
        top: 66,
        ...(side === 'right' ? { right: 18 } : { left: 18 }),
        bottom: 58,
        width: 356,
        borderRadius: 22,
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '13px 15px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={16} color="var(--accent)" />
          <div>
            <div style={{ fontSize: 13.5, fontWeight: 700 }}>{t.drawerTitle}</div>
            <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.52)' }}>{t.drawerSub}</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <div className="lang-pill">
            <button className="lang-pill-btn" data-active={lang === 'ru' ? 'true' : 'false'} onClick={() => onChangeConfig({ language: 'ru' })}>
              RU
            </button>
            <button className="lang-pill-btn" data-active={lang === 'en' ? 'true' : 'false'} onClick={() => onChangeConfig({ language: 'en' })}>
              EN
            </button>
          </div>
          <button
            title={side === 'right' ? t.movePanelLeft : t.movePanelRight}
            onClick={() => setSide((s) => (s === 'right' ? 'left' : 'right'))}
            className="icon-circle-btn"
            style={{ width: 27, height: 27 }}
          >
            <ArrowLeftRight size={12} />
          </button>
          <button title={t.collapsePanel} onClick={onClose} className="icon-circle-btn" style={{ width: 27, height: 27 }}>
            <X size={13} />
          </button>
        </div>
      </div>

      <div style={{ padding: '8px 12px', borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
        <div className="studio-seg-bar" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
          {(
            [
              ['style', t.tabStyle, Palette],
              ['widgets', t.tabWidgets, Sliders],
              ['tracks', t.tabTracks, Music2],
              ['monitors', t.tabSystem, Monitor],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className="studio-seg-btn"
              data-active={tab === key ? 'true' : 'false'}
              style={{ flexDirection: 'column', gap: 3, padding: '6px 4px', fontSize: 10.5 }}
            >
              <Icon size={13} />
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="aura-scroll" style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {tab === 'style' && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
              {BUILTIN_PRESETS.map((p) => (
                <button
                  key={p.id}
                  onClick={() => onApplyPreset(p.id)}
                  style={{
                    textAlign: 'left',
                    borderRadius: 12,
                    padding: 9,
                    cursor: 'pointer',
                    border: config.activePresetId === p.id ? '1.5px solid var(--accent)' : '1px solid rgba(255,255,255,0.1)',
                    background: 'rgba(255,255,255,0.04)',
                    color: '#fff',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                  }}
                >
                  <div style={{ height: 22, borderRadius: 6, background: p.previewGradient }} />
                  <div style={{ fontSize: 12, fontWeight: 700 }}>{t.presets[p.id]?.name ?? p.name}</div>
                </button>
              ))}
            </div>

            <div>
              <div className="studio-section-title" style={{ marginBottom: 6 }}>{t.accentSection}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                <button className={`aura-btn ${config.accentMode === 'windows' ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ accentMode: 'windows' })}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: windowsAccentColor }} />
                  {t.accentWindows}
                </button>
                <button className={`aura-btn ${config.accentMode === 'custom' ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ accentMode: 'custom' })}>
                  {t.accentCustom}
                </button>
                <button className={`aura-btn ${config.accentMode === 'cover' ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ accentMode: 'cover' })}>
                  {t.accentCover}
                </button>
              </div>
              {config.accentMode === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                  {['#ff6b35', '#ff3b6b', '#7c5cff', '#00b4d8', '#2de39b', '#ffd166'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() => onChangeConfig({ accentColor: hex })}
                      style={{ width: 22, height: 22, borderRadius: 7, background: hex, border: config.accentColor === hex ? '2px solid #fff' : 'none', cursor: 'pointer' }}
                    />
                  ))}
                  <input type="color" value={config.accentColor} onChange={(e) => onChangeConfig({ accentColor: e.target.value })} style={{ width: 26, height: 24, border: 'none', background: 'transparent' }} />
                </div>
              )}
            </div>

            <div>
              <div className="studio-section-title" style={{ marginBottom: 6 }}>
                <Disc3 size={12} /> {t.vinylCenterSection}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                {(
                  [
                    ['accent', t.vinylAccent],
                    ['windows', t.vinylWindows],
                    ['custom', t.vinylCustom],
                    ['cover', t.vinylCover],
                  ] as const
                ).map(([m, lbl]) => (
                  <button key={m} className={`aura-btn ${config.vinylCenterColorMode === m ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ vinylCenterColorMode: m })}>
                    {lbl}
                  </button>
                ))}
              </div>
              {config.vinylCenterColorMode === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                  {['#ff6b35', '#e63946', '#8338ec', '#3a86ff', '#06d6a0', '#ffb703'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() => onChangeConfig({ vinylCenterColor: hex })}
                      style={{ width: 22, height: 22, borderRadius: 7, background: hex, border: config.vinylCenterColor === hex ? '2px solid #fff' : 'none', cursor: 'pointer' }}
                    />
                  ))}
                  <input type="color" value={config.vinylCenterColor} onChange={(e) => onChangeConfig({ vinylCenterColor: e.target.value })} style={{ width: 26, height: 24, border: 'none', background: 'transparent' }} />
                </div>
              )}
              <div style={{ marginTop: 8 }}>
                <SwitchRow label={t.vinylShowCover} checked={config.vinylShowCover} onToggle={() => onChangeConfig({ vinylShowCover: !config.vinylShowCover })} />
              </div>
            </div>

            <div>
              <div className="studio-section-title" style={{ marginBottom: 6 }}>{t.bgSection}</div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                {(
                  [
                    ['carbon', t.bgCarbon],
                    ['aura', t.bgAura],
                    ['obsidian', t.bgObsidian],
                    ['custom', t.bgCustom],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    className={`aura-btn ${config.backgroundStyle === k ? 'aura-btn-accent' : ''}`}
                    onClick={() => (k === 'custom' ? onPickBackground() : onChangeConfig({ backgroundStyle: k }))}
                  >
                    {k === 'custom' && <FolderOpen size={12} />} {lbl}
                  </button>
                ))}
              </div>
              <div style={{ fontSize: 10.5, fontWeight: 600, color: 'rgba(255,255,255,0.52)', marginTop: 8, marginBottom: 5 }}>{t.bgAtmosphere}</div>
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
                      style={{ padding: '5px 4px', fontSize: 11 }}
                      onClick={() => onChangeConfig({ bgEffect: fx, showAmbientDust: fx !== 'none' })}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: 10.5, fontWeight: 600, color: 'rgba(255,255,255,0.52)', marginTop: 8, marginBottom: 5 }}>{t.bgTexture}</div>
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
                    style={{ padding: '5px 4px', fontSize: 11 }}
                    onClick={() => onChangeConfig({ bgPattern: pat })}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <SliderRow label={t.bgDim} valueLabel={`${Math.round((config.bgDim ?? 0.45) * 100)}%`} min={0} max={0.9} step={0.05} value={config.bgDim ?? 0.45} onChange={(v) => onChangeConfig({ bgDim: v })} />
                {(config.backgroundStyle === 'aura' || config.backgroundStyle === 'custom') && (
                  <SliderRow label={t.bgBlur} valueLabel={`${Math.round((config.bgBlur ?? 0.55) * 100)}%`} min={0} max={1} step={0.05} value={config.bgBlur ?? 0.55} onChange={(v) => onChangeConfig({ bgBlur: v })} />
                )}
              </div>
            </div>

            <SwitchRow label={t.edgeGlowTitle} checked={config.edgeGlowEnabled} onToggle={() => onChangeConfig({ edgeGlowEnabled: !config.edgeGlowEnabled })} />
            {config.edgeGlowEnabled && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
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
                      <button key={s} className={`aura-btn ${activeGlow === s ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ edgeGlowStyle: s })}>
                        {lbl}
                      </button>
                    );
                  })}
                </div>
                <SliderRow label={t.glowBrightness} valueLabel={`${Math.round(config.edgeGlowIntensity * 100)}%`} min={0.2} max={1.5} step={0.05} value={config.edgeGlowIntensity} onChange={(v) => onChangeConfig({ edgeGlowIntensity: v })} />
                <SliderRow label={t.glowThickness} valueLabel={`${Math.round((config.edgeGlowThickness ?? 1.0) * 100)}%`} min={0.4} max={1.8} step={0.05} value={config.edgeGlowThickness ?? 1.0} onChange={(v) => onChangeConfig({ edgeGlowThickness: v })} />
              </>
            )}
          </>
        )}

        {tab === 'widgets' && (
          <>
            <div className="studio-section-title">{t.lyricsStyleSection}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              {lyricsOptions.map((k) => (
                <button key={k} className={`aura-btn ${config.lyricsStyle === k ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ lyricsStyle: k })}>
                  <span>{t.lyricsStyles[k].name}</span>
                  {k === 'scatter' && <span className="badge-exp">{t.expBadge}</span>}
                </button>
              ))}
            </div>
            {config.lyricsStyle !== 'off' && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                  {(
                    [
                      ['smooth', t.wordSmooth],
                      ['word', t.wordByWord],
                      ['line', t.wordByLine],
                    ] as const
                  ).map(([mode, lbl]) => (
                    <button key={mode} className={`aura-btn ${(config.lyricsWordMode || 'smooth') === mode ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ lyricsWordMode: mode })}>
                      {lbl}
                    </button>
                  ))}
                </div>
                <SwitchRow label={t.aiAlignTitle} sub={t.aiAlignSub} checked={config.aiLyricsAlign !== false} onToggle={() => onChangeConfig({ aiLyricsAlign: !(config.aiLyricsAlign !== false) })} />
              </>
            )}
            <SliderRow
              label={t.globalSyncTitle}
              valueLabel={`${config.lyricsOffsetMs >= 0 ? '+' : ''}${config.lyricsOffsetMs} ${t.msUnit}`}
              min={-2500}
              max={2500}
              step={100}
              value={config.lyricsOffsetMs}
              onChange={(v) => onChangeConfig({ lyricsOffsetMs: Math.round(v) })}
            />
            <div className="studio-section-title">{t.widgetVisualizer}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              {(
                [
                  ['vinyl', t.visVinyl],
                  ['cassette', t.visCassette],
                  ['cd', t.visCd],
                  ['orb', t.visOrb],
                  ['radial', t.visRadial],
                  ['bars', t.visBars],
                  ['off', t.visHide],
                ] as const
              ).map(([k, lbl]) => (
                <button key={k} className={`aura-btn ${config.visualizerStyle === k ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ visualizerStyle: k })}>
                  {lbl}
                </button>
              ))}
            </div>
            <SliderRow label={t.vinylScale} valueLabel={`${Math.round(config.visualizerScale * 100)}%`} min={0.65} max={1.35} step={0.05} value={config.visualizerScale} onChange={(v) => onChangeConfig({ visualizerScale: v })} />
            <SliderRow label={t.audioSensitivity} valueLabel={`${Math.round(config.visualizerSensitivity * 100)}%`} min={0.5} max={2.2} step={0.05} value={config.visualizerSensitivity} onChange={(v) => onChangeConfig({ visualizerSensitivity: v })} />
            <SwitchRow label={t.widgetTrackDock} checked={config.showTrackDock} onToggle={() => onChangeConfig({ showTrackDock: !config.showTrackDock })} />
            <SwitchRow label={t.widgetPlayer} checked={config.showFloatingPlayer} onToggle={() => onChangeConfig({ showFloatingPlayer: !config.showFloatingPlayer })} />
            <SwitchRow label={t.widgetClock} checked={config.showClock} onToggle={() => onChangeConfig({ showClock: !config.showClock })} />
            <SwitchRow label={t.widgetWeather} checked={config.showWeather} onToggle={() => onChangeConfig({ showWeather: !config.showWeather })} />
            <SwitchRow label={t.widgetSysStats} checked={config.showSystemStats} onToggle={() => onChangeConfig({ showSystemStats: !config.showSystemStats })} />
            <button className="aura-btn" onClick={() => onChangeConfig({ widgetPositions: {} })}>
              <RotateCcw size={13} /> {t.resetPositions}
            </button>
          </>
        )}

        {tab === 'tracks' && (
          <>
            {media.sessions.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <button className={`aura-btn ${config.selectedSessionId === 'auto' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSelectSession('auto')}>
                  {t.autoActivePlayer}
                </button>
                {media.sessions.map((s) => (
                  <button key={s.id} className={`aura-btn ${s.isActive && config.selectedSessionId !== 'auto' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSelectSession(s.id)}>
                    <span>{s.appName}</span>
                    <span style={{ fontSize: 10.5, opacity: 0.65 }}>{s.status}</span>
                  </button>
                ))}
              </div>
            )}
            <div style={{ display: 'flex', gap: 6 }}>
              <button className="aura-btn aura-btn-accent" style={{ flex: 1 }} onClick={onOpenSearch}><Plus size={12} /> {t.searchMusic}</button>
              <button className="aura-btn" onClick={onPickLocalAudio}><FolderOpen size={12} /> {t.addMp3}</button>
            </div>
            {config.pinnedTracks.map((tr) => (
              <div key={tr.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 9px', borderRadius: 10, background: 'rgba(255,255,255,0.04)' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tr.title}</div>
                  <div style={{ fontSize: 10.5, opacity: 0.55 }}>{tr.artist}</div>
                </div>
                <button className="icon-circle-btn" style={{ width: 24, height: 24 }} onClick={() => onUnpinTrack(tr.id)}><Trash2 size={11} /></button>
              </div>
            ))}
          </>
        )}

        {tab === 'monitors' && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button className={`aura-btn ${config.monitorMode === 'all' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('all', '')}>
                <span>{t.monitorsAll}</span>{config.monitorMode === 'all' && <Check size={13} />}
              </button>
              <button className={`aura-btn ${config.monitorMode === 'primary' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('primary', '')}>
                <span>{t.monitorsPrimary}</span>{config.monitorMode === 'primary' && <Check size={13} />}
              </button>
              {monitors.map((m) => (
                <button key={m.id} className={`aura-btn ${config.monitorMode === 'single' && config.selectedMonitorId === m.id ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('single', m.id)}>
                  <span>{m.name}</span><span style={{ opacity: 0.65 }}>{m.width}×{m.height}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button className={`aura-btn ${config.desktopMode === 'wallpaper' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSetDesktopMode('wallpaper')}>
                <Layers size={13} /> {t.modeWallpaper}
              </button>
              <button className={`aura-btn ${config.desktopMode === 'overlay' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSetDesktopMode('overlay')}>
                <Layers size={13} /> {t.modeOverlay}
              </button>
            </div>
            <SwitchRow label={t.autoPauseFs} checked={config.autoPauseFullscreen} onToggle={() => onChangeConfig({ autoPauseFullscreen: !config.autoPauseFullscreen })} />
            <SwitchRow label={t.autoStartWin} checked={autoStart} onToggle={() => onSetAutoStart(!autoStart)} />
          </>
        )}
      </div>

      <div style={{ padding: 12, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        <button onClick={onPinToDesktop} className="aura-btn aura-btn-accent" style={{ width: '100%', padding: '10px 12px', fontWeight: 700 }}>
          <Pin size={14} /> {t.pinToDesktop} (Esc)
        </button>
      </div>
    </div>
  );
};
