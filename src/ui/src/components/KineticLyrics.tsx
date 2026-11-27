import React from 'react';
import type { LyricsPayload, LyricsWordMode } from '../types/aura';
import { findActiveLyricIndex } from '../utils/lyricsSync';
import { LyricWords } from './LyricWords';

interface KineticLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentRgb: string;
  trackTitle: string;
  artist: string;
}

/**
 * Clean, rock-steady word-by-word lyrics display:
 * - Two-zone fixed-height layout (main zone + pinned next-line zone) so NOTHING ever jumps vertically!
 * - Keyed by line index (not timeMs) so live AI refinements NEVER flash or cause phantom lines!
 * - Zero provider text, zero loading badges, zero offset buttons — pure music typography.
 */
export const KineticLyrics: React.FC<KineticLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
  sizeScale,
  accentRgb,
  trackTitle,
  artist,
}) => {
  if (!trackTitle && !lyrics?.found) return null;

  const isSynced = Boolean(lyrics?.found && lyrics.synced && lyrics.lines.length > 0);
  const mainZoneHeight = Math.round(148 * sizeScale);
  const nextZoneHeight = Math.round(28 * sizeScale);
  const boxHeight = mainZoneHeight + nextZoneHeight + 10;

  if (!isSynced) {
    return (
      <div
        className="kinetic-line-fade"
        style={{
          width: 520,
          height: boxHeight,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          pointerEvents: 'none',
          overflow: 'visible',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
          <span
            className="note-pulse"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: Math.round(22 * sizeScale),
              fontWeight: 800,
              lineHeight: 1,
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
            fontSize: Math.round(36 * sizeScale),
            fontWeight: 800,
            lineHeight: 1.08,
            letterSpacing: '-0.025em',
            textTransform: 'uppercase',
            color: 'rgba(255,255,255,0.95)',
            textShadow: `0 0 24px rgba(${accentRgb}, 0.45), 0 4px 16px rgba(0,0,0,0.55)`,
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {trackTitle}
        </div>

        {artist && (
          <div
            style={{
              marginTop: 10,
              fontFamily: 'var(--font-display)',
              fontSize: Math.round(15 * sizeScale),
              fontWeight: 600,
              letterSpacing: '0.08em',
              textTransform: 'uppercase',
              color: 'rgba(255,255,255,0.44)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {artist}
          </div>
        )}
      </div>
    );
  }

  const lines = lyrics!.lines;
  const activeIdx = findActiveLyricIndex(lines, positionMs);
  const currentLine = activeIdx >= 0 ? lines[activeIdx] : null;
  const nextLine =
    activeIdx >= 0 && activeIdx + 1 < lines.length
      ? lines[activeIdx + 1]
      : activeIdx < 0 && lines.length > 0
        ? lines[0]
        : null;

  // Stay on the note right up until findActiveLyricIndex advances to nextLine — zero flash, zero jump!
  const isBeforeIntro = activeIdx < 0 && lines.length > 0;
  const isLongBreak =
    currentLine !== null &&
    nextLine !== null &&
    nextLine.timeMs - currentLine.endMs >= 3200 &&
    positionMs > currentLine.endMs + 450;
  const isOutroSilence =
    currentLine !== null &&
    nextLine === null &&
    positionMs > currentLine.endMs + 1400;
  const showInstrumentalNote = isBeforeIntro || isLongBreak || isOutroSilence;

  return (
    <div
      style={{
        width: 520,
        height: boxHeight,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-start',
        pointerEvents: 'none',
        overflow: 'visible',
      }}
    >
      {/* Fixed-height upper zone: active lyric line OR musical note — NEVER pushes nextLine up/down! */}
      <div
        style={{
          height: mainZoneHeight,
          display: 'flex',
          alignItems: 'flex-end',
          paddingBottom: 6,
          overflow: 'visible',
        }}
      >
        {showInstrumentalNote || !currentLine ? (
          <div
            key="note"
            className="kinetic-line-fade"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 14,
            }}
          >
            <span
              className="note-pulse"
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: Math.round(42 * sizeScale),
                fontWeight: 800,
                lineHeight: 1.05,
                color: '#ffffff',
                textShadow: `0 0 22px rgba(${accentRgb}, 0.78), 0 3px 14px rgba(0,0,0,0.55)`,
              }}
            >
              ♪
            </span>
            <span
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: Math.round(14 * sizeScale),
                fontWeight: 700,
                letterSpacing: '0.16em',
                textTransform: 'uppercase',
                color: 'rgba(255, 255, 255, 0.36)',
              }}
            >
              • • •
            </span>
          </div>
        ) : (
          <div
            key={`line-${activeIdx}`}
            className="kinetic-line-fade"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: Math.round(38 * sizeScale),
              fontWeight: 800,
              lineHeight: 1.12,
              letterSpacing: '-0.025em',
              textTransform: 'uppercase',
              display: 'flex',
              flexWrap: 'wrap',
              columnGap: '0.24em',
              rowGap: '0.06em',
            }}
          >
            <LyricWords
              line={currentLine}
              positionMs={positionMs}
              wordMode={wordMode}
              accentRgb={accentRgb}
              dimAlpha={0.22}
              glowStrength={1}
            />
          </div>
        )}
      </div>

      {/* Fixed bottom slot: next line preview stays rock-steady at the exact same Y pixel! */}
      <div
        style={{
          height: nextZoneHeight,
          marginTop: 4,
          fontFamily: 'var(--font-display)',
          fontSize: Math.round(16 * sizeScale),
          fontWeight: 600,
          letterSpacing: '0.02em',
          color: 'rgba(255, 255, 255, 0.30)',
          textTransform: 'uppercase',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {nextLine ? nextLine.text : ''}
      </div>
    </div>
  );
};
