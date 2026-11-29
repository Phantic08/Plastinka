import React from 'react';
import type { LyricsLine, LyricsWordMode } from '../types/aura';

interface LyricWordsProps {
  line: LyricsLine;
  positionMs: number;
  wordMode: LyricsWordMode;
  accentRgb: string;
  dimAlpha?: number;
  glowStrength?: number;
}

/**
 * Unified rock-steady lyrics highlighter shared across Kinetic, Karaoke, and Editorial modes:
 * - 'smooth': continuous left-to-right liquid fill through each word (like Apple Music)
 * - 'word':   discrete whole-word lighting right on each word's vocal beat (zero sweep bar, zero bounce!)
 * - 'line':   calm full-line glow
 */
export const LyricWords: React.FC<LyricWordsProps> = ({
  line,
  positionMs,
  wordMode,
  accentRgb,
  dimAlpha = 0.24,
  glowStrength = 1,
}) => {
  if (wordMode === 'line' || !line.words || line.words.length === 0) {
    return (
      <span
        style={{
          color: '#ffffff',
          textShadow: `0 0 ${Math.round(18 * glowStrength)}px rgba(${accentRgb}, 0.50), 0 3px 12px rgba(0,0,0,0.52)`,
        }}
      >
        {line.text}
      </span>
    );
  }

  return (
    <>
      {line.words.map((w, i) => {
        const wordDur = Math.max(55, w.endMs - w.timeMs);
        const isFast = wordDur < 240;

        if (wordMode === 'word') {
          const isStarted = positionMs >= w.timeMs;
          const isActiveNow = isStarted && positionMs < w.endMs + 25;
          const isPast = positionMs >= w.endMs + 25;

          return (
            <span
              key={`${w.timeMs}-${i}`}
              style={{
                display: 'inline-block',
                color: isActiveNow
                  ? '#ffffff'
                  : isPast
                    ? 'rgba(255, 255, 255, 0.92)'
                    : `rgba(255, 255, 255, ${dimAlpha})`,
                opacity: isStarted ? 1 : 0.76,
                textShadow: isActiveNow
                  ? `0 0 ${Math.round(22 * glowStrength)}px rgba(${accentRgb}, 0.82), 0 3px 12px rgba(0,0,0,0.58)`
                  : isPast
                    ? `0 0 ${Math.round(10 * glowStrength)}px rgba(${accentRgb}, 0.24), 0 2px 10px rgba(0,0,0,0.45)`
                    : 'none',
                transition: 'color 0.05s ease-out, opacity 0.05s ease-out, text-shadow 0.08s ease-out',
              }}
            >
              {w.text}
            </span>
          );
        }

        // Exact RAF-driven left-to-right liquid fill through each word (0ms hack offset!)
        const progress = Math.max(0, Math.min(1, (positionMs - w.timeMs) / wordDur));
        const isReached = progress >= 0.96;
        const isSweeping = progress > 0 && !isReached;

        const pct = Math.round(progress * 100);
        const softEdge = Math.min(100, pct + (isFast ? 8 : 14));
        const style: React.CSSProperties = isSweeping
          ? {
              display: 'inline-block',
              backgroundImage: `linear-gradient(90deg, #ffffff 0%, #ffffff ${pct}%, rgba(255, 255, 255, ${dimAlpha}) ${softEdge}%, rgba(255, 255, 255, ${dimAlpha}) 100%)`,
              WebkitBackgroundClip: 'text',
              backgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              color: 'transparent',
              opacity: 0.74 + progress * 0.26,
              filter: `drop-shadow(0 0 ${Math.round(14 * glowStrength)}px rgba(${accentRgb}, 0.7))`,
            }
          : {
              display: 'inline-block',
              color: isReached ? 'rgba(255, 255, 255, 0.95)' : `rgba(255, 255, 255, ${dimAlpha})`,
              opacity: isReached ? 1 : 0.74,
              textShadow: isReached
                ? `0 0 ${Math.round(16 * glowStrength)}px rgba(${accentRgb}, 0.35), 0 3px 12px rgba(0,0,0,0.55)`
                : 'none',
            };

        return (
          <span key={`${w.timeMs}-${i}`} style={style}>
            {w.text}
          </span>
        );
      })}
    </>
  );
};
