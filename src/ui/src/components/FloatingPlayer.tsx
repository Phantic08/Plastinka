import React, { useEffect, useRef, useState } from 'react';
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
import type { LyricsStyle, MediaState, PlayerStyle, UiLanguage } from '../types/aura';
import { computeLivePositionMs, formatDuration } from '../utils/lyricsSync';
import { formatAppName, getLocale } from '../utils/i18n';

interface FloatingPlayerProps {
  media: MediaState;
  paused: boolean;
  playerStyle: PlayerStyle;
  accentHex: string;
  accentRgb: string;
  lyricsStyle: LyricsStyle;
  lang?: UiLanguage;
  isPinnedCurrent: boolean;
  builtinVolume: number;
  onControl: (action: string, posMs?: number) => void;
  onSelectSession: (sessionId: string) => void;
  onCycleLyrics: () => void;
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
  lang = 'ru',
  isPinnedCurrent,
  builtinVolume,
  onControl,
  onSelectSession,
  onCycleLyrics,
  onPinCurrent,
  onOpenSearch,
  onOpenCustomizer,
  onChangeBuiltinVolume,
}) => {
  const [showSessions, setShowSessions] = useState(false);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const [seekHover, setSeekHover] = useState(false);
  const [optimisticSeek, setOptimisticSeek] = useState<{ posMs: number; setAt: number; until: number } | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const knobRef = useRef<HTMLDivElement | null>(null);
  const elapsedRef = useRef<HTMLSpanElement | null>(null);
  const lastSecRef = useRef<number>(-1);
  const t = getLocale(lang);

  useEffect(() => {
    setScrubMs(null);
    setOptimisticSeek(null);
    lastSecRef.current = -1;
  }, [media.trackKey]);

  // Auto-clear optimisticSeek once host confirms OR after 750ms timeout (works even when paused!)
  useEffect(() => {
    if (!optimisticSeek) return;
    if (Math.abs(media.positionMs - optimisticSeek.posMs) < 1800 && media.lastUpdatedUnixMs >= optimisticSeek.setAt - 100) {
      setOptimisticSeek(null);
      return;
    }
    const rem = Math.max(40, optimisticSeek.until - Date.now());
    const tid = window.setTimeout(() => setOptimisticSeek(null), rem);
    return () => window.clearTimeout(tid);
  }, [optimisticSeek, media.positionMs, media.lastUpdatedUnixMs]);

  const canSeekNow = Boolean(media.hasMedia && media.durationMs > 0 && (media.canSeek || media.source === 'builtin' || media.source === 'browser'));

  const computeShownPosMs = (nowUnix: number): number => {
    if (scrubMs !== null) return scrubMs;
    if (optimisticSeek && nowUnix < optimisticSeek.until) {
      const rawRate = media.playbackRate ?? 1;
      const rate = media.status === 'Playing' ? (rawRate > 0.2 ? rawRate : 1) : 0;
      const moved = optimisticSeek.posMs + Math.max(0, nowUnix - optimisticSeek.setAt) * rate;
      return media.durationMs > 0 ? Math.min(media.durationMs, moved) : moved;
    }
    return computeLivePositionMs(media, nowUnix);
  };

  // Drive progress bar fill (GPU scaleX), thumb knob, & MM:SS directly via DOM refs — ZERO 40Hz React re-renders!
  useEffect(() => {
    const paint = () => {
      const pos = computeShownPosMs(Date.now());
      const ratio = media.durationMs > 0 ? Math.min(1, Math.max(0, pos / media.durationMs)) : 0;
      if (fillRef.current) {
        fillRef.current.style.transform = `scaleX(${ratio.toFixed(5)})`;
      }
      if (knobRef.current) {
        knobRef.current.style.left = `${(ratio * 100).toFixed(3)}%`;
      }
      const sec = Math.floor(Math.max(0, pos) / 1000);
      if (elapsedRef.current && sec !== lastSecRef.current) {
        lastSecRef.current = sec;
        elapsedRef.current.textContent = formatDuration(sec * 1000);
      }
    };

    paint();
    if (paused || !media.hasMedia || media.status !== 'Playing' || scrubMs !== null) return;
    const id = window.setInterval(paint, 110); // ~9 Hz silky progress bar with 0 React diffs!
    return () => window.clearInterval(id);
  }, [
    media.hasMedia,
    media.status,
    media.trackKey,
    media.positionMs,
    media.durationMs,
    media.playbackRate,
    media.lastUpdatedUnixMs,
    paused,
    scrubMs,
    optimisticSeek,
    playerStyle,
    seekHover,
  ]);

  const initialPosMs = computeShownPosMs(Date.now());
  const initialRatio = media.durationMs > 0 ? Math.min(1, Math.max(0, initialPosMs / media.durationMs)) : 0;
  const progress = initialRatio * 100;

  const computeMsFromClientX = (barEl: HTMLDivElement, clientX: number): number => {
    const rect = barEl.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
    return ratio * media.durationMs;
  };

  const handleSeekMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !canSeekNow) return;
    e.preventDefault();
    e.stopPropagation();

    const barEl = e.currentTarget;
    let latestMs = computeMsFromClientX(barEl, e.clientX);
    setScrubMs(latestMs);

    const onMove = (ev: MouseEvent) => {
      latestMs = computeMsFromClientX(barEl, ev.clientX);
      setScrubMs(latestMs);
    };

    const onUp = (ev: MouseEvent) => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      latestMs = computeMsFromClientX(barEl, ev.clientX);
      setScrubMs(null);
      const now = Date.now();
      setOptimisticSeek({ posMs: latestMs, setAt: now, until: now + 800 });
      onControl('seek', Math.round(latestMs));
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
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
            <img src={media.thumbnailDataUrl} alt="" referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <Disc3 size={22} color="rgba(255,255,255,0.7)" />
          )}
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {media.hasMedia ? media.title : t.waitingForTrack}
          </div>
          <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.58)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginBottom: 2 }}>
            {media.hasMedia ? `${media.artist || formatAppName(media.appName, lang)}` : t.startAnyPlayer}
          </div>
          <div
            onMouseDown={handleSeekMouseDown}
            onMouseEnter={() => setSeekHover(true)}
            onMouseLeave={() => setSeekHover(false)}
            style={{
              padding: '6px 0',
              cursor: canSeekNow ? 'pointer' : 'default',
              touchAction: 'none',
            }}
          >
            <div style={{ position: 'relative', height: seekHover || scrubMs !== null ? 5 : 4, borderRadius: 999, background: 'rgba(255,255,255,0.16)', transition: 'height 120ms ease', overflow: seekHover || scrubMs !== null ? 'visible' : 'hidden' }}>
              <div
                ref={fillRef}
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: 999,
                  background: accentHex,
                  transformOrigin: '0 50%',
                  transform: `scaleX(${initialRatio.toFixed(5)})`,
                }}
              />
              {canSeekNow && (seekHover || scrubMs !== null) && (
                <div
                  ref={knobRef}
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: `${progress}%`,
                    width: 10,
                    height: 10,
                    borderRadius: '50%',
                    background: '#ffffff',
                    transform: 'translate(-50%, -50%)',
                    boxShadow: '0 1px 6px rgba(0,0,0,0.55)',
                    pointerEvents: 'none',
                  }}
                />
              )}
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <button title={t.prevTrack} onClick={() => onControl('prev')} className="icon-circle-btn" style={{ width: 30, height: 30 }}>
            <SkipBack size={13} />
          </button>
          <button
            title={media.status === 'Playing' ? t.pause : t.play}
            onClick={() => onControl('toggle')}
            style={{ width: 36, height: 36, borderRadius: '50%', border: 'none', background: '#fff', color: '#090b12', display: 'grid', placeItems: 'center', cursor: 'pointer' }}
          >
            {media.status === 'Playing' ? <Pause size={15} fill="#090b12" /> : <Play size={15} fill="#090b12" style={{ marginLeft: 1 }} />}
          </button>
          <button title={t.nextTrack} onClick={() => onControl('next')} className="icon-circle-btn" style={{ width: 30, height: 30 }}>
            <SkipForward size={13} />
          </button>
        </div>
      </div>
    );
  }

  // Compact modern studio card (clean, clutter-free — no sync pill on the desktop card)
  const isFull = playerStyle === 'full';
  const lyricsShortName = t.lyricsStyles[lyricsStyle]?.short ?? t.lyricsStyles.off.short;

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
            <span>{media.source === 'builtin' ? t.builtinPlayer : formatAppName(media.appName, lang) || t.playerDefault}</span>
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
                {t.autoActivePlayer}
              </button>
              {media.sessions.map((s, si) => (
                <button
                  key={`${s.id}-${si}`}
                  className={`aura-btn ${s.isActive ? 'aura-btn-accent' : ''}`}
                  style={{ justifyContent: 'space-between', border: 'none' }}
                  onClick={() => { onSelectSession(s.id); setShowSessions(false); }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 130 }}>{formatAppName(s.appName, lang)}</span>
                  <span style={{ fontSize: 10, opacity: 0.7 }}>{s.status === 'Playing' ? '▶' : '❚❚'}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 5 }}>
          {media.hasMedia && (
            <button
              title={isPinnedCurrent ? t.inFavorites : t.pinFavorite}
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
          <button title={t.searchTrack} onClick={onOpenSearch} className="icon-circle-btn" style={{ width: 26, height: 26 }}>
            <Search size={12} />
          </button>
          <button title={t.settings} onClick={onOpenCustomizer} className="icon-circle-btn" style={{ width: 26, height: 26 }}>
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
              <img src={media.thumbnailDataUrl} alt="" referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={52} color="rgba(255,255,255,0.6)" />
            )}
          </div>
          <div style={{ textAlign: 'center', width: '100%' }}>
            <div style={{ fontSize: 15, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.title : t.nothingPlaying}
            </div>
            <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.artist || formatAppName(media.appName, lang) : t.startAnyPlayer}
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
              <img src={media.thumbnailDataUrl} alt="" referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            ) : (
              <Disc3 size={28} color="rgba(255,255,255,0.65)" />
            )}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.title : t.nothingPlaying}
            </div>
            <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.6)', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {media.hasMedia ? media.artist || formatAppName(media.appName, lang) : t.startAnyPlayer}
            </div>
          </div>
        </div>
      )}

      {/* Draggable & Clickable Progress Bar (18px hit area) */}
      <div style={{ width: '100%' }}>
        <div
          onMouseDown={handleSeekMouseDown}
          onMouseEnter={() => setSeekHover(true)}
          onMouseLeave={() => setSeekHover(false)}
          style={{
            padding: '6px 0',
            cursor: canSeekNow ? 'pointer' : 'default',
            touchAction: 'none',
            userSelect: 'none',
          }}
        >
          <div
            style={{
              position: 'relative',
              height: seekHover || scrubMs !== null ? 6 : 5,
              borderRadius: 999,
              background: 'rgba(255,255,255,0.16)',
              transition: 'height 120ms ease',
            }}
          >
            <div
              ref={fillRef}
              style={{
                width: '100%',
                height: '100%',
                borderRadius: 999,
                background: `linear-gradient(90deg, ${accentHex}, #ffffff)`,
                transformOrigin: '0 50%',
                transform: `scaleX(${initialRatio.toFixed(5)})`,
              }}
            />
            {canSeekNow && (
              <div
                ref={knobRef}
                style={{
                  position: 'absolute',
                  top: '50%',
                  left: `${progress}%`,
                  width: seekHover || scrubMs !== null ? 12 : 8,
                  height: seekHover || scrubMs !== null ? 12 : 8,
                  borderRadius: '50%',
                  background: '#ffffff',
                  transform: 'translate(-50%, -50%)',
                  boxShadow: '0 1px 8px rgba(0,0,0,0.6)',
                  opacity: seekHover || scrubMs !== null ? 1 : 0.72,
                  transition: scrubMs !== null ? 'none' : 'width 120ms ease, height 120ms ease, opacity 120ms ease',
                  pointerEvents: 'none',
                }}
              />
            )}
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 1, fontSize: 10, color: 'rgba(255,255,255,0.48)', fontVariantNumeric: 'tabular-nums' }}>
          <span ref={elapsedRef}>{formatDuration(initialPosMs)}</span>
          <span>{formatDuration(media.durationMs)}</span>
        </div>
      </div>

      {/* Controls */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
        <button title={t.shuffle} onClick={() => onControl('shuffle')} className="icon-circle-btn" style={{ width: 28, height: 28, color: media.isShuffle ? accentHex : undefined }}>
          <Shuffle size={12} />
        </button>
        <button title={t.prevTrack} onClick={() => onControl('prev')} className="icon-circle-btn" style={{ width: 34, height: 34 }}>
          <SkipBack size={15} />
        </button>
        <button
          title={media.status === 'Playing' ? t.pause : t.play}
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
        <button title={t.nextTrack} onClick={() => onControl('next')} className="icon-circle-btn" style={{ width: 34, height: 34 }}>
          <SkipForward size={15} />
        </button>
        <button title={t.repeat} onClick={() => onControl('repeat')} className="icon-circle-btn" style={{ width: 28, height: 28, color: media.repeatMode && media.repeatMode !== 'None' ? accentHex : undefined }}>
          <Repeat size={12} />
        </button>
      </div>

      {/* Clean bottom row: lyrics style switcher (+ volume only for built-in player) */}
      <div style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
        <button
          onClick={onCycleLyrics}
          className="aura-btn"
          style={{
            padding: '5px 12px',
            fontSize: 11,
            width: media.source === 'builtin' ? undefined : '100%',
            borderRadius: 11,
          }}
        >
          <MessageSquareQuote size={12} color={accentHex} />
          <span>
            {t.lyricsLabel}: {lyricsShortName}
          </span>
        </button>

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
