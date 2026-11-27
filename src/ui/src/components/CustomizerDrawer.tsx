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
import type { AppConfig, MediaState, MonitorInfo } from '../types/aura';
import { BUILTIN_PRESETS } from '../utils/presets';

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

  return (
    <div
      className="glass-panel"
      style={{
        position: 'fixed',
        top: 66,
        ...(side === 'right' ? { right: 18 } : { left: 18 }),
        bottom: 58,
        width: 344,
        borderRadius: 22,
        zIndex: 60,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          padding: '14px 16px',
          borderBottom: '1px solid rgba(255,255,255,0.08)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Sparkles size={16} color="var(--accent)" />
          <div>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Панель виджетов</div>
            <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.52)' }}>Перенеси влево/вправо или сверни</div>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button
            title={side === 'right' ? 'Перенести панель влево' : 'Перенести панель вправо'}
            onClick={() => setSide((s) => (s === 'right' ? 'left' : 'right'))}
            className="icon-circle-btn"
            style={{ width: 28, height: 28 }}
          >
            <ArrowLeftRight size={13} />
          </button>
          <button title="Свернуть панель (не выходя из перетаскивания)" onClick={onClose} className="icon-circle-btn" style={{ width: 28, height: 28 }}>
            <X size={14} />
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 5, padding: '8px 12px', borderBottom: '1px solid rgba(255,255,255,0.07)' }}>
        {(
          [
            ['style', 'Оформление', Palette],
            ['widgets', 'Виджеты', Sliders],
            ['tracks', 'Треки', Music2],
            ['monitors', 'Экран', Monitor],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`aura-btn ${tab === key ? 'aura-btn-accent' : ''}`}
            style={{ flexDirection: 'column', gap: 3, padding: '7px 4px', fontSize: 11 }}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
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
                  <div style={{ fontSize: 12, fontWeight: 700 }}>{p.name}</div>
                </button>
              ))}
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(255,255,255,0.48)', marginBottom: 6 }}>
                Основной цвет
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 }}>
                <button className={`aura-btn ${config.accentMode === 'windows' ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ accentMode: 'windows' })}>
                  <span style={{ width: 9, height: 9, borderRadius: '50%', background: windowsAccentColor }} />
                  Windows
                </button>
                <button className={`aura-btn ${config.accentMode === 'custom' ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ accentMode: 'custom' })}>
                  Свой
                </button>
                <button className={`aura-btn ${config.accentMode === 'cover' ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ accentMode: 'cover' })}>
                  Из обложки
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
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(255,255,255,0.48)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Disc3 size={12} /> Цвет центра пластинки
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
                    onClick={() => onChangeConfig({ vinylCenterColorMode: m })}
                  >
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
                <SwitchRow
                  label="Обложка в центре пластинки"
                  checked={config.vinylShowCover}
                  onToggle={() => onChangeConfig({ vinylShowCover: !config.vinylShowCover })}
                />
              </div>
            </div>

            <div>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'rgba(255,255,255,0.48)', marginBottom: 6 }}>
                Фон рабочего стола
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                {(
                  [
                    ['carbon', 'Тёмный'],
                    ['aura', 'Размытая обложка'],
                    ['obsidian', 'Чёрный'],
                    ['custom', 'Свой файл'],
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
              <div style={{ fontSize: 10.5, fontWeight: 600, color: 'rgba(255,255,255,0.52)', marginTop: 8, marginBottom: 5 }}>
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
                      style={{ padding: '5px 4px', fontSize: 11 }}
                      onClick={() => onChangeConfig({ bgEffect: fx, showAmbientDust: fx !== 'none' })}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
              <div style={{ fontSize: 10.5, fontWeight: 600, color: 'rgba(255,255,255,0.52)', marginTop: 8, marginBottom: 5 }}>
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
                      style={{ padding: '5px 4px', fontSize: 11 }}
                      onClick={() => onChangeConfig({ bgPattern: pat })}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <SliderRow label="Затемнение фона" valueLabel={`${Math.round((config.bgDim ?? 0.45) * 100)}%`} min={0} max={0.9} step={0.05} value={config.bgDim ?? 0.45} onChange={(v) => onChangeConfig({ bgDim: v })} />
                {(config.backgroundStyle === 'aura' || config.backgroundStyle === 'custom') && (
                  <SliderRow label="Размытие фона" valueLabel={`${Math.round((config.bgBlur ?? 0.55) * 100)}%`} min={0} max={1} step={0.05} value={config.bgBlur ?? 0.55} onChange={(v) => onChangeConfig({ bgBlur: v })} />
                )}
              </div>
            </div>

            <SwitchRow label="Подсветка по краям" checked={config.edgeGlowEnabled} onToggle={() => onChangeConfig({ edgeGlowEnabled: !config.edgeGlowEnabled })} />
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
                      <button key={s} className={`aura-btn ${activeGlow === s ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ edgeGlowStyle: s })}>
                        {lbl}
                      </button>
                    );
                  })}
                </div>
                <SliderRow label="Яркость подсветки" valueLabel={`${Math.round(config.edgeGlowIntensity * 100)}%`} min={0.2} max={1.5} step={0.05} value={config.edgeGlowIntensity} onChange={(v) => onChangeConfig({ edgeGlowIntensity: v })} />
                <SliderRow label="Толщина / размер" valueLabel={`${Math.round((config.edgeGlowThickness ?? 1.0) * 100)}%`} min={0.4} max={1.8} step={0.05} value={config.edgeGlowThickness ?? 1.0} onChange={(v) => onChangeConfig({ edgeGlowThickness: v })} />
              </>
            )}
          </>
        )}

        {tab === 'widgets' && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              {(
                [
                  ['kinetic', 'Текст: Крупно'],
                  ['chat', 'Текст: Мессенджер'],
                  ['code', 'Текст: Код (IDE)'],
                  ['editorial', 'Текст: Карточка'],
                  ['karaoke', 'Текст: Караоке'],
                  ['off', 'Текст: Скрыт'],
                ] as const
              ).map(([k, lbl]) => (
                <button key={k} className={`aura-btn ${config.lyricsStyle === k ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ lyricsStyle: k })}>
                  {lbl}
                </button>
              ))}
            </div>
            {config.lyricsStyle !== 'off' && (
              <>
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
                      onClick={() => onChangeConfig({ lyricsWordMode: mode })}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
                <SwitchRow
                  label="AI-синхронизация по аудио"
                  sub="Точные таймкоды слов по звуку трека"
                  checked={config.aiLyricsAlign !== false}
                  onToggle={() => onChangeConfig({ aiLyricsAlign: !(config.aiLyricsAlign !== false) })}
                />
              </>
            )}
            <SliderRow label="Сдвиг текста" valueLabel={`${config.lyricsOffsetMs >= 0 ? '+' : ''}${config.lyricsOffsetMs} мс`} min={-2500} max={2500} step={100} value={config.lyricsOffsetMs} onChange={(v) => onChangeConfig({ lyricsOffsetMs: v })} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              {(
                [
                  ['vinyl', 'Пластинка'],
                  ['cassette', 'Кассета'],
                  ['cd', 'CD-диск'],
                  ['orb', 'Живая сфера'],
                  ['radial', 'Круговой спектр'],
                  ['bars', 'Полосы'],
                  ['off', 'Скрыть'],
                ] as const
              ).map(([k, lbl]) => (
                <button key={k} className={`aura-btn ${config.visualizerStyle === k ? 'aura-btn-accent' : ''}`} onClick={() => onChangeConfig({ visualizerStyle: k })}>
                  {lbl}
                </button>
              ))}
            </div>
            <SliderRow label="Размер пластинки" valueLabel={`${Math.round(config.visualizerScale * 100)}%`} min={0.65} max={1.35} step={0.05} value={config.visualizerScale} onChange={(v) => onChangeConfig({ visualizerScale: v })} />
            <SliderRow label="Чувствительность к звуку" valueLabel={`${Math.round(config.visualizerSensitivity * 100)}%`} min={0.5} max={2.2} step={0.05} value={config.visualizerSensitivity} onChange={(v) => onChangeConfig({ visualizerSensitivity: v })} />
            <SwitchRow label="Список треков" checked={config.showTrackDock} onToggle={() => onChangeConfig({ showTrackDock: !config.showTrackDock })} />
            <SwitchRow label="Плеер" checked={config.showFloatingPlayer} onToggle={() => onChangeConfig({ showFloatingPlayer: !config.showFloatingPlayer })} />
            <SwitchRow label="Часы и дата" checked={config.showClock} onToggle={() => onChangeConfig({ showClock: !config.showClock })} />
            <SwitchRow label="Погода" checked={config.showWeather} onToggle={() => onChangeConfig({ showWeather: !config.showWeather })} />
            <SwitchRow label="Нагрузка ПК" checked={config.showSystemStats} onToggle={() => onChangeConfig({ showSystemStats: !config.showSystemStats })} />
            <button className="aura-btn" onClick={() => onChangeConfig({ widgetPositions: {} })}>
              <RotateCcw size={13} /> Сбросить позиции
            </button>
          </>
        )}

        {tab === 'tracks' && (
          <>
            {media.sessions.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                <button className={`aura-btn ${config.selectedSessionId === 'auto' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSelectSession('auto')}>
                  Автоматически (активный плеер)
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
              <button className="aura-btn aura-btn-accent" style={{ flex: 1 }} onClick={onOpenSearch}><Plus size={12} /> Поиск музыки</button>
              <button className="aura-btn" onClick={onPickLocalAudio}><FolderOpen size={12} /> + MP3</button>
            </div>
            {config.pinnedTracks.map((t) => (
              <div key={t.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '7px 9px', borderRadius: 10, background: 'rgba(255,255,255,0.04)' }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</div>
                  <div style={{ fontSize: 10.5, opacity: 0.55 }}>{t.artist}</div>
                </div>
                <button className="icon-circle-btn" style={{ width: 24, height: 24 }} onClick={() => onUnpinTrack(t.id)}><Trash2 size={11} /></button>
              </div>
            ))}
          </>
        )}

        {tab === 'monitors' && (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button className={`aura-btn ${config.monitorMode === 'all' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('all', '')}>
                <span>На всех мониторах</span>{config.monitorMode === 'all' && <Check size={13} />}
              </button>
              <button className={`aura-btn ${config.monitorMode === 'primary' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('primary', '')}>
                <span>Только основной монитор</span>{config.monitorMode === 'primary' && <Check size={13} />}
              </button>
              {monitors.map((m) => (
                <button key={m.id} className={`aura-btn ${config.monitorMode === 'single' && config.selectedMonitorId === m.id ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'space-between' }} onClick={() => onSetMonitors('single', m.id)}>
                  <span>{m.name}</span><span style={{ opacity: 0.65 }}>{m.width}×{m.height}</span>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <button className={`aura-btn ${config.desktopMode === 'wallpaper' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSetDesktopMode('wallpaper')}>
                <Layers size={13} /> Живые обои (за иконками)
              </button>
              <button className={`aura-btn ${config.desktopMode === 'overlay' ? 'aura-btn-accent' : ''}`} style={{ justifyContent: 'flex-start' }} onClick={() => onSetDesktopMode('overlay')}>
                <Layers size={13} /> Поверх обоев (позади окон)
              </button>
            </div>
            <SwitchRow label="Пауза в играх и полном экране" checked={config.autoPauseFullscreen} onToggle={() => onChangeConfig({ autoPauseFullscreen: !config.autoPauseFullscreen })} />
            <SwitchRow label="Автозагрузка с Windows" checked={autoStart} onToggle={() => onSetAutoStart(!autoStart)} />
          </>
        )}
      </div>

      <div style={{ padding: 12, borderTop: '1px solid rgba(255,255,255,0.08)' }}>
        <button onClick={onPinToDesktop} className="aura-btn aura-btn-accent" style={{ width: '100%', padding: '10px 12px', fontWeight: 700 }}>
          <Pin size={14} /> Сохранить и закрыть (Esc)
        </button>
      </div>
    </div>
  );
};
