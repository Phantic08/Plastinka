import { useEffect, useRef, useState } from 'react';
import type { MediaState } from '../types/aura';
import { computeLivePositionMs } from './lyricsSync';

/**
 * VSync-aligned Phase-Locked playback clock:
 * - Uses requestAnimationFrame (throttled cleanly to `intervalMs`) so updates sync with display frames
 *   instead of unsynchronized 40Hz setInterval bursts!
 * - Tight 12ms deadband & fast 1.28x/0.72x glide (absorbs 250ms lag in ~0.85s instead of 2.9s!)
 * - Cleanly snaps & resets glide rate on track switch, seek (>480ms), or resume from fullscreen pause.
 */
export function usePlaybackClock(media: MediaState, paused: boolean, intervalMs = 24): number {
  const initialPos = computeLivePositionMs(media, Date.now());
  const anchorPosRef = useRef(initialPos);
  const anchorPerfRef = useRef(performance.now());
  const lastTrackKeyRef = useRef(media.trackKey);
  const lastStatusRef = useRef(media.status);
  const wasPausedRef = useRef(paused);
  const effectiveRateRef = useRef(1.0);
  const targetOffsetRef = useRef(0);
  const [posMs, setPosMs] = useState(initialPos);

  useEffect(() => {
    const baseRate = media.playbackRate && media.playbackRate > 0.2 ? media.playbackRate : 1;
    const nowPerf = performance.now();

    const curElapsed = Math.max(0, nowPerf - anchorPerfRef.current) * effectiveRateRef.current;
    const curDisplayed =
      lastStatusRef.current === 'Playing' && !wasPausedRef.current
        ? anchorPosRef.current + curElapsed
        : anchorPosRef.current;

    const rawTarget = computeLivePositionMs(media, Date.now());

    const sameTrack = Boolean(media.trackKey && media.trackKey === lastTrackKeyRef.current);
    const wasPlaying = lastStatusRef.current === 'Playing';
    const resumedFromPause = wasPausedRef.current && !paused;
    const isPlaying = media.status === 'Playing';

    lastTrackKeyRef.current = media.trackKey;
    lastStatusRef.current = media.status;
    wasPausedRef.current = paused;

    let nextAnchor = rawTarget;
    let glideRate = baseRate;
    targetOffsetRef.current = 0;

    if (sameTrack && wasPlaying && isPlaying && !paused && !resumedFromPause) {
      const delta = rawTarget - curDisplayed;
      if (Math.abs(delta) <= 260) {
        nextAnchor = curDisplayed;
        targetOffsetRef.current = delta;
        if (delta < -12) {
          glideRate = baseRate * (delta < -100 ? 0.72 : 0.84);
        } else if (delta > 12) {
          glideRate = baseRate * (delta > 100 ? 1.28 : 1.16);
        }
      } else if (delta > 260 && delta <= 540) {
        nextAnchor = curDisplayed + delta * 0.7;
        targetOffsetRef.current = delta * 0.3;
        glideRate = baseRate * 1.28;
      }
      // Genuine seek, large drift (>540ms), or backward jump (<-260ms): snap immediately!
    }

    anchorPosRef.current = Math.max(0, nextAnchor);
    anchorPerfRef.current = nowPerf;
    effectiveRateRef.current = glideRate;
    setPosMs(anchorPosRef.current);

    if (paused || !media.hasMedia || !isPlaying) return;

    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let lastEmitPerf = nowPerf;
    const stepMs = Math.max(16, intervalMs);

    const tick = (tickNow: number) => {
      if (disposed) return;
      if (tickNow - lastEmitPerf < stepMs - 2) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      lastEmitPerf = tickNow;

      const dt = Math.max(0, tickNow - anchorPerfRef.current);
      let curRate = effectiveRateRef.current;

      if (targetOffsetRef.current !== 0 && curRate !== baseRate) {
        const rateDiff = curRate - baseRate;
        const absorbed = dt * rateDiff;
        if (
          (targetOffsetRef.current > 0 && absorbed >= targetOffsetRef.current) ||
          (targetOffsetRef.current < 0 && absorbed <= targetOffsetRef.current)
        ) {
          // Stop cleanly right at exact target (no overshoot!)
          anchorPosRef.current = Math.max(0, anchorPosRef.current + dt * baseRate + targetOffsetRef.current);
          anchorPerfRef.current = tickNow;
          effectiveRateRef.current = baseRate;
          targetOffsetRef.current = 0;
          curRate = baseRate;
        }
      }

      const next = anchorPosRef.current + Math.max(0, tickNow - anchorPerfRef.current) * curRate;
      setPosMs(media.durationMs > 0 ? Math.min(media.durationMs, next) : next);

      // In low-frequency modes (line mode / ecoFps), sleep with setTimeout so we don't wake Chromium at 144 Hz!
      if (stepMs >= 42) {
        timerId = window.setTimeout(() => {
          if (!disposed) rafId = requestAnimationFrame(tick);
        }, stepMs - 10);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [
    media.hasMedia,
    media.status,
    media.trackKey,
    media.positionMs,
    media.playbackRate,
    media.lastUpdatedUnixMs,
    media.durationMs,
    paused,
    intervalMs,
  ]);

  return posMs;
}
