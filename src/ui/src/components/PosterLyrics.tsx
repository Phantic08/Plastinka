import React, { useMemo } from 'react';
import type { LyricsPayload, LyricsWordMode, UiLanguage } from '../types/aura';
import { getLocale } from '../utils/i18n';
import { findActiveLyricIndex } from '../utils/lyricsSync';
import { LyricWords } from './LyricWords';

interface PosterLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentHex: string;
  accentRgb: string;
  trackTitle: string;
  artist: string;
  lang?: UiLanguage;
  canSeek: boolean;
  onSeek: (ms: number) => void;
}

/**
 * Swiss Editorial Vinyl-Sleeve Poster lyrics mode:
 * Bold asymmetrical vertical accent bar, monospace line counter (`04 / 38`),
 * high-contrast display current line, and whispered prev/next echoes.
 */
export const PosterLyrics: React.FC<PosterLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
  sizeScale,
  accentHex,
  accentRgb,
  trackTitle,
  artist,
  lang,
  canSeek,
  onSeek,
}) => {
  const t = getLocale(lang);
  const lines = lyrics?.synced ? lyrics.lines : [];
  const activeIndex = useMemo(() => findActiveLyricIndex(lines, positionMs), [lines, positionMs]);

  if (!lyrics?.found || !lyrics.synced || lines.length === 0) {
    if (!trackTitle) return null;
    return (
      <div
        style={{
          width: 470,
          maxWidth: '40vw',
          paddingLeft: 18,
          borderLeft: `3px solid ${accentHex}`,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            fontSize: 10.5,
            fontWeight: 700,
            letterSpacing: '0.16em',
            textTransform: 'uppercase',
            color: accentHex,
            marginBottom: 6,
          }}
        >
          {t.nowSpinning}
        </div>
        <div
          style={{
            fontFamily: 'var(--font-display)',
            fontSize: Math.round(28 * sizeScale),
            fontWeight: 800,
            letterSpacing: '-0.03em',
            color: '#fff',
            lineHeight: 1.1,
          }}
        >
          {trackTitle}
        </div>
        {artist && (
          <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.52)', marginTop: 4 }}>{artist}</div>
        )}
      </div>
    );
  }

  const currentLine = activeIndex >= 0 ? lines[activeIndex] : null;
  const prevLine = activeIndex > 0 ? lines[activeIndex - 1] : null;
  const nextLine = activeIndex + 1 < lines.length ? lines[activeIndex + 1] : null;
  const counterCur = String(Math.max(0, activeIndex + 1)).padStart(2, '0');
  const counterTot = String(lines.length).padStart(2, '0');

  return (
    <div
      style={{
        width: 500,
        maxWidth: '42vw',
        display: 'flex',
        gap: 18,
        alignItems: 'stretch',
      }}
    >
      {/* Crisp vertical Swiss accent bar */}
      <div
        style={{
          width: 3,
          borderRadius: 999,
          flexShrink: 0,
          background: `linear-gradient(180deg, ${accentHex} 0%, rgba(${accentRgb}, 0.55) 65%, rgba(255,255,255,0.06) 100%)`,
          boxShadow: `0 0 18px rgba(${accentRgb}, 0.55)`,
        }}
      />

      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {/* Monospace Swiss header */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            fontSize: 10.5,
            fontWeight: 700,
            letterSpacing: '0.14em',
            textTransform: 'uppercase',
            color: 'rgba(255,255,255,0.48)',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          <span style={{ color: accentHex }}>
            {counterCur} / {counterTot}
          </span>
          <span style={{ opacity: 0.35 }}>—</span>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {artist || trackTitle}
          </span>
        </div>

        {/* Previous line echo */}
        {prevLine && (
          <div
            onClick={() => canSeek && onSeek(prevLine.timeMs)}
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: Math.round(16 * sizeScale),
              fontWeight: 600,
              color: 'rgba(255,255,255,0.28)',
              lineHeight: 1.28,
              cursor: canSeek ? 'pointer' : 'default',
            }}
          >
            {prevLine.text}
          </div>
        )}

        {/* Active Hero Line */}
        {currentLine ? (
          <div
            key={`poster-${activeIndex}`}
            className="editorial-line-enter"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: Math.round(33 * sizeScale),
              fontWeight: 800,
              letterSpacing: '-0.035em',
              lineHeight: 1.15,
              display: 'flex',
              flexWrap: 'wrap',
              columnGap: '0.26em',
              rowGap: '0.06em',
            }}
          >
            <LyricWords
              line={currentLine}
              positionMs={positionMs}
              wordMode={wordMode}
              accentRgb={accentRgb}
              dimAlpha={0.26}
              glowStrength={1.05}
              nextLineTimeMs={nextLine?.timeMs}
            />
          </div>
        ) : (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              height: 36,
              color: accentHex,
              fontSize: 13,
              letterSpacing: '0.12em',
              fontWeight: 700,
            }}
          >
            <span className="note-pulse">●</span>
            <span style={{ opacity: 0.65 }}>{trackTitle}</span>
          </div>
        )}

        {/* Next line whisper */}
        {nextLine && (
          <div
            onClick={() => canSeek && onSeek(nextLine.timeMs)}
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: Math.round(17 * sizeScale),
              fontWeight: 600,
              color: 'rgba(255,255,255,0.34)',
              lineHeight: 1.28,
              cursor: canSeek ? 'pointer' : 'default',
            }}
          >
            {nextLine.text}
          </div>
        )}
      </div>
    </div>
  );
};
