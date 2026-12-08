import React from 'react';
import type { LyricsLine, LyricsPayload, LyricsWordMode } from '../types/aura';
import { findActiveLyricIndex, getInstrumentalBreakState } from '../utils/lyricsSync';

interface CodeLyricsProps {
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

interface CodeTemplate {
  prefix: React.ReactNode;
  suffix: string;
}

const KW: React.CSSProperties = { color: '#c678dd', fontWeight: 600 };
const FN: React.CSSProperties = { color: '#61afef' };
const ID: React.CSSProperties = { color: '#e5c07b' };
const PUNCT: React.CSSProperties = { color: 'rgba(255, 255, 255, 0.42)' };
const STR_PAST: React.CSSProperties = { color: '#98c379' };
const CMT: React.CSSProperties = { color: 'rgba(160, 174, 192, 0.56)', fontStyle: 'italic' };

function makeFilename(title: string): string {
  const clean = (title || 'track')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 22);
  return `${clean || 'track'}.ts`;
}

function escapeStr(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function getMinimalStatement(idx: number): CodeTemplate {
  switch (idx % 6) {
    case 0:
      return {
        prefix: (
          <>
            <span style={KW}>await</span> <span style={FN}>sing</span>
            <span style={PUNCT}>(</span>
          </>
        ),
        suffix: ');',
      };
    case 1:
      return {
        prefix: (
          <>
            <span style={KW}>const</span> <span style={ID}>v</span> <span style={PUNCT}>=</span>{' '}
          </>
        ),
        suffix: ';',
      };
    case 2:
      return {
        prefix: (
          <>
            <span style={FN}>emit</span>
            <span style={PUNCT}>(</span>
          </>
        ),
        suffix: ');',
      };
    case 3:
      return {
        prefix: (
          <>
            <span style={KW}>yield</span>{' '}
          </>
        ),
        suffix: ';',
      };
    case 4:
      return {
        prefix: (
          <>
            <span style={FN}>log</span>
            <span style={PUNCT}>(</span>
          </>
        ),
        suffix: ');',
      };
    default:
      return {
        prefix: (
          <>
            <span style={KW}>return</span>{' '}
          </>
        ),
        suffix: ';',
      };
  }
}

function buildTypedSlices(
  line: LyricsLine,
  positionMs: number,
  wordMode: LyricsWordMode,
  nextLineTimeMs?: number
): { typed: string; ghost: string; done: boolean } {
  const full = line.text || '';
  if (!full) return { typed: '', ghost: '', done: true };

  if (line.words && line.words.length > 0 && wordMode !== 'line') {
    const typedParts: string[] = [];
    const ghostParts: string[] = [];
    let reachedFuture = false;
    let partialWord = false;
    const words = line.words;
    const hasNextLine = typeof nextLineTimeMs === 'number' && Number.isFinite(nextLineTimeMs);

    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (reachedFuture || positionMs < w.timeMs) {
        reachedFuture = true;
        ghostParts.push(w.text);
        continue;
      }
      const isLast = i === words.length - 1;
      const nextBoundary = !isLast
        ? words[i + 1].timeMs
        : hasNextLine
          ? nextLineTimeMs! - 22
          : w.endMs;
      const wEnd = isLast && hasNextLine
        ? Math.min(w.endMs, nextBoundary)
        : Math.min(w.endMs, Math.max(w.timeMs + 28, nextBoundary));

      if (wordMode === 'word' || positionMs >= wEnd) {
        typedParts.push(w.text);
        continue;
      }
      const dur = Math.max(28, wEnd - w.timeMs);
      const p = Math.max(0, Math.min(1, (positionMs - w.timeMs) / dur));
      const chars = Math.max(1, Math.ceil(p * w.text.length));
      typedParts.push(w.text.slice(0, chars));
      const rem = w.text.slice(chars);
      if (rem) {
        ghostParts.push(rem);
        partialWord = true;
      }
      reachedFuture = true;
    }

    const typed = typedParts.join(' ');
    const needsLeadingSpace = typed.length > 0 && ghostParts.length > 0 && !partialWord;
    const ghost = (needsLeadingSpace ? ' ' : '') + ghostParts.join(' ');
    return { typed, ghost, done: ghostParts.length === 0 };
  }

  if (wordMode === 'line') {
    return { typed: full, ghost: '', done: true };
  }

  const cappedEnd =
    typeof nextLineTimeMs === 'number' && Number.isFinite(nextLineTimeMs)
      ? Math.min(line.endMs, nextLineTimeMs - 22)
      : line.endMs;
  const dur = Math.max(200, cappedEnd - line.timeMs);
  const p = Math.max(0, Math.min(1, (positionMs - line.timeMs) / dur));
  const len = Math.min(full.length, Math.max(1, Math.ceil(p * full.length)));
  return { typed: full.slice(0, len), ghost: full.slice(len), done: len >= full.length };
}

/**
 * Ultra-Minimalist Frameless IDE Live Lyrics:
 * Zero window chrome, zero borders, zero bulky boxes — pure floating monospace TypeScript
 * typed live right onto the desktop with syntax colors, blinking cursor & ghost autocomplete.
 */
export const CodeLyrics: React.FC<CodeLyricsProps> = ({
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
  const boxWidth = Math.round(490 * Math.max(0.84, Math.min(1.24, sizeScale)));
  const monoFont = "'JetBrains Mono', 'Cascadia Code', 'Fira Code', 'Consolas', monospace";
  const accentSolid = `rgb(${accentRgb})`;
  const textShadow = '0 2px 14px rgba(0, 0, 0, 0.85)';

  const lines = isSynced ? lyrics!.lines : [];
  const activeIdx = isSynced ? findActiveLyricIndex(lines, positionMs) : -1;
  const showIdleComment =
    isSynced &&
    ((activeIdx < 0 && lines.length > 0) ||
      getInstrumentalBreakState(lines, activeIdx, positionMs).isBreak);

  const maxVisible = showIdleComment ? 3 : 4;
  const startIdx = Math.max(0, activeIdx - (maxVisible - 1));
  const visibleSlice = activeIdx >= 0 ? lines.slice(startIdx, activeIdx + 1) : [];

  return (
    <div
      style={{
        width: boxWidth,
        minHeight: Math.round(170 * sizeScale),
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: 6,
        fontFamily: monoFont,
        textShadow,
      }}
    >
      {/* Ultra-minimal top comment header */}
      <div
        style={{
          paddingLeft: 34,
          fontSize: Math.round(11 * sizeScale),
          color: 'rgba(255, 255, 255, 0.34)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          marginBottom: 2,
        }}
      >
        // {makeFilename(trackTitle)}
        {artist ? ` — ${artist}` : ''}
      </div>

      {!isSynced && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            borderLeft: `2px solid ${accentSolid}`,
            paddingLeft: 10,
            fontSize: Math.round(15 * sizeScale),
          }}
        >
          <span style={{ width: 22, color: accentSolid, fontSize: Math.round(11 * sizeScale), userSelect: 'none' }}>01</span>
          <span>
            <span style={FN}>play</span>
            <span style={PUNCT}>(</span>
            <span style={{ color: '#ffffff', fontWeight: 600 }}>"{escapeStr(trackTitle)}"</span>
            <span style={PUNCT}>);</span>
            <span className="code-cursor" style={{ background: accentSolid, boxShadow: `0 0 9px rgba(${accentRgb}, 0.95)` }} />
          </span>
        </div>
      )}

      {isSynced &&
        visibleSlice.map((line, offset) => {
          const realIdx = startIdx + offset;
          const lineNo = String(realIdx + 1).padStart(2, '0');
          const isCurrent = realIdx === activeIdx && !showIdleComment;
          const age = activeIdx - realIdx + (showIdleComment ? 1 : 0);
          const rowOpacity = isCurrent ? 1 : age === 1 ? 0.56 : age === 2 ? 0.32 : 0.18;
          const tpl = getMinimalStatement(realIdx);

          const slices = isCurrent
            ? buildTypedSlices(line, positionMs, wordMode, lines[realIdx + 1]?.timeMs)
            : { typed: line.text, ghost: '', done: true };
          const typedText = escapeStr(slices.typed);
          const ghostText = isCurrent ? escapeStr(slices.ghost) : '';
          const finishedLine = slices.done;

          return (
            <div
              key={realIdx}
              onClick={() => canSeek && onSeek(line.timeMs)}
              style={{
                display: 'flex',
                alignItems: 'baseline',
                padding: isCurrent ? '3px 0 3px 10px' : '1px 0 1px 10px',
                borderLeft: isCurrent ? `2px solid ${accentSolid}` : '2px solid transparent',
                opacity: rowOpacity,
                fontSize: Math.round((isCurrent ? 16 : 13) * sizeScale),
                lineHeight: 1.48,
                cursor: canSeek ? 'pointer' : 'default',
                transition: 'opacity 0.24s ease',
              }}
            >
              <span
                style={{
                  width: 24,
                  fontSize: Math.round(11 * sizeScale),
                  color: isCurrent ? accentSolid : 'rgba(255, 255, 255, 0.24)',
                  fontVariantNumeric: 'tabular-nums',
                  userSelect: 'none',
                  flexShrink: 0,
                }}
              >
                {lineNo}
              </span>

              <div style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>
                {tpl.prefix}
                {isCurrent ? (
                  <>
                    <span
                      style={{
                        color: '#ffffff',
                        fontWeight: 600,
                        textShadow: `0 0 16px rgba(${accentRgb}, 0.62), 0 2px 12px rgba(0,0,0,0.85)`,
                      }}
                    >
                      "{typedText}
                    </span>
                    <span
                      className="code-cursor"
                      style={{
                        background: accentSolid,
                        boxShadow: `0 0 10px rgba(${accentRgb}, 0.98)`,
                      }}
                    />
                    {ghostText && <span style={{ color: 'rgba(255, 255, 255, 0.16)' }}>{ghostText}</span>}
                    <span style={{ color: finishedLine ? '#ffffff' : 'rgba(255, 255, 255, 0.20)' }}>"</span>
                    <span style={{ color: finishedLine ? 'rgba(255,255,255,0.48)' : 'rgba(255,255,255,0.16)' }}>
                      {tpl.suffix}
                    </span>
                  </>
                ) : (
                  <>
                    <span style={STR_PAST}>"{escapeStr(line.text)}"</span>
                    <span style={PUNCT}>{tpl.suffix}</span>
                  </>
                )}
              </div>
            </div>
          );
        })}

      {showIdleComment && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            padding: '3px 0 3px 10px',
            borderLeft: `2px solid ${accentSolid}`,
            fontSize: Math.round(14.5 * sizeScale),
          }}
        >
          <span
            style={{
              width: 24,
              fontSize: Math.round(11 * sizeScale),
              color: accentSolid,
              fontVariantNumeric: 'tabular-nums',
              userSelect: 'none',
              flexShrink: 0,
            }}
          >
            {String(Math.max(0, activeIdx + 1) + 1).padStart(2, '0')}
          </span>
          <span style={CMT}>// ♪ ...</span>
          <span
            className="code-cursor"
            style={{
              background: accentSolid,
              boxShadow: `0 0 9px rgba(${accentRgb}, 0.95)`,
            }}
          />
        </div>
      )}
    </div>
  );
};
