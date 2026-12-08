import React, { useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  FolderOpen,
  Layers,
  LayoutGrid,
  Monitor,
  Music2,
  Palette,
  Pin,
  RotateCcw,
  X,
} from 'lucide-react';
import type { AppConfig, LyricsStyle, MediaState, MonitorInfo, UiLanguage } from '../types/aura';
import { BUILTIN_PRESETS } from '../utils/presets';
import { formatAppName, formatMonitorName, formatSessionStatus, getLocale, resolveLang } from '../utils/i18n';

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
      <div style={{ fontSize: 12.5, fontWeight: 500, color: '#eceef2' }}>{label}</div>
      {sub && <div style={{ fontSize: 11, color: '#7c828f', marginTop: 1 }}>{sub}</div>}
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
      <span style={{ color: '#c4c8d1', fontWeight: 500 }}>{label}</span>
      <span style={{ color: '#7c828f', fontVariantNumeric: 'tabular-nums' }}>{valueLabel}</span>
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
  onSelectSession,
  onPinToDesktop,
}) => {
  const [tab, setTab] = useState<TabKey>('style');
  const [side, setSide] = useState<'right' | 'left'>('right');
  if (!open) return null;

  const lang: UiLanguage = resolveLang(config.language);
  const t = getLocale(lang);

  const lyricsOptions: LyricsStyle[] = ['kinetic', 'cursor', 'depth', 'poster', 'scatter', 'typewriter', 'chat', 'karaoke', 'editorial', 'code', 'off'];

  return (
    <div
      style={{
        position: 'fixed',
        top: 66,
        ...(side === 'right' ? { right: 18 } : { left: 18 }),
        bottom: 58,
        width: 340,
        borderRadius: 12,
        background: '#111216',
        border: '1px solid rgba(255,255,255,0.08)',
        boxShadow: '0 16px 40px rgba(0, 0, 0, 0.55)',
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '12px 14px',
          borderBottom: '1px solid rgba(255,255,255,0.065)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}
      >
        <div>
          <div style={{ fontSize: 13.5, fontWeight: 600, color: '#f3f4f6' }}>{t.drawerTitle}</div>
          <div style={{ fontSize: 11, color: '#7c828f' }}>{t.drawerSub}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <div className="pref-lang">
            <button className="pref-lang-btn" data-active={lang === 'ru' ? 'true' : 'false'} onClick={() => onChangeConfig({ language: 'ru' })}>
              RU
            </button>
            <button className="pref-lang-btn" data-active={lang === 'en' ? 'true' : 'false'} onClick={() => onChangeConfig({ language: 'en' })}>
              EN
            </button>
          </div>
          <button
            title={side === 'right' ? t.movePanelLeft : t.movePanelRight}
            onClick={() => setSide((s) => (s === 'right' ? 'left' : 'right'))}
            className="pref-btn-ghost"
            style={{ padding: 5 }}
          >
            <ArrowLeftRight size={13} />
          </button>
          <button title={t.collapsePanel} onClick={onClose} className="pref-btn-ghost" style={{ padding: 5 }}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div style={{ padding: '8px 10px', borderBottom: '1px solid rgba(255,255,255,0.065)' }}>
        <div className="pref-seg" style={{ width: '100%', gridTemplateColumns: 'repeat(4, 1fr)' }}>
          {(
            [
              ['style', t.tabStyle, Palette],
              ['widgets', t.tabWidgets, LayoutGrid],
              ['tracks', t.tabTracks, Music2],
              ['monitors', t.tabSystem, Monitor],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              onClick={() => setTab(key)}
              className="pref-seg-btn"
              data-active={tab === key ? 'true' : 'false'}
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '6px 4px', fontSize: 10.5 }}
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
              {BUILTIN_PRESETS.map((p) => {
                const loc = t.presets[p.id];
                const isActive = config.activePresetId === p.id;
                return (
                  <button
                    key={p.id}
                    onClick={() => onApplyPreset(p.id)}
                    className="pref-theme-card"
                    data-active={isActive ? 'true' : 'false'}
                  >
                    <div className="pref-theme-swatch" style={{ background: p.previewGradient, height: 26 }}>
                      {loc?.badge && <span className="pref-theme-pill">{loc.badge}</span>}
                      {isActive && (
                        <span className="pref-theme-check">
                          <Check size={9} color="#ffffff" strokeWidth={3} />
                        </span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, fontWeight: 600, padding: '0 2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {loc?.name ?? p.name}
                    </div>
                  </button>
                );
              })}
            </div>

            <div>
              <div className="pref-section-label">{t.accentSection}</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                <button className={`pref-btn ${config.accentMode === 'windows' ? 'pref-btn-active' : ''}`} onClick={() => onChangeConfig({ accentMode: 'windows' })}>
                  <span style={{ width: 8, height: 8, borderRadius: '50%', background: windowsAccentColor }} />
                  {t.accentWindows}
                </button>
                <button className={`pref-btn ${config.accentMode === 'custom' ? 'pref-btn-active' : ''}`} onClick={() => onChangeConfig({ accentMode: 'custom' })}>
                  {t.accentCustom}
                </button>
                <button className={`pref-btn ${config.accentMode === 'cover' ? 'pref-btn-active' : ''}`} onClick={() => onChangeConfig({ accentMode: 'cover' })}>
                  {t.accentCover}
                </button>
              </div>
              {config.accentMode === 'custom' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 8 }}>
                  {['#ff6b35', '#ef4444', '#8b5cf6', '#06b6d4', '#22c55e', '#eab308'].map((hex) => (
                    <button
                      key={hex}
                      onClick={() => onChangeConfig({ accentColor: hex })}
                      style={{ width: 20, height: 20, borderRadius: '50%', background: hex, border: config.accentColor === hex ? '2px solid #fff' : 'none', cursor: 'pointer' }}
                    />
                  ))}
                  <input type="color" value={config.accentColor} onChange={(e) => onChangeConfig({ accentColor: e.target.value })} style={{ width: 24, height: 22, border: 'none', background: 'transparent' }} />
                </div>
              )}
            </div>

            <div>
              <div className="pref-section-label">{t.bgSection}</div>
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
                    className={`pref-btn ${config.backgroundStyle === k ? 'pref-btn-active' : ''}`}
                    onClick={() => (k === 'custom' ? onPickBackground() : onChangeConfig({ backgroundStyle: k }))}
                  >
                    {k === 'custom' && <FolderOpen size={12} />} {lbl}
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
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
                      <button key={s} className={`pref-btn ${activeGlow === s ? 'pref-btn-active' : ''}`} onClick={() => onChangeConfig({ edgeGlowStyle: s })}>
                        {lbl}
                      </button>
                    );
                  })}
                </div>
                <SliderRow label={t.glowBrightness} valueLabel={`${Math.round(config.edgeGlowIntensity * 100)}%`} min={0.2} max={1.5} step={0.05} value={config.edgeGlowIntensity} onChange={(v) => onChangeConfig({ edgeGlowIntensity: v })} />
              </>
            )}
          </>
        )}

        {tab === 'widgets' && (
          <>
            <div className="pref-section-label">{t.lyricsStyleSection}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              {lyricsOptions.map((k) => (
                <button key={k} className={`pref-btn ${config.lyricsStyle === k ? 'pref-btn-active' : ''}`} onClick={() => onChangeConfig({ lyricsStyle: k })}>
                  <span>{t.lyricsStyles[k].name}</span>
                </button>
              ))}
            </div>
            {config.lyricsStyle !== 'off' && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                {(
                  [
                    ['smooth', t.wordSmooth],
                    ['word', t.wordByWord],
                    ['line', t.wordByLine],
                  ] as const
                ).map(([mode, lbl]) => (
                  <button key={mode} className={`pref-btn ${(config.lyricsWordMode || 'smooth') === mode ? 'pref-btn-active' : ''}`} onClick={() => onChangeConfig({ lyricsWordMode: mode })}>
                    {lbl}
                  </button>
                ))}
              </div>
            )}
                {(config.lyricsStyle === 'cursor' || config.lyricsStyle === 'depth') && (
                  <button
                    className={`pref-btn ${config.lyricsFullScreen ? 'pref-btn-active' : ''}`}
                    style={{ width: '100%', justifyContent: 'space-between', marginTop: 2 }}
                    onClick={() => onChangeConfig({ lyricsFullScreen: !config.lyricsFullScreen })}
                  >
                    <span>{t.lyricsFullScreenTitle}</span>
                    <span style={{ opacity: 0.8 }}>{config.lyricsFullScreen ? t.on : t.off}</span>
                  </button>
                )}
            <div className="pref-section-label">{t.widgetVisualizer}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              {(
                [
                  ['vinyl', t.visVinyl],
                  ['cassette', t.visCassette],
                  ['cd', t.visCd],
                  ['orb', t.visOrb],
                  ['radial', t.visRadial],
                  ['bars', t.visBars],
                  ['lily', t.visLily],
                  ['lycoris', t.visLycoris],
                  ['off', t.visHide],
                ] as const
              ).map(([k, lbl]) => {
                const isAct = config.visualizerStyle === k || (k === 'lycoris' && (config.visualizerStyle as string) === 'sakura');
                return (
                <button key={k} className={`pref-btn ${isAct ? 'pref-btn-active' : ''}`} onClick={() => onChangeConfig({ visualizerStyle: k })}>
                  {lbl}
                </button>
                );
              })}
            </div>
            <SwitchRow label={t.widgetTrackDock} checked={config.showTrackDock} onToggle={() => onChangeConfig({ showTrackDock: !config.showTrackDock })} />
            <SwitchRow label={t.widgetPlayer} checked={config.showFloatingPlayer} onToggle={() => onChangeConfig({ showFloatingPlayer: !config.showFloatingPlayer })} />
            <SwitchRow label={t.widgetClock} checked={config.showClock} onToggle={() => onChangeConfig({ showClock: !config.showClock })} />
            <SwitchRow label={t.widgetWeather} checked={config.showWeather} onToggle={() => onChangeConfig({ showWeather: !config.showWeather })} />
            <SwitchRow label={t.widgetSysStats} checked={config.showSystemStats} onToggle={() => onChangeConfig({ showSystemStats: !config.showSystemStats })} />
            <button className="pref-btn" onClick={() => onChangeConfig({ widgetPositions: {} })}>
              <RotateCcw size={13} /> {t.resetPositions}
            </button>
          </>
        )}

        {tab === 'tracks' && (
          <>
            <div className="pref-section-label">{t.audioSource}</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <button className={`pref-btn ${config.selectedSessionId === 'auto' ? 'pref-btn-active' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSelectSession('auto')}>
                {t.autoActivePlayer}
              </button>
              {media.sessions.length === 0 ? (
                <div style={{ fontSize: 11.5, color: '#7c828f', lineHeight: 1.45, padding: '8px 4px' }}>
                  {t.noActivePlayersHint}
                </div>
              ) : (
                media.sessions.map((s) => (
                  <button key={s.id} className={`pref-btn ${s.isActive && config.selectedSessionId !== 'auto' ? 'pref-btn-active' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSelectSession(s.id)}>
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{formatAppName(s.appName, lang)}</span>
                    <span style={{ fontSize: 10.5, opacity: 0.65, flexShrink: 0 }}>{formatSessionStatus(s.status, lang)}</span>
                  </button>
                ))
              )}
            </div>
          </>
        )}

        {tab === 'monitors' && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <button className={`pref-btn ${config.monitorMode === 'all' ? 'pref-btn-active' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('all', '')}>
                <span>{t.monitorsAll}</span>{config.monitorMode === 'all' && <Check size={13} />}
              </button>
              <button className={`pref-btn ${config.monitorMode === 'primary' ? 'pref-btn-active' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('primary', '')}>
                <span>{t.monitorsPrimary}</span>{config.monitorMode === 'primary' && <Check size={13} />}
              </button>
              {monitors.map((m) => (
                <button key={m.id} className={`pref-btn ${config.monitorMode === 'single' && config.selectedMonitorId === m.id ? 'pref-btn-active' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('single', m.id)}>
                  <span>{formatMonitorName(m, lang)}</span><span style={{ color: '#7c828f' }}>{m.width}×{m.height}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
              <button className={`pref-btn ${config.desktopMode === 'wallpaper' ? 'pref-btn-active' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSetDesktopMode('wallpaper')}>
                <Layers size={13} /> {t.modeWallpaper}
              </button>
              <button className={`pref-btn ${config.desktopMode === 'overlay' ? 'pref-btn-active' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSetDesktopMode('overlay')}>
                <Layers size={13} /> {t.modeOverlay}
              </button>
            </div>
            <SwitchRow
              label={t.autoHideTaskbar}
              sub={t.autoHideTaskbarSub}
              checked={Boolean(config.autoHideTaskbar)}
              onToggle={() => onChangeConfig({ autoHideTaskbar: !config.autoHideTaskbar })}
            />
            <SwitchRow label={t.autoPauseFs} checked={config.autoPauseFullscreen} onToggle={() => onChangeConfig({ autoPauseFullscreen: !config.autoPauseFullscreen })} />
            <SwitchRow label={t.autoStartWin} checked={autoStart} onToggle={() => onSetAutoStart(!autoStart)} />
          </>
        )}
      </div>

      <div style={{ padding: 10, borderTop: '1px solid rgba(255,255,255,0.065)' }}>
        <button onClick={onPinToDesktop} className="pref-btn pref-btn-active" style={{ width: '100%', padding: '8px 12px', fontWeight: 600 }}>
          <Pin size={13} /> {t.pinToDesktop} (Esc)
        </button>
      </div>
    </div>
  );
};
