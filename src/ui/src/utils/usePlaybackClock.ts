import { useEffect, useRef, useState } from 'react';
import type { MediaState } from '../types/aura';

/**
 * Smooth monotonic Phase-Locked playback clock:
 * - Runs at 1.000x real time between packets with zero system-clock wobble.
 * - NEVER snaps backwards on small (-450..0ms) network/browser polling jitter,
 *   eliminating double-played last words and bouncing line transitions!
 * - Smoothly glides over small drift while snapping instantly on genuine seeks (>900ms) or track changes.
 */
export function usePlaybackClock(media: MediaState, paused: boolean): number {
  const anchorPosRef = useRef(media.positionMs);
  const anchorPerfRef = useRef(performance.now());
  const lastTrackKeyRef = useRef(media.trackKey);
  const lastStatusRef = useRef(media.status);
  const effectiveRateRef = useRef(1.0);
  const targetOffsetRef = useRef(0);
  const [posMs, setPosMs] = useState(media.positionMs);

  useEffect(() => {
    const baseRate = media.playbackRate && media.playbackRate > 0.2 ? media.playbackRate : 1;
    const nowPerf = performance.now();

    // Compute what our smooth clock is currently displaying right now
    const curElapsed = Math.max(0, nowPerf - anchorPerfRef.current) * effectiveRateRef.current;
    const curDisplayed = lastStatusRef.current === 'Playing'
      ? anchorPosRef.current + curElapsed
      : anchorPosRef.current;

    const ipcLagMs =
      media.status === 'Playing' && media.lastUpdatedUnixMs > 0
        ? Math.min(450, Math.max(0, Date.now() - media.lastUpdatedUnixMs)) * baseRate
        : 0;
    const rawTarget = media.durationMs > 0
      ? Math.min(media.durationMs, media.positionMs + ipcLagMs)
      : media.positionMs + ipcLagMs;

    const sameTrack = Boolean(media.trackKey && media.trackKey === lastTrackKeyRef.current);
    const wasPlaying = lastStatusRef.current === 'Playing';
    const isPlaying = media.status === 'Playing';

    lastTrackKeyRef.current = media.trackKey;
    lastStatusRef.current = media.status;

    let nextAnchor = rawTarget;
    let glideRate = baseRate;
    targetOffsetRef.current = 0;

    if (sameTrack && wasPlaying && isPlaying && !paused) {
      const delta = rawTarget - curDisplayed;
      if (Math.abs(delta) <= 480) {
        // Never snap backwards over a word/line boundary! Smoothly converge via gentle ±14% rate nudge.
        nextAnchor = curDisplayed;
        targetOffsetRef.current = delta;
        if (delta < -20) {
          glideRate = baseRate * 0.86;
        } else if (delta > 20) {
          glideRate = baseRate * 1.14;
        }
      } else if (delta > 480 && delta <= 900) {
        // Moderate forward catch-up without jarring skip
        nextAnchor = curDisplayed + delta * 0.55;
        targetOffsetRef.current = delta * 0.45;
        glideRate = baseRate * 1.18;
      }
      // Genuine user seek (|delta| > 900ms): snap immediately to rawTarget
    }

    anchorPosRef.current = Math.max(0, nextAnchor);
    anchorPerfRef.current = nowPerf;
    effectiveRateRef.current = glideRate;
    setPosMs(anchorPosRef.current);

    if (paused || !media.hasMedia || !isPlaying) return;

    const id = setInterval(() => {
      const tickNow = performance.now();
      const dt = Math.max(0, tickNow - anchorPerfRef.current);
      let curRate = effectiveRateRef.current;

      // Once our gentle PLL rate nudge has absorbed targetOffsetRef, lock right back to exact 1.000x baseRate!
      if (targetOffsetRef.current !== 0 && curRate !== baseRate) {
        const rateDiff = curRate - baseRate;
        const absorbed = dt * rateDiff;
        if (
          (targetOffsetRef.current > 0 && absorbed >= targetOffsetRef.current) ||
          (targetOffsetRef.current < 0 && absorbed <= targetOffsetRef.current)
        ) {
          anchorPosRef.current = Math.max(0, anchorPosRef.current + dt * curRate);
          anchorPerfRef.current = tickNow;
          effectiveRateRef.current = baseRate;
          targetOffsetRef.current = 0;
          curRate = baseRate;
        }
      }

      const next = anchorPosRef.current + Math.max(0, tickNow - anchorPerfRef.current) * curRate;
      setPosMs(media.durationMs > 0 ? Math.min(media.durationMs, next) : next);
    }, 25);

    return () => clearInterval(id);
  }, [media.hasMedia, media.status, media.trackKey, media.positionMs, media.playbackRate, media.lastUpdatedUnixMs, media.durationMs, paused]);

  return posMs;
}
