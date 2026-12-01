import { useEffect, useRef, useState } from 'react';
import type { MediaState } from '../types/aura';
import { computeLivePositionMs } from './lyricsSync';

/**
 * Rock-steady Phase-Locked playback clock:
 * - Always initializes to exact live wall-clock extrapolated position (never resets backwards on remount/mode switch!)
 * - Runs at exact playbackRate between packets with zero system-clock wobble
 * - Gently glides over tiny network/polling jitter (<= 350ms) while snapping cleanly on seeks or track switches
 */
export function usePlaybackClock(media: MediaState, paused: boolean): number {
  const initialPos = computeLivePositionMs(media, Date.now());
  const anchorPosRef = useRef(initialPos);
  const anchorPerfRef = useRef(performance.now());
  const lastTrackKeyRef = useRef(media.trackKey);
  const lastStatusRef = useRef(media.status);
  const effectiveRateRef = useRef(1.0);
  const targetOffsetRef = useRef(0);
  const [posMs, setPosMs] = useState(initialPos);

  useEffect(() => {
    const baseRate = media.playbackRate && media.playbackRate > 0.2 ? media.playbackRate : 1;
    const nowPerf = performance.now();

    const curElapsed = Math.max(0, nowPerf - anchorPerfRef.current) * effectiveRateRef.current;
    const curDisplayed =
      lastStatusRef.current === 'Playing' ? anchorPosRef.current + curElapsed : anchorPosRef.current;

    // Exact live position WITHOUT truncating elapsed time since lastUpdatedUnixMs!
    const rawTarget = computeLivePositionMs(media, Date.now());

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
      if (Math.abs(delta) <= 360) {
        // Absorb tiny jitter smoothly without snapping backwards over a word boundary
        nextAnchor = curDisplayed;
        targetOffsetRef.current = delta;
        if (delta < -25) {
          glideRate = baseRate * 0.88;
        } else if (delta > 25) {
          glideRate = baseRate * 1.12;
        }
      } else if (delta > 360 && delta <= 800) {
        nextAnchor = curDisplayed + delta * 0.6;
        targetOffsetRef.current = delta * 0.4;
        glideRate = baseRate * 1.16;
      }
      // Genuine seek or major sync correction (|delta| > 800ms or negative < -360ms): snap immediately!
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
  }, [
    media.hasMedia,
    media.status,
    media.trackKey,
    media.positionMs,
    media.playbackRate,
    media.lastUpdatedUnixMs,
    media.durationMs,
    paused,
  ]);

  return posMs;
}
