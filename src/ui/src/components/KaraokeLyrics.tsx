import React, { useEffect, useRef } from 'react';
import type { LyricsLine, LyricsPayload, LyricsWordMode } from '../types/aura';
import { findActiveLyricIndex } from '../utils/lyricsSync';
import { LyricWords } from './LyricWords';

interface KaraokeRowProps {
  line: LyricsLine;
  nextLineTimeMs?: number;
  isActive: boolean;
  isPast: boolean;
  opacity: number;
  livePosMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentRgb: string;
  canSeek: boolean;
  onSeek: (ms: number) => void;
  activeRef?: React.RefObject<HTMLDivElement | null>;
}

const KaraokeRow: React.FC<KaraokeRowProps> = React.memo(
  ({ line, nextLineTimeMs, isActive, isPast, opacity, livePosMs, wordMode, sizeScale, accentRgb, canSeek, onSeek, activeRef }) => (
    <div
      ref={isActive ? activeRef : undefined}
      onClick={() => canSeek && onSeek(line.timeMs)}
      style={{
        fontFamily: 'var(--font-display)',
        fontSize: Math.round((isActive ? 25 : 18) * sizeScale),
        fontWeight: isActive ? 800 : 600,
        lineHeight: 1.26,
        letterSpacing: '-0.015em',
        color: isActive ? '#ffffff' : isPast ? 'rgba(255,255,255,0.82)' : 'rgba(255,255,255,0.72)',
        opacity,
        textShadow: isActive && wordMode === 'line' ? `0 0 22px rgba(${accentRgb}, 0.80)` : 'none',
        transform: isActive ? 'translateX(4px)' : 'none',
        cursor: canSeek ? 'pointer' : 'default',
        transition: 'opacity 0.2s ease, transform 0.2s ease',
        display: isActive && wordMode !== 'line' ? 'flex' : 'block',
        flexWrap: 'wrap',
        columnGap: '0.26em',
        rowGap: '0.06em',
      }}
    >
      {isActive && wordMode !== 'line' ? (
        <LyricWords
          line={line}
          positionMs={livePosMs}
          wordMode={wordMode}
          accentRgb={accentRgb}
          dimAlpha={0.34}
          glowStrength={0.85}
          nextLineTimeMs={nextLineTimeMs}
        />
      ) : (
        line.text
      )}
    </div>
  )
);

interface KaraokeLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentRgb: string;
  maxHeightPx: number;
  trackTitle: string;
  artist: string;
  canSeek: boolean;
  onSeek: (ms: number) => void;
}

/**
 * Pure Apple Music-style borderless floating lyrics stream:
 * - Inactive rows are React.memo'd with constant livePosMs=0 so ONLY the single active line diffs per frame!
 * - Smooth top & bottom alpha mask fade; click any line to seek.
 */
export const KaraokeLyrics: React.FC<KaraokeLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
  sizeScale,
  accentRgb,
  maxHeightPx,
  trackTitle,
  artist,
  canSeek,
  onSeek,
}) => {
  const activeRef = useRef<HTMLDivElement | null>(null);
  const isSynced = Boolean(lyrics?.found && lyrics.synced && lyrics.lines.length > 0);
  const activeIdx = isSynced ? findActiveLyricIndex(lyrics!.lines, positionMs) : -1;

  useEffect(() => {
    activeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeIdx]);

  if (!trackTitle && !lyrics?.found) return null;

  if (!isSynced) {
    return (
      <div
        style={{
          width: 460,
          minHeight: 160,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          alignItems: 'flex-start',
          padding: '16px 12px',
          pointerEvents: 'none',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <span
            className="note-pulse"
            style={{
              fontSize: Math.round(24 * sizeScale),
              fontWeight: 800,
              color: '#ffffff',
              textShadow: `0 0 18px rgba(${accentRgb}, 0.85)`,
            }}
          >
            ♪
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'flex-end', gap: 3, height: Math.round(14 * sizeScale) }}>
            <span className="eq-mini-bar" style={{ height: '100%', background: `rgba(${accentRgb}, 0.92)`, animationDelay: '0s' }} />
            <span className="eq-mini-bar" style={{ height: '75%', background: '#ffffff', animationDelay: '0.22s' }} />
            <span className="eq-mini-bar" style={{ height: '90%', background: `rgba(${accentRgb}, 0.85)`, animationDelay: '0.45s' }} />
          </span>
        </div>
        <div
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: Math.round(28 * sizeScale),
            fontWeight: 800,
            color: '#ffffff',
            lineHeight: 1.15,
            textShadow: `0 0 22px rgba(${accentRgb}, 0.42)`,
          }}
        >
          {trackTitle}
        </div>
        {artist && (
          <div style={{ marginTop: 6, fontSize: Math.round(14 * sizeScale), fontWeight: 600, color: 'rgba(255,255,255,0.46)' }}>
            {artist}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className="aura-scroll"
      style={{
        width: 470,
        maxHeight: Math.max(300, maxHeightPx),
        overflowY: 'auto',
        padding: '48px 14px 64px',
        WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, #000 14%, #000 84%, transparent 100%)',
        maskImage: 'linear-gradient(180deg, transparent 0%, #000 14%, #000 84%, transparent 100%)',
      }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {lyrics!.lines.map((line, i) => {
          const isActive = i === activeIdx;
          const dist = activeIdx >= 0 ? Math.abs(i - activeIdx) : i;
          const opacity = isActive ? 1 : dist === 1 ? 0.46 : dist === 2 ? 0.30 : 0.18;
          return (
            <KaraokeRow
              key={i}
              line={line}
              nextLineTimeMs={lyrics!.lines[i + 1]?.timeMs}
              isActive={isActive}
              isPast={i < activeIdx}
              opacity={opacity}
              livePosMs={isActive && wordMode !== 'line' ? positionMs : 0}
              wordMode={wordMode}
              sizeScale={sizeScale}
              accentRgb={accentRgb}
              canSeek={canSeek}
              onSeek={onSeek}
              activeRef={isActive ? activeRef : undefined}
            />
          );
        })}
      </div>
    </div>
  );
};
