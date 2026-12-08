import React, { useMemo } from 'react';
import type { LyricsPayload, LyricsWordMode } from '../types/aura';
import { findActiveLyricIndex } from '../utils/lyricsSync';

interface TypewriterLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentHex: string;
  accentRgb: string;
  trackTitle: string;
  artist: string;
}

/**
 * Frameless Minimal Typewriter lyrics mode:
 * - Honors exact word timings cleanly in `smooth` (char-by-char), `word` (whole words), and `line` modes.
 * - Zero IDE chrome, crisp monospace rhythm, clean hairline progress bar.
 */
export const TypewriterLyrics: React.FC<TypewriterLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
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
  const nextLine = activeIndex >= 0 && activeIndex + 1 < lines.length ? lines[activeIndex + 1] : null;

  let typedText = '';
  let lineProgress = 0;

  if (currentLine) {
    const cappedLineEnd = nextLine ? Math.min(currentLine.endMs, nextLine.timeMs - 22) : currentLine.endMs;
    const lineDur = Math.max(180, cappedLineEnd - currentLine.timeMs);
    lineProgress = Math.max(0, Math.min(1, (positionMs - currentLine.timeMs) / lineDur));

    if (wordMode === 'line' || !currentLine.words || currentLine.words.length === 0) {
      const chars = Math.max(1, Math.ceil(currentLine.text.length * lineProgress));
      typedText = wordMode === 'line' ? currentLine.text : currentLine.text.slice(0, chars);
    } else {
      const parts: string[] = [];
      const words = currentLine.words;
      for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (positionMs < w.timeMs) break;
        const isLast = i === words.length - 1;
        const nextBoundary = !isLast
          ? words[i + 1].timeMs
          : nextLine
            ? nextLine.timeMs - 32
            : w.endMs;
        const wEnd = isLast && nextLine ? Math.min(w.endMs, nextBoundary) : Math.min(w.endMs, Math.max(w.timeMs + 28, nextBoundary));
        if (wordMode === 'word' || positionMs >= wEnd) {
          parts.push(w.text);
          continue;
        }
        const wDur = Math.max(28, wEnd - w.timeMs);
        const p = Math.max(0, Math.min(1, (positionMs - w.timeMs) / wDur));
        const chars = Math.max(1, Math.ceil(w.text.length * p));
        parts.push(w.text.slice(0, chars));
        break;
      }
      typedText = parts.join(' ');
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
          }}
        />
      </div>
    </div>
  );
};
