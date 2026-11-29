import React, { useMemo } from 'react';
import type { LyricsPayload } from '../types/aura';
import { findActiveLyricIndex } from '../utils/lyricsSync';

interface TypewriterLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  sizeScale: number;
  accentHex: string;
  accentRgb: string;
  trackTitle: string;
  artist: string;
}

/**
 * Frameless Nocturnal Minimal Typewriter lyrics mode:
 * Types out characters in exact sync with each word's vocal duration,
 * paired with a soft pulsing accent caret and gentle previous-line echo.
 */
export const TypewriterLyrics: React.FC<TypewriterLyricsProps> = ({
  lyrics,
  positionMs,
  sizeScale,
  accentHex,
  accentRgb,
  trackTitle,
  artist,
}) => {
  const lines = lyrics?.synced ? lyrics.lines : [];
  const activeIndex = useMemo(() => findActiveLyricIndex(lines, positionMs), [lines, positionMs]);

  if (!lyrics?.found || !lyrics.synced || lines.length === 0) {
    if (!trackTitle) return null;
    return (
      <div style={{ width: 470, maxWidth: '40vw', pointerEvents: 'none' }}>
        <div
          style={{
            fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
            fontSize: Math.round(20 * sizeScale),
            fontWeight: 600,
            color: 'rgba(255,255,255,0.88)',
          }}
        >
          {trackTitle}
          <span className="code-cursor" style={{ background: accentHex, boxShadow: `0 0 12px rgba(${accentRgb}, 0.8)` }} />
        </div>
        {artist && (
          <div style={{ fontSize: 12.5, color: 'rgba(255,255,255,0.45)', marginTop: 4 }}>{artist}</div>
        )}
      </div>
    );
  }

  const currentLine = activeIndex >= 0 ? lines[activeIndex] : null;
  const prevLine = activeIndex > 0 ? lines[activeIndex - 1] : null;

  // Build exact character-typed slice synced to each word's [timeMs..endMs]
  let typedText = '';
  let lineProgress = 0;

  if (currentLine) {
    const lineDur = Math.max(250, currentLine.endMs - currentLine.timeMs);
    lineProgress = Math.max(0, Math.min(1, (positionMs - currentLine.timeMs) / lineDur));

    if (currentLine.words && currentLine.words.length > 0) {
      const parts: string[] = [];
      for (const w of currentLine.words) {
        if (positionMs < w.timeMs) break;
        const wDur = Math.max(50, w.endMs - w.timeMs);
        const p = Math.max(0, Math.min(1, (positionMs - w.timeMs) / wDur));
        if (p >= 0.96) {
          parts.push(w.text);
        } else {
          const chars = Math.max(1, Math.ceil(w.text.length * p));
          parts.push(w.text.slice(0, chars));
          break;
        }
      }
      typedText = parts.join(' ');
    } else {
      const chars = Math.max(1, Math.ceil(currentLine.text.length * lineProgress));
      typedText = currentLine.text.slice(0, chars);
    }
  }

  return (
    <div
      style={{
        width: 500,
        maxWidth: '42vw',
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
        pointerEvents: 'none',
      }}
    >
      {/* Previous typed line faded gently above */}
      {prevLine && (
        <div
          style={{
            fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
            fontSize: Math.round(14.5 * sizeScale),
            fontWeight: 500,
            color: 'rgba(255,255,255,0.28)',
            lineHeight: 1.4,
            letterSpacing: '-0.01em',
          }}
        >
          {prevLine.text}
        </div>
      )}

      {/* Active live-typed line */}
      <div
        style={{
          fontFamily: "'JetBrains Mono', 'Cascadia Code', Consolas, monospace",
          fontSize: Math.round(25 * sizeScale),
          fontWeight: 600,
          color: '#ffffff',
          lineHeight: 1.32,
          letterSpacing: '-0.02em',
          minHeight: Math.round(36 * sizeScale),
          textShadow: `0 0 22px rgba(${accentRgb}, 0.42), 0 4px 16px rgba(0, 0, 0, 0.58)`,
        }}
      >
        <span>{typedText}</span>
        <span
          className="code-cursor"
          style={{
            width: 3,
            marginLeft: 3,
            background: accentHex,
            boxShadow: `0 0 14px rgba(${accentRgb}, 0.9)`,
          }}
        />
      </div>

      {/* Minimal hairline rhythm bar */}
      <div
        style={{
          width: 140,
          height: 2,
          borderRadius: 999,
          background: 'rgba(255,255,255,0.12)',
          overflow: 'hidden',
          marginTop: 2,
        }}
      >
        <div
          style={{
            width: `${Math.round(lineProgress * 100)}%`,
            height: '100%',
            background: accentHex,
            boxShadow: `0 0 10px ${accentHex}`,
          }}
        />
      </div>
    </div>
  );
};
