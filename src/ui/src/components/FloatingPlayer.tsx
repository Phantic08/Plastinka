import React, { useState } from 'react';
import {
  ChevronDown,
  Disc3,
  MessageSquareQuote,
  Pause,
  Pin,
  Play,
  Repeat,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';
import type { LyricsStyle, MediaState, PlayerStyle } from '../types/aura';
import { formatDuration } from '../utils/lyricsSync';
import { usePlaybackClock } from '../utils/usePlaybackClock';

interface FloatingPlayerProps {
  media: MediaState;
  paused: boolean;
  playerStyle: PlayerStyle;
  accentHex: string;
  accentRgb: string;
  lyricsStyle: LyricsStyle;
  isPinnedCurrent: boolean;
  builtinVolume: number;
  onControl: (action: string, posMs?: number) => void;
  onSelectSession: (sessionId: string) => void;
  onCycleLyrics: () => void;
  trackOffsetMs?: number;
  onNudgeTrackOffset?: (deltaMs: number) => void;
  onResetTrackOffset?: () => void;
  onPinCurrent: () => void;
  onOpenSearch: () => void;
  onOpenCustomizer: () => void;
  onChangeBuiltinVolume: (v: number) => void;
}

export const FloatingPlayer: React.FC<FloatingPlayerProps> = ({
  media,
  paused,
  playerStyle,
  accentHex,
  accentRgb,
  lyricsStyle,
  isPinnedCurrent,
  builtinVolume,
  onControl,
  onSelectSession,
  onCycleLyrics,
  trackOffsetMs = 0,
  onNudgeTrackOffset,
  onResetTrackOffset,
  onPinCurrent,
  onOpenSearch,
  onOpenCustomizer,
  onChangeBuiltinVolume,
}) => {
  const [showSessions, setShowSessions] = useState(false);
  const positionMs = usePlaybackClock(media, paused);

  const progress =
    media.durationMs > 0 ? Math.min(100, Math.max(0, (positionMs / media.durationMs) * 100)) : 0;

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!media.durationMs || (!media.canSeek && media.source !== 'builtin')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    onControl('seek', ratio * media.durationMs);
  };

  // Ultra-slim horizontal bar variant
  if (playerStyle === 'bar') {
    return (
      <div
        className="glass-panel"
        style={{
          width: 440,
          borderRadius: 18,
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
        }}
      >
        <div
          style={{
            width: 46,
            height: 46,
            borderRadius: 11,
            overflow: 'hidden',
            flexShrink: 0,
            background: `linear-gradient(135deg, rgba(${accentRgb}, 0.5), #141724)`,
            display: 'grid',
            placeItems: 'center',
          }}
        >
          {media.thumbnailDataUrl ? (
            <img src={media.thumbnailDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <Disc3 size={22} color="rgba(255,255,255,0.7)" />
          )}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {media.hasMedia ? media.title : 'Ожидание трека'}
          </div>
          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.58)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginBottom: 5 }}>
            {media.hasMedia ? `${media.artist || media.appName}` : 'YT Music / браузер / Spotify'}
          </div>
          <div onClick={handleSeek} style={{ height: 4, borderRadius: 999, background: 'rgba(255,255,255,0.14)', cursor: 'pointer', overflow: 'hidden' }}>
            <div style={{ width: `${progress}%`, height: '100%', background: accentHex, transition: 'width 100ms linear' }} />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button title="Назад" onClick={() => onControl('prev')} className="icon-circle-btn" style={{ width: 30, height: 30 }}>
            <SkipBack size={13} />
          </button>
          <button
            title={media.status === 'Playing' ? 'Пауза' : 'Воспроизвести'}
            onClick={() => onControl('toggle')}
            style={{ width: 36, height: 36, borderRadius: '50%', border: 'none', background: '#fff', color: '#090b12', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
          >
            {media.status === 'Playing' ? <Pause size={15} fill="#090b12" /> : <Play size={15} fill="#090b12" style={{ marginLeft: 1 }} />}
          </button>
          <button title="Вперёд" onClick={() => onControl('next')} className="icon-circle-btn" style={{ width: 30, height: 30 }}>
            <SkipForward size={13} />
          </button>
        </div>
      </div>
    );
  }

  // Compact modern studio card (default — never clips behind Windows taskbar!)
  const isFull = playerStyle === 'full';

  return (
    <div
      className="glass-panel"
      style={{
        width: isFull ? 304 : 292,
        borderRadius: 22,
        padding: isFull ? 16 : 13,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: isFull ? 12 : 9,
        position: 'relative',
      }}
    >
      {/* Top source pill + quick action buttons */}
      <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div style={{ position: 'relative' }}>
          <button
            onClick={() => setShowSessions((v) => !v)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '3px 9px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.11)',
              background: 'rgba(255,255,255,0.06)',
              color: 'rgba(255,255,255,0.86)',
              fontSize: 10.5,
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: media.status === 'Playing' ? '#34d399' : accentHex,
              }}
            />
            <span>{media.source === 'builtin' ? 'Встроенный плеер' : media.appName || 'Плеер'}</span>
            {media.sessions.length > 1 && <ChevronDown size={11} />}
          </button>

          {showSessions && media.sessions.length > 0 && (
            <div
              className="glass-panel"
              style={{
                position: 'absolute',
                top: 28,
                left: 0,
                minWidth: 210,
                borderRadius: 12,
                padding: 5,
                zIndex: 30,
                display: 'flex',
                flexDirection: 'column',
                gap: 3,
              }}
            >
              <button className="aura-btn" style={{ justifyContent: 'flex-start', border: 'none' }} onClick={() => { onSelectSession('auto'); setShowSessions(false); }}>
                Авто (активный плеер)
              </button>
              {media.sessions.map((s) => (
                <button
                  key={s.id}
                  className={`aura-btn ${s.isActive ? 'aura-btn-accent' : ''}`}
                  style={{ justifyContent: 'space-between', border: 'none' }}
                  onClick={() => { onSelectSession(s.id); setShowSessions(false); }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 130 }}>{s.appName}</span>
                  <span style={{ fontSize: 10, opacity: 0.7 }}>{s.status === 'Playing' ? '▶' : '❚❚'}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 5 }}>
          {media.hasMedia && (
            <button
              title={isPinnedCurrent ? 'В избранном' : 'Добавить в избранное'}
              onClick={onPinCurrent}
              className="icon-circle-btn"
              style={{
                width: 26,
                height: 26,
                background: isPinnedCurrent ? `rgba(${accentRgb}, 0.35)` : undefined,
              }}
            >
              <Pin size={12} />
            </button>
          )}
          <button title="Поиск трека" onClick={onOpenSearch} className="icon-circle-btn" style={{ width: 26, height: 26 }}>
            <Search size={12} />
          </button>
          <button title="Настройки" onClick={onOpenCustomizer} className="icon-circle-btn" style={{ width: 26, height: 26 }}>
            <SlidersHorizontal size={12} />
          </button>
        </div>
      </div>

      {/* Album Art & Metadata */}
      {isFull ? (
        <>
          <div
            style={{
              width: 152,
              height: 152,
              borderRadius: 18,
              overflow: 'hidden',
              background: `linear-gradient(135deg, rgba(${accentRgb}, 0.45), #131622)`,
              boxShadow: `0 14px 32px rgba(0,0,0,0.52), 0 0 26px rgba(${accentRgb}, 0.28)`,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {media.thumbnailDataUrl ? (
              <img src={media.thumbnailDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={52} color="rgba(255,255,255,0.6)" />
            )}
          </div>
          <div style={{ textAlign: 'center', width: '100%' }}>
            <div style={{ fontSize: 15, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.title : 'Ничего не играет'}
            </div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.artist || media.appName : 'Включи любой плеер'}
            </div>
          </div>
        </>
      ) : (
        <div style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 11 }}>
          <div
            style={{
              width: 60,
              height: 60,
              borderRadius: 13,
              overflow: 'hidden',
              flexShrink: 0,
              background: `linear-gradient(135deg, rgba(${accentRgb}, 0.45), #131622)`,
              boxShadow: `0 8px 20px rgba(0,0,0,0.45)`,
              display: 'grid',
              placeItems: 'center',
            }}
          >
            {media.thumbnailDataUrl ? (
              <img src={media.thumbnailDataUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={28} color="rgba(255,255,255,0.65)" />
            )}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.title : 'Ничего не играет'}
            </div>
            <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.6)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.artist || media.appName : 'Включи YT Music или Spotify'}
            </div>
          </div>
        </div>
      )}

      {/* Progress Bar */}
      <div style={{ width: '100%' }}>
        <div
          onClick={handleSeek}
          style={{
            height: 5,
            borderRadius: 999,
            background: 'rgba(255,255,255,0.14)',
            cursor: media.canSeek || media.source === 'builtin' ? 'pointer' : 'default',
            overflow: 'hidden',
          }}
        >
          <div
            style={{
              width: `${progress}%`,
              height: '100%',
              borderRadius: 999,
              background: `linear-gradient(90deg, ${accentHex}, #ffffff)`,
              transition: 'width 100ms linear',
            }}
          />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4, fontSize: 10, color: 'rgba(255,255,255,0.48)', fontVariantNumeric: 'tabular-nums' }}>
          <span>{formatDuration(positionMs)}</span>
          <span>{formatDuration(media.durationMs)}</span>
        </div>
      </div>

      {/* Controls */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <button title="Перемешать" onClick={() => onControl('shuffle')} className="icon-circle-btn" style={{ width: 28, height: 28, color: media.isShuffle ? accentHex : undefined }}>
          <Shuffle size={12} />
        </button>
        <button title="Предыдущий" onClick={() => onControl('prev')} className="icon-circle-btn" style={{ width: 34, height: 34 }}>
          <SkipBack size={15} />
        </button>
        <button
          title={media.status === 'Playing' ? 'Пауза' : 'Воспроизвести'}
          onClick={() => onControl('toggle')}
          style={{
            width: 42,
            height: 42,
            borderRadius: '50%',
            border: 'none',
            background: '#ffffff',
            color: '#090b12',
            display: 'grid',
            placeItems: 'center',
            cursor: 'pointer',
            boxShadow: `0 0 20px rgba(${accentRgb}, 0.45)`,
          }}
        >
          {media.status === 'Playing' ? <Pause size={18} fill="#090b12" /> : <Play size={18} fill="#090b12" style={{ marginLeft: 2 }} />}
        </button>
        <button title="Следующий" onClick={() => onControl('next')} className="icon-circle-btn" style={{ width: 34, height: 34 }}>
          <SkipForward size={15} />
        </button>
        <button title="Повтор" onClick={() => onControl('repeat')} className="icon-circle-btn" style={{ width: 28, height: 28, color: media.repeatMode && media.repeatMode !== 'None' ? accentHex : undefined }}>
          <Repeat size={12} />
        </button>
      </div>

      {/* Bottom quick lyrics cycle + per-track instant sync nudge + volume */}
      <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <button onClick={onCycleLyrics} className="aura-btn" style={{ padding: '4px 10px', fontSize: 11 }}>
          <MessageSquareQuote size={12} color={accentHex} />
          <span>
            Текст: {lyricsStyle === 'editorial' ? 'Карточка' : lyricsStyle === 'kinetic' ? 'Крупно' : lyricsStyle === 'karaoke' ? 'Караоке' : lyricsStyle === 'chat' ? 'Мессенджер' : lyricsStyle === 'code' ? 'Код' : 'Скрыт'}
          </span>
        </button>

        {media.hasMedia && lyricsStyle !== 'off' && onNudgeTrackOffset && media.source !== 'builtin' && (
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 2,
              padding: '2px 4px',
              borderRadius: 9,
              background: 'rgba(255,255,255,0.06)',
              border: `1px solid ${trackOffsetMs !== 0 ? `rgba(${accentRgb}, 0.45)` : 'rgba(255,255,255,0.08)'}`,
            }}
          >
            <button
              title="Текст позже (-0.2с для этого трека)"
              onClick={() => onNudgeTrackOffset(-200)}
              style={{
                width: 20,
                height: 20,
                borderRadius: 6,
                border: 'none',
                background: 'transparent',
                color: 'rgba(255,255,255,0.78)',
                cursor: 'pointer',
                fontSize: 13,
                fontWeight: 700,
                lineHeight: 1,
              }}
            >
              −
            </button>
            <button
              title={trackOffsetMs !== 0 ? 'Сбросить сдвиг этого трека (0с)' : 'Сдвиг текста только для этого трека (сохраняется навсегда)'}
              onClick={() => trackOffsetMs !== 0 && onResetTrackOffset?.()}
              style={{
                border: 'none',
                background: 'transparent',
                color: trackOffsetMs !== 0 ? accentHex : 'rgba(255,255,255,0.52)',
                cursor: trackOffsetMs !== 0 ? 'pointer' : 'default',
                fontSize: 10,
                fontWeight: 700,
                fontVariantNumeric: 'tabular-nums',
                padding: '0 3px',
              }}
            >
              {trackOffsetMs === 0 ? 'синхр' : `${trackOffsetMs > 0 ? '+' : ''}${(trackOffsetMs / 1000).toFixed(1)}с`}
            </button>
            <button
              title="Текст раньше (+0.2с для этого трека)"
              onClick={() => onNudgeTrackOffset(200)}
              style={{
                width: 20,
                height: 20,
                borderRadius: 6,
                border: 'none',
                background: 'transparent',
                color: 'rgba(255,255,255,0.78)',
                cursor: 'pointer',
                fontSize: 13,
                fontWeight: 700,
                lineHeight: 1,
              }}
            >
              +
            </button>
          </div>
        )}

        {media.source === 'builtin' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flex: 1 }}>
            <Volume2 size={12} color="rgba(255,255,255,0.65)" />
            <input type="range" min={0} max={1} step={0.02} value={builtinVolume} onChange={(e) => onChangeBuiltinVolume(parseFloat(e.target.value))} className="aura-slider" />
          </div>
        )}
      </div>
    </div>
  );
};
