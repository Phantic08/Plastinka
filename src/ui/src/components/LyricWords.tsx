import React from 'react';
import type { LyricsLine, LyricsWordMode } from '../types/aura';

interface LyricWordsProps {
  line: LyricsLine;
  positionMs: number;
  wordMode: LyricsWordMode;
  accentRgb: string;
  dimAlpha?: number;
  glowStrength?: number;
  nextLineTimeMs?: number;
}

/**
 * Unified rock-steady lyrics highlighter shared across Kinetic, Karaoke, and Editorial modes:
 * - 'smooth': silky ease-out liquid fill through each word (never zips abruptly at line ends, zero lag!)
 * - 'word':   discrete whole-word lighting right on each word's vocal beat
 * - 'line':   calm full-line glow
 */
export const LyricWords: React.FC<LyricWordsProps> = ({
  line,
  positionMs,
  wordMode,
  accentRgb,
  dimAlpha = 0.24,
  glowStrength = 1,
  nextLineTimeMs,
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

  const wordCount = line.words.length;

  return (
    <>
      {line.words.map((w, i) => {
        const isLast = i === wordCount - 1;
        const rawDur = Math.max(45, w.endMs - w.timeMs);

        // Strictly cap word duration against nextLineTimeMs (FIXED inverted else branch!)
        // so the final word ALWAYS reaches 100% illumination before the next line starts!
        const hasNextLine = typeof nextLineTimeMs === 'number' && Number.isFinite(nextLineTimeMs);
        const hardCapMs = isLast
          ? (hasNextLine ? Math.max(36, nextLineTimeMs - w.timeMs - 40) : Math.max(rawDur, 420))
          : Math.max(36, (line.words[i + 1]?.timeMs ?? w.endMs) - w.timeMs + 6);

        const minPleasantMs = isLast
          ? Math.min(310, Math.max(180, w.text.length * 36))
          : Math.min(165, Math.max(95, w.text.length * 22));
        const wordDur = Math.min(hardCapMs, Math.max(rawDur, Math.min(minPleasantMs, hardCapMs)));

        if (wordMode === 'word') {
          const isStarted = positionMs >= w.timeMs;
          const isActiveNow = isStarted && positionMs < w.timeMs + wordDur + 20;
          const isPast = positionMs >= w.timeMs + wordDur + 20;

          return (
            <span
              key={`${i}-${w.text}`}
              style={{
                display: 'inline-block',
                color: isActiveNow
                  ? '#ffffff'
                  : isPast
                    ? 'rgba(255, 255, 255, 0.94)'
                    : `rgba(255, 255, 255, ${dimAlpha})`,
                opacity: isStarted ? 1 : 0.78,
                textShadow: isActiveNow
                  ? `0 0 ${Math.round(20 * glowStrength)}px rgba(${accentRgb}, 0.80), 0 2px 10px rgba(0,0,0,0.55)`
                  : isPast
                    ? `0 0 ${Math.round(9 * glowStrength)}px rgba(${accentRgb}, 0.24), 0 2px 8px rgba(0,0,0,0.42)`
                    : 'none',
                transition: wordDur < 140 ? 'none' : 'color 0.045s ease-out, opacity 0.045s ease-out',
              }}
            >
              {w.text}
            </span>
          );
        }

        // Crisp liquid left-to-right fill (zero per-frame filter: drop-shadow Gaussian blur!)
        const rawP = Math.max(0, Math.min(1, (positionMs - w.timeMs) / Math.max(30, wordDur)));
        const softFinish = 1 - Math.pow(1 - rawP, isLast ? 1.35 : 1.28);
        const eased = rawP * 0.62 + softFinish * 0.38;

        const isReached =
          rawP >= 0.94 ||
          (isLast && hasNextLine && positionMs >= nextLineTimeMs - 54 && positionMs >= w.timeMs);
        const isSweeping = rawP > 0 && !isReached;

        const feather = wordDur < 180 ? 12 : 18;
        const leadPct = Math.max(0, eased * (100 + feather) - feather);
        const trailPct = Math.min(100, leadPct + feather);

        const style: React.CSSProperties = isSweeping
          ? {
              display: 'inline-block',
              backgroundImage: `linear-gradient(90deg, #ffffff 0%, #ffffff ${leadPct.toFixed(1)}%, rgba(255,255,255,${dimAlpha}) ${trailPct.toFixed(1)}%, rgba(255,255,255,${dimAlpha}) 100%)`,
              WebkitBackgroundClip: 'text',
              backgroundClip: 'text',
              WebkitTextFillColor: 'transparent',
              color: 'transparent',
              opacity: 0.84 + eased * 0.16,
            }
          : {
              display: 'inline-block',
              color: isReached ? 'rgba(255, 255, 255, 0.97)' : `rgba(255, 255, 255, ${dimAlpha})`,
              opacity: isReached ? 1 : 0.76,
              textShadow: isReached
                ? `0 0 ${Math.round(14 * glowStrength)}px rgba(${accentRgb}, 0.36), 0 2px 10px rgba(0,0,0,0.50)`
                : 'none',
            };

        return (
          <span key={`${i}-${w.text}`} style={style}>
            {w.text}
          </span>
        );
      })}
    </>
  );
};
