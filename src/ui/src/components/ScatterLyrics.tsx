import React, { useMemo } from 'react';
import type { LyricsPayload, LyricsWordMode } from '../types/aura';
import { findActiveLyricIndex } from '../utils/lyricsSync';

interface ScatterLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentHex: string;
  accentRgb: string;
}

interface AnchorPoint {
  x: number;
  y: number;
}

/**
 * Curated reading-flow constellations around the center vinyl disc (34..66% X, 28..72% Y kept clear!).
 * Each constellation flows naturally so the eye follows words effortlessly across the whole screen
 * instead of jumping chaotically between opposite corners!
 */
const CONSTELLATIONS: AnchorPoint[][] = [
  // Flow A: Upper-left sweep -> Upper-right -> Mid-right -> Lower-right -> Lower-left -> Mid-left
  [
    { x: 15, y: 20 }, { x: 28, y: 17 }, { x: 72, y: 18 }, { x: 85, y: 22 },
    { x: 84, y: 40 }, { x: 82, y: 58 }, { x: 78, y: 76 }, { x: 64, y: 82 },
    { x: 34, y: 82 }, { x: 18, y: 76 }, { x: 14, y: 58 }, { x: 16, y: 40 },
  ],
  // Flow B: Left cascade down -> Bottom arc -> Right cascade up
  [
    { x: 16, y: 24 }, { x: 25, y: 36 }, { x: 15, y: 50 }, { x: 24, y: 65 },
    { x: 18, y: 80 }, { x: 38, y: 83 }, { x: 62, y: 83 }, { x: 80, y: 78 },
    { x: 75, y: 63 }, { x: 85, y: 49 }, { x: 75, y: 35 }, { x: 83, y: 21 },
  ],
  // Flow C: Diagonal cross-wings (Top-Left -> Top-Right -> Mid-Left -> Mid-Right -> Bottom-Left -> Bottom-Right)
  [
    { x: 17, y: 21 }, { x: 74, y: 19 }, { x: 26, y: 33 }, { x: 84, y: 36 },
    { x: 14, y: 50 }, { x: 83, y: 53 }, { x: 24, y: 67 }, { x: 74, y: 68 },
    { x: 19, y: 81 }, { x: 78, y: 81 }, { x: 36, y: 16 }, { x: 64, y: 83 },
  ],
];

function seededRand(seed: number): () => number {
  let s = (seed >>> 0) || 1337;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

interface WordSlot {
  x: number;
  y: number;
  rotate: number;
  scale: number;
  emphasis: boolean;
}

export const ScatterLyrics: React.FC<ScatterLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
  sizeScale,
  accentHex,
  accentRgb,
}) => {
  const lines = lyrics?.synced ? lyrics.lines : [];
  const activeIndex = useMemo(() => findActiveLyricIndex(lines, positionMs), [lines, positionMs]);
  const currentLine = activeIndex >= 0 ? lines[activeIndex] : null;
  const nextLine = activeIndex >= 0 && activeIndex + 1 < lines.length ? lines[activeIndex + 1] : null;
  const words = currentLine?.words ?? [];

  const wordSlots = useMemo<WordSlot[]>(() => {
    if (!currentLine || words.length === 0) return [];
    const rand = seededRand((activeIndex + 1) * 7919 + currentLine.text.length * 131);
    const path = CONSTELLATIONS[activeIndex % CONSTELLATIONS.length];
    const startShift = activeIndex % 3;

    return words.map((w, i) => {
      const base = path[(i + startShift) % path.length];
      const jitterX = (rand() - 0.5) * 4.2;
      const jitterY = (rand() - 0.5) * 3.6;
      const x = Math.max(9, Math.min(91, base.x + jitterX));
      const y = Math.max(13, Math.min(85, base.y + jitterY));
      const rotate = Number(((rand() - 0.5) * 7.5).toFixed(2));
      const isKeyWord = w.text.length >= 6 || i === words.length - 1;
      const scale = Number((isKeyWord ? 1.04 + rand() * 0.16 : 0.90 + rand() * 0.14).toFixed(2));
      return { x, y, rotate, scale, emphasis: isKeyWord };
    });
  }, [activeIndex, currentLine, words]);

  if (!lyrics?.found || !lyrics.synced || !currentLine) {
    return null;
  }

  if (positionMs > currentLine.endMs + 5500) {
    return null;
  }

  const baseFontPx = Math.round(40 * Math.max(0.75, Math.min(1.4, sizeScale)));
  const showAllLineWords = wordMode === 'line';

  return (
    <div
      key={`scatter-line-${activeIndex}`}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        pointerEvents: 'none',
        overflow: 'hidden',
        zIndex: 12,
      }}
    >
      {words.map((w, i) => {
        if (!showAllLineWords && positionMs < w.timeMs) return null;

        const slot = wordSlots[i];
        if (!slot) return null;

        const isLast = i === words.length - 1;
        const isTightEnd = isLast && nextLine !== null && nextLine.timeMs - w.timeMs < 160;
        const isActiveNow = showAllLineWords
          ? true
          : positionMs >= w.timeMs && positionMs <= w.endMs + 110;
        const fontPx = Math.round(baseFontPx * slot.scale);

        return (
          <div
            key={`${activeIndex}-${i}`}
            style={{
              position: 'absolute',
              left: `${slot.x}%`,
              top: `${slot.y}%`,
              transform: `translate(-50%, -50%) rotate(${slot.rotate}deg)`,
              maxWidth: '30vw',
              textAlign: 'center',
            }}
          >
            <span
              className={isTightEnd ? 'scatter-word-pop-fast' : 'scatter-word-pop'}
              style={{
                display: 'inline-block',
                fontFamily: 'var(--font-display)',
                fontSize: `${fontPx}px`,
                fontWeight: slot.emphasis ? 800 : 700,
                letterSpacing: '-0.03em',
                lineHeight: 1.04,
                whiteSpace: 'nowrap',
                color: isActiveNow
                  ? '#ffffff'
                  : slot.emphasis
                    ? 'rgba(255, 255, 255, 0.56)'
                    : 'rgba(255, 255, 255, 0.36)',
                opacity: isActiveNow ? 1 : 0.74,
                transform: isActiveNow ? 'scale(1.06)' : 'scale(0.96)',
                textShadow: isActiveNow
                  ? `0 0 28px rgba(${accentRgb}, 0.85), 0 0 10px ${accentHex}, 0 6px 20px rgba(0, 0, 0, 0.65)`
                  : `0 0 12px rgba(${accentRgb}, 0.22), 0 4px 14px rgba(0, 0, 0, 0.52)`,
                transition: 'color 0.2s ease, opacity 0.24s ease, transform 0.2s cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              {w.text}
            </span>
          </div>
        );
      })}
    </div>
  );
};
