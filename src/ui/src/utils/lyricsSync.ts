import type { LyricsLine, MediaState } from '../types/aura';

export function computeLivePositionMs(media: MediaState, nowUnixMs: number): number {
  if (!media.hasMedia) return 0;
  let pos = media.positionMs;
  if (media.status === 'Playing' && media.lastUpdatedUnixMs > 0) {
    const delta = Math.max(0, nowUnixMs - media.lastUpdatedUnixMs);
    pos += delta;
  }
  if (media.durationMs > 0) {
    pos = Math.min(pos, media.durationMs);
  }
  return Math.max(0, pos);
}

export function findActiveLyricIndex(lines: LyricsLine[], positionMs: number): number {
  if (!lines.length) return -1;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].timeMs <= positionMs + 55) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
