import React from 'react';
import type { LyricsPayload, LyricsWordMode } from '../types/aura';
import { findActiveLyricIndex, formatDuration } from '../utils/lyricsSync';
import { LyricWords } from './LyricWords';

interface ChatLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentRgb: string;
  trackTitle: string;
  artist: string;
  canSeek: boolean;
  onSeek: (ms: number) => void;
}

/**
 * Messenger-style live lyrics stream:
 * - Zero headers, zero provider names, zero offset buttons — pure aesthetic chat bubbles!
 * - New lyric lines pop smoothly upward like real incoming messages with subtle timestamps.
 * - Shows an authentic animated typing bubble (`• • •`) during intros and long instrumental breaks.
 */
export const ChatLyrics: React.FC<ChatLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
  sizeScale,
  accentRgb,
  trackTitle,
  artist,
  canSeek,
  onSeek,
}) => {
  if (!trackTitle && !lyrics?.found) return null;

  const isSynced = Boolean(lyrics?.found && lyrics.synced && lyrics.lines.length > 0);
  const boxHeight = Math.round(330 * sizeScale);
  const boxWidth = Math.round(430 * Math.max(0.86, Math.min(1.22, sizeScale)));

  if (!isSynced) {
    return (
      <div
        style={{
          width: boxWidth,
          height: boxHeight,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'flex-end',
          alignItems: 'flex-start',
          gap: 10,
          pointerEvents: 'none',
        }}
      >
        <div
          className="chat-bubble-in"
          style={{
            maxWidth: '92%',
            padding: '12px 16px',
            borderRadius: '18px 18px 18px 5px',
            background: `linear-gradient(145deg, rgba(${accentRgb}, 0.24) 0%, rgba(16, 19, 29, 0.86) 100%)`,
            border: `1px solid rgba(${accentRgb}, 0.42)`,
            boxShadow: `0 10px 26px rgba(0, 0, 0, 0.42), 0 0 20px rgba(${accentRgb}, 0.14)`,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <span
              className="note-pulse"
              style={{
                fontSize: Math.round(18 * sizeScale),
                fontWeight: 800,
                color: '#ffffff',
                textShadow: `0 0 14px rgba(${accentRgb}, 0.85)`,
              }}
            >
              ♪
            </span>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontFamily: 'var(--font-display)',
                  fontSize: Math.round(16.5 * sizeScale),
                  fontWeight: 700,
                  color: '#ffffff',
                  lineHeight: 1.25,
                }}
              >
                {trackTitle}
              </div>
              {artist && (
                <div style={{ fontSize: Math.round(12 * sizeScale), color: 'rgba(255,255,255,0.56)', marginTop: 2 }}>
                  {artist}
                </div>
              )}
            </div>
          </div>
        </div>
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
  const showTypingBubble = isBeforeIntro || isLongBreak || isOutroSilence;

  // Show up to 4 recent messages stacked cleanly upward (older ones dissolve softly via top alpha mask!)
  const maxVisible = showTypingBubble ? 3 : 4;
  const startIdx = Math.max(0, activeIdx - (maxVisible - 1));
  const visibleSlice = activeIdx >= 0 ? lines.slice(startIdx, activeIdx + 1) : [];

  return (
    <div
      style={{
        width: boxWidth,
        height: boxHeight,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        alignItems: 'flex-start',
        gap: 9,
        overflow: 'hidden',
        padding: '12px 4px 4px',
        WebkitMaskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.45) 14%, #000 32%, #000 100%)',
        maskImage: 'linear-gradient(180deg, transparent 0%, rgba(0,0,0,0.45) 14%, #000 32%, #000 100%)',
      }}
    >
      {visibleSlice.map((line, offset) => {
        const realIdx = startIdx + offset;
        const isCurrent = realIdx === activeIdx && !showTypingBubble;
        const age = activeIdx - realIdx + (showTypingBubble ? 1 : 0);
        const opacity = isCurrent ? 1 : age === 1 ? 0.62 : age === 2 ? 0.38 : 0.22;

        return (
          <div
            key={realIdx}
            onClick={() => canSeek && onSeek(line.timeMs)}
            className={isCurrent ? 'chat-bubble-in' : undefined}
            style={{
              maxWidth: '94%',
              padding: isCurrent ? '11px 15px 9px' : '8px 13px',
              borderRadius: isCurrent ? '18px 18px 18px 5px' : '16px 16px 16px 6px',
              background: isCurrent
                ? `linear-gradient(145deg, rgba(${accentRgb}, 0.25) 0%, rgba(15, 18, 28, 0.88) 100%)`
                : 'rgba(18, 21, 32, 0.72)',
              border: isCurrent
                ? `1px solid rgba(${accentRgb}, 0.48)`
                : '1px solid rgba(255, 255, 255, 0.08)',
              boxShadow: isCurrent
                ? `0 10px 26px rgba(0, 0, 0, 0.44), 0 0 22px rgba(${accentRgb}, 0.16)`
                : '0 4px 14px rgba(0, 0, 0, 0.24)',
              opacity,
              cursor: canSeek ? 'pointer' : 'default',
              transition: 'opacity 0.25s ease, background 0.22s ease, border-color 0.22s ease',
            }}
          >
            <div
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: Math.round((isCurrent ? 18 : 14.5) * sizeScale),
                fontWeight: isCurrent ? 700 : 500,
                lineHeight: 1.28,
                letterSpacing: '-0.01em',
                color: isCurrent ? '#ffffff' : 'rgba(255,255,255,0.84)',
                display: isCurrent && wordMode !== 'line' ? 'flex' : 'block',
                flexWrap: 'wrap',
                columnGap: '0.25em',
                rowGap: '0.04em',
              }}
            >
              {isCurrent ? (
                <LyricWords
                  line={line}
                  positionMs={positionMs}
                  wordMode={wordMode}
                  accentRgb={accentRgb}
                  dimAlpha={0.34}
                  glowStrength={0.78}
                />
              ) : (
                line.text
              )}
            </div>
            {isCurrent && (
              <div
                style={{
                  marginTop: 4,
                  textAlign: 'right',
                  fontSize: Math.round(10 * sizeScale),
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  color: 'rgba(255, 255, 255, 0.44)',
                  lineHeight: 1,
                }}
              >
                {formatDuration(line.timeMs)}
              </div>
            )}
          </div>
        );
      })}

      {/* Authentic typing bubble (`• • •`) during intros & long instrumental breaks */}
      {showTypingBubble && (
        <div
          key="chat-typing"
          className="chat-bubble-in"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            padding: '11px 16px',
            borderRadius: '18px 18px 18px 5px',
            background: `linear-gradient(145deg, rgba(${accentRgb}, 0.22) 0%, rgba(16, 19, 29, 0.85) 100%)`,
            border: `1px solid rgba(${accentRgb}, 0.40)`,
            boxShadow: `0 8px 20px rgba(0, 0, 0, 0.36)`,
          }}
        >
          <span className="typing-dot" style={{ animationDelay: '0s' }} />
          <span className="typing-dot" style={{ animationDelay: '0.18s' }} />
          <span className="typing-dot" style={{ animationDelay: '0.36s' }} />
        </div>
      )}
    </div>
  );
};
