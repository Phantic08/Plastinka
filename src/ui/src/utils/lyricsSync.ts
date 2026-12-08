import type { LyricsLine, LyricsWord, MediaState } from '../types/aura';

export function computeLivePositionMs(media: MediaState, nowUnixMs: number): number {
  if (!media.hasMedia) return 0;
  let pos = media.positionMs;
  if (media.status === 'Playing' && media.lastUpdatedUnixMs > 0) {
    const rate = media.playbackRate && media.playbackRate > 0.2 ? media.playbackRate : 1;
    const delta = Math.min(7_200_000, Math.max(0, nowUnixMs - media.lastUpdatedUnixMs));
    pos += delta * rate;
  }
  if (media.durationMs > 0) {
    pos = Math.min(pos, media.durationMs);
  }
  return Math.max(0, pos);
}

export function findActiveLyricIndex(lines: LyricsLine[], positionMs: number): number {
  const n = lines.length;
  if (n === 0) return -1;

  // Linear scan over ~30-100 lines (<0.001ms) — immune to non-monotonic timestamps.
  // Never jumps backwards to an earlier line with a stale overlapping endMs once a later line has started!
  let bestStartedIdx = -1;
  let bestStartedTime = -1;

  for (let i = 0; i < n; i++) {
    const s = lines[i].timeMs;
    if (!Number.isFinite(s) || s > positionMs) continue;
    if (s >= bestStartedTime) {
      bestStartedTime = s;
      bestStartedIdx = i;
    }
  }

  return bestStartedIdx;
}

export function getFallbackLineWords(line: LyricsLine, nextLineTimeMs?: number): LyricsWord[] {
  if (line.words && line.words.length > 0) return line.words;
  const toks = line.text.trim().split(/\s+/).filter(Boolean);
  if (toks.length === 0) return [];
  const capEnd =
    typeof nextLineTimeMs === 'number' && Number.isFinite(nextLineTimeMs) && nextLineTimeMs > line.timeMs + 120
      ? nextLineTimeMs - 25
      : line.timeMs + 2800;
  const end = line.endMs > line.timeMs + 100 ? Math.min(line.endMs, capEnd) : capEnd;
  const span = Math.max(240, end - line.timeMs);
  const step = span / toks.length;
  return toks.map((text, idx) => ({
    text,
    timeMs: line.timeMs + idx * step,
    endMs: line.timeMs + (idx + 1) * step,
  }));
}

export interface InstrumentalBreakState {
  isBeforeIntro: boolean;
  isLongBreak: boolean;
  isOutroSilence: boolean;
  isBreak: boolean;
}

/**
 * Unified instrumental break detector with generous tail grace (1100ms, gap >= 4200ms)
 * so ♪ • • • NEVER interrupts while a singer is still holding the end of a slow line!
 */
export function getInstrumentalBreakState(
  lines: LyricsLine[],
  activeIdx: number,
  positionMs: number,
  introLeadMs = 1500,
  minGapMs = 4200,
  afterEndGraceMs = 1100,
  outroGraceMs = 3600
): InstrumentalBreakState {
  if (lines.length === 0) {
    return { isBeforeIntro: false, isLongBreak: false, isOutroSilence: false, isBreak: false };
  }
  const active = activeIdx >= 0 ? lines[activeIdx] : null;
  const next = activeIdx + 1 < lines.length ? lines[activeIdx + 1] : null;
  const isBeforeIntro = activeIdx < 0 && lines[0].timeMs - positionMs > introLeadMs;
  const lastWordEnd =
    active?.words && active.words.length > 0 ? active.words[active.words.length - 1].endMs : 0;
  const activeEnd = active ? Math.max(active.endMs || active.timeMs + 2400, lastWordEnd) : 0;
  const isLongBreak = Boolean(
    active &&
      next &&
      next.timeMs - activeEnd >= minGapMs &&
      positionMs > activeEnd + afterEndGraceMs &&
      next.timeMs - positionMs > 650
  );
  const isOutroSilence = Boolean(active && !next && positionMs > activeEnd + outroGraceMs);
  return {
    isBeforeIntro,
    isLongBreak,
    isOutroSilence,
    isBreak: isBeforeIntro || isLongBreak || isOutroSilence,
  };
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
