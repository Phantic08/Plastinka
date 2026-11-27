import React from 'react';
import type { LyricsPayload, LyricsWordMode } from '../types/aura';
import { findActiveLyricIndex } from '../utils/lyricsSync';
import { LyricWords } from './LyricWords';

interface EditorialLyricsProps {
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
 * Clean minimalist frosted glass lyric card:
 * - Zero +0.5/-0.5 buttons, zero provider badges, zero loading clutter — ONLY pure song lyrics!
 * - Fixed minimum height so single-line vs two-line transitions never jitter.
 */
export const EditorialLyrics: React.FC<EditorialLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
  sizeScale,
  accentHex,
  accentRgb,
  trackTitle,
  artist,
}) => {
  if (!trackTitle && !lyrics?.found) return null;

  const isSynced = Boolean(lyrics?.found && lyrics.synced && lyrics.lines.length > 0);
  const lines = lyrics?.lines ?? [];
  const activeIdx = isSynced ? findActiveLyricIndex(lines, positionMs) : -1;
  const currentLine = isSynced && activeIdx >= 0 ? lines[activeIdx] : null;
  const nextLine =
    isSynced && activeIdx >= 0 && activeIdx + 1 < lines.length
      ? lines[activeIdx + 1]
      : isSynced && activeIdx < 0 && lines.length > 0
        ? lines[0]
        : null;

  const isBeforeIntro = isSynced && activeIdx < 0 && lines.length > 0;
  const isEditorialBreak =
    isSynced &&
    (isBeforeIntro ||
      (currentLine !== null &&
        nextLine !== null &&
        nextLine.timeMs - currentLine.endMs >= 3200 &&
        positionMs > currentLine.endMs + 450) ||
      (currentLine !== null && nextLine === null && positionMs > currentLine.endMs + 1400));

  return (
    <div
      className="glass-panel"
      style={{
        width: Math.round(500 * Math.max(0.84, Math.min(1.25, sizeScale))),
        minHeight: Math.round(86 * sizeScale),
        borderRadius: 20,
        padding: '15px 18px',
        display: 'flex',
        alignItems: 'center',
        gap: 14,
        borderColor: `rgba(${accentRgb}, 0.28)`,
        pointerEvents: 'none',
      }}
    >
      <div
        style={{
          width: 4,
          alignSelf: 'stretch',
          borderRadius: 999,
          background: `linear-gradient(180deg, #ffffff 0%, ${accentHex} 55%, rgba(${accentRgb}, 0.18) 100%)`,
          boxShadow: `0 0 14px rgba(${accentRgb}, 0.55)`,
          flexShrink: 0,
        }}
      />

      <div style={{ flex: 1, minWidth: 0 }}>
        {isEditorialBreak ? (
          <div key="ed-note" className="kinetic-line-fade">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span
                className="note-pulse"
                style={{
                  fontSize: Math.round(21 * sizeScale),
                  color: '#ffffff',
                  fontWeight: 800,
                  lineHeight: 1,
                  textShadow: `0 0 18px rgba(${accentRgb}, 0.78)`,
                }}
              >
                ♪
              </span>
              <span style={{ fontSize: Math.round(11 * sizeScale), letterSpacing: '0.16em', color: 'rgba(255,255,255,0.34)', fontWeight: 700 }}>
                • • •
              </span>
            </div>
            {nextLine && (
              <div
                style={{
                  marginTop: 7,
                  fontSize: Math.round(13.5 * sizeScale),
                  fontWeight: 500,
                  color: 'rgba(255, 255, 255, 0.38)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {nextLine.text}
              </div>
            )}
          </div>
        ) : isSynced && currentLine ? (
          <div key={`ed-${activeIdx}`} className="kinetic-line-fade">
            <div
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: Math.round(21 * sizeScale),
                fontWeight: 700,
                lineHeight: 1.24,
                letterSpacing: '-0.015em',
                color: '#ffffff',
                display: wordMode !== 'line' ? 'flex' : 'block',
                flexWrap: 'wrap',
                columnGap: '0.26em',
                rowGap: '0.05em',
              }}
            >
              <LyricWords
                line={currentLine}
                positionMs={positionMs}
                wordMode={wordMode}
                accentRgb={accentRgb}
                dimAlpha={0.28}
                glowStrength={0.78}
              />
            </div>
            {nextLine && (
              <div
                style={{
                  marginTop: 7,
                  fontSize: Math.round(13.5 * sizeScale),
                  fontWeight: 500,
                  color: 'rgba(255, 255, 255, 0.36)',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {nextLine.text}
              </div>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <span
              className="note-pulse"
              style={{
                fontSize: Math.round(20 * sizeScale),
                fontWeight: 800,
                color: '#ffffff',
                textShadow: `0 0 16px rgba(${accentRgb}, 0.78)`,
                flexShrink: 0,
              }}
            >
              ♪
            </span>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: Math.round(18 * sizeScale),
                  fontWeight: 700,
                  color: '#ffffff',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {trackTitle}
              </div>
              {artist && (
                <div
                  style={{
                    fontSize: Math.round(12 * sizeScale),
                    color: 'rgba(255,255,255,0.46)',
                    marginTop: 3,
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {artist}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
