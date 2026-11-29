import React, { useMemo } from 'react';
import type { LyricsPayload } from '../types/aura';
import { findActiveLyricIndex } from '../utils/lyricsSync';

interface ScatterLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  sizeScale: number;
  accentHex: string;
  accentRgb: string;
}

interface AnchorZone {
  x: number;
  y: number;
}

/**
 * 18 collision-free constellation slots distributed across the full 100vw x 100vh desktop,
 * strictly leaving the center vinyl stage (34..66% X, 28..72% Y), top clock, and taskbar clear!
 */
const SCATTER_ZONES: AnchorZone[] = [
  { x: 14, y: 20 },
  { x: 84, y: 21 },
  { x: 17, y: 50 },
  { x: 82, y: 51 },
  { x: 24, y: 78 },
  { x: 75, y: 79 },
  { x: 28, y: 17 },
  { x: 71, y: 18 },
  { x: 13, y: 35 },
  { x: 86, y: 36 },
  { x: 14, y: 66 },
  { x: 85, y: 66 },
  { x: 26, y: 34 },
  { x: 73, y: 35 },
  { x: 25, y: 63 },
  { x: 74, y: 63 },
  { x: 39, y: 83 },
  { x: 61, y: 83 },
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

/**
 * Experimental Full-Screen Word Scatter mode:
 * Words bloom playfully across the ENTIRE screen right on their beat, avoiding the center vinyl disc,
 * leaving a softly glowing constellation of the current lyric line before dissolving into the next!
 */
export const ScatterLyrics: React.FC<ScatterLyricsProps> = ({
  lyrics,
  positionMs,
  sizeScale,
  accentHex,
  accentRgb,
}) => {
  const lines = lyrics?.synced ? lyrics.lines : [];
  const activeIndex = useMemo(() => findActiveLyricIndex(lines, positionMs), [lines, positionMs]);
  const currentLine = activeIndex >= 0 ? lines[activeIndex] : null;
  const words = currentLine?.words ?? [];

  // Deterministic per-line scatter placement so words NEVER jump mid-line!
  const wordSlots = useMemo<WordSlot[]>(() => {
    if (!currentLine || words.length === 0) return [];
    const rand = seededRand((activeIndex + 1) * 7919 + currentLine.text.length * 131);

    // Fisher-Yates shuffle indices of SCATTER_ZONES so every word gets a distinct quadrant/slot
    const pool = SCATTER_ZONES.map((_, idx) => idx);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }

    return words.map((w, i) => {
      const base = SCATTER_ZONES[pool[i % pool.length]];
      const jitterX = (rand() - 0.5) * 6.4;
      const jitterY = (rand() - 0.5) * 5.2;
      const x = Math.max(8, Math.min(92, base.x + jitterX));
      const y = Math.max(12, Math.min(86, base.y + jitterY));
      const rotate = Number(((rand() - 0.5) * 11).toFixed(2)); // -5.5° .. +5.5°
      const isKeyWord = w.text.length >= 6 || i === words.length - 1;
      const scale = Number((isKeyWord ? 1.06 + rand() * 0.22 : 0.88 + rand() * 0.18).toFixed(2));
      return { x, y, rotate, scale, emphasis: isKeyWord };
    });
  }, [activeIndex, currentLine, words]);

  if (!lyrics?.found || !lyrics.synced || !currentLine) {
    return null;
  }

  // Hide gracefully after a long silence gap (> 6.5s past line end)
  if (positionMs > currentLine.endMs + 6500) {
    return null;
  }

  const baseFontPx = Math.round(42 * Math.max(0.75, Math.min(1.4, sizeScale)));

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
        if (positionMs < w.timeMs) return null;

        const slot = wordSlots[i];
        if (!slot) return null;

        const isActiveNow = positionMs <= w.endMs + 140;
        const fontPx = Math.round(baseFontPx * slot.scale);

        return (
          <div
            key={`${activeIndex}-${i}-${w.timeMs}`}
            style={{
              position: 'absolute',
              left: `${slot.x}%`,
              top: `${slot.y}%`,
              transform: `translate(-50%, -50%) rotate(${slot.rotate}deg)`,
              maxWidth: '34vw',
              textAlign: 'center',
              willChange: 'transform, opacity',
            }}
          >
            <span
              className="scatter-word-pop"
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
                    ? `rgba(255, 255, 255, 0.56)`
                    : 'rgba(255, 255, 255, 0.36)',
                opacity: isActiveNow ? 1 : 0.72,
                transform: isActiveNow ? 'scale(1.08)' : 'scale(0.96)',
                textShadow: isActiveNow
                  ? `0 0 32px rgba(${accentRgb}, 0.92), 0 0 12px ${accentHex}, 0 8px 24px rgba(0, 0, 0, 0.68)`
                  : `0 0 14px rgba(${accentRgb}, 0.25), 0 4px 16px rgba(0, 0, 0, 0.55)`,
                transition: 'color 0.22s ease, opacity 0.28s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), text-shadow 0.24s ease',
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
