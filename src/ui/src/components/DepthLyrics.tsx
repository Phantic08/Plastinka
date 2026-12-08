import React, { useEffect, useId, useMemo, useRef } from 'react';
import type { AudioSpectrum, LyricsPayload, LyricsWord, LyricsWordMode } from '../types/aura';
import { computeCoverColorHarmony } from '../utils/colorHarmony';
import { findActiveLyricIndex, getFallbackLineWords, getInstrumentalBreakState } from '../utils/lyricsSync';

interface DepthLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentHex: string;
  accentRgb: string;
  trackTitle: string;
  spectrumRef?: React.MutableRefObject<AudioSpectrum>;
  paused?: boolean;
  ecoFps?: boolean;
  fullScreen?: boolean;
  canSeek?: boolean;
  onSeek?: (ms: number) => void;
}

type MontageLayout = 'impact' | 'pivot-stack' | 'staircase' | 'badge' | 'monolith' | 'echo';

interface LineWorldPose {
  wx: number;
  wy: number;
  angleDeg: number;
  lineScale: number;
  layout: MontageLayout;
}

const LAYOUT_CYCLE: MontageLayout[] = ['impact', 'pivot-stack', 'staircase', 'badge', 'monolith', 'echo'];

/**
 * Deterministic infinite-canvas camera choreography:
 * Every 6 lines, angles sum strictly to 0° (0, +90, 0, -90, -10, +10),
 * so previous phrases swing cleanly vertical/perpendicular beside the brand-new UPRIGHT active line!
 */
function buildWorldPoses(count: number, unit: number): LineWorldPose[] {
  const poses: LineWorldPose[] = [];
  let wx = 0;
  let wy = 0;
  let angleDeg = 0;

  for (let i = 0; i < count; i++) {
    const step = i % 6;
    if (i > 0) {
      const rad = (angleDeg * Math.PI) / 180;
      const rx = Math.cos(rad);
      const ry = Math.sin(rad);
      const dxAxis = -ry; // local "down" vector
      const dyAxis = rx;

      let localX = 0;
      let localY = 0;
      let dAng = 0;

      switch (step) {
        case 0: // Snap-straight reset drop
          localX = 0;
          localY = unit * 0.86;
          dAng = 10;
          break;
        case 1: // 90° CW architectural camera pivot! (prev line stands tall vertically along left!)
          localX = unit * 0.82;
          localY = unit * 0.66;
          dAng = 90;
          break;
        case 2: // Energetic whip-slide diagonal right + zoom punch
          localX = unit * 0.96;
          localY = unit * 0.44;
          dAng = 0;
          break;
        case 3: // 90° CCW pivot back! (prev line stands tall vertically along right!)
          localX = -unit * 0.82;
          localY = unit * 0.68;
          dAng = -90;
          break;
        case 4: // High-energy music-video Dutch angle slam
          localX = unit * 0.14;
          localY = unit * 0.84;
          dAng = -10;
          break;
        default: // Case 5: crisp horizontal drop keeping diagonal energy
          localX = -unit * 0.64;
          localY = unit * 0.72;
          dAng = 0;
          break;
      }

      wx += rx * localX + dxAxis * localY;
      wy += ry * localX + dyAxis * localY;
      angleDeg += dAng;
    }

    const lineScale = step === 2 ? 0.90 : step === 4 ? 1.08 : 1.0;
    poses.push({
      wx,
      wy,
      angleDeg,
      lineScale,
      layout: LAYOUT_CYCLE[step],
    });
  }
  return poses;
}

function pickHeroWordIndex(words: LyricsWord[]): number {
  if (words.length <= 1) return 0;
  let bestIdx = words.length - 1;
  let bestScore = -1;
  for (let i = 0; i < words.length; i++) {
    const bare = words[i].text.replace(/[^\p{L}\p{N}]+/gu, '');
    const score = bare.length + (i === words.length - 1 ? 1.8 : 0);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

/**
 * «Монтаж 360°» / «Kinetic Pivot» — Viral After-Effects-style rotating-camera kinetic typography!
 * - Infinite transparent 3D poster canvas where the camera swings ±90°, whip-slides, drops, and zoom-punches between phrases
 * - Active spoken line is ALWAYS rotated 100% upright & dead-center while just-sung lines pivot perpendicularly beside it
 * - 6 editorial poster lockups: Hero Impact, 90° Spine Pivot, Diagonal Staircase, Knockout Accent Pill, Stacked Monolith & Hollow Stroke Echo
 * - Real-time WASAPI beat lens-punch + harmonic album-cover/accent colors + zero-lag word slam on exact vocal beats!
 * - Supports both desktop widget and jaw-dropping Full-Screen (`100vw × 100vh`) transparent wallpaper mode
 */
export const DepthLyrics: React.FC<DepthLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
  sizeScale,
  accentHex,
  accentRgb,
  trackTitle,
  spectrumRef,
  paused = false,
  ecoFps = false,
  fullScreen = false,
  canSeek = false,
  onSeek,
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const filterId = `kp-blur-${uid}`;

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<HTMLDivElement | null>(null);
  const blurNodeRef = useRef<SVGFEGaussianBlurElement | null>(null);
  const lastBlurAttrRef = useRef<string>('0 0');
  const vpSizeRef = useRef({ w: fullScreen ? window.innerWidth : 600, h: fullScreen ? window.innerHeight : 290 });

  const pal = useMemo(() => computeCoverColorHarmony(accentHex), [accentHex]);
  const isSynced = Boolean(lyrics?.found && lyrics.synced && lyrics.lines.length > 0);
  const lines = isSynced ? lyrics!.lines : [];
  const activeIdx = isSynced ? findActiveLyricIndex(lines, positionMs) : -1;
  const currentLine = activeIdx >= 0 ? lines[activeIdx] : null;
  const nextLine =
    activeIdx >= 0 && activeIdx + 1 < lines.length
      ? lines[activeIdx + 1]
      : activeIdx < 0 && lines.length > 0
        ? lines[0]
        : null;

  const breakState = getInstrumentalBreakState(lines, activeIdx, positionMs, 1500, 4200, 1150, 3400);
  const gapAfter = currentLine && nextLine ? nextLine.timeMs - currentLine.endMs : 9999;
  const sinceEnd = currentLine ? positionMs - currentLine.endMs : 0;
  const untilNext = currentLine && nextLine ? nextLine.timeMs - positionMs : 99999;
  const isBreak = !isSynced || (activeIdx < 0 && lines.length > 0) || breakState.isLongBreak || breakState.isOutroSilence;
  const isDeepFade =
    !isSynced ||
    activeIdx < 0 ||
    (breakState.isOutroSilence && sinceEnd > 4400) ||
    (breakState.isLongBreak && sinceEnd > 8000 && untilNext > 1100);
  const worldOpacity = isDeepFade ? 0 : isBreak ? 0.28 : 1;

  const unit = fullScreen
    ? Math.round(Math.min(540, Math.max(300, window.innerWidth * 0.28)) * sizeScale)
    : Math.round(235 * sizeScale);

  const poses = useMemo(() => buildWorldPoses(Math.max(1, lines.length), unit), [lines.length, unit]);

  // Cache viewport dimensions via ResizeObserver (no per-frame clientWidth/clientHeight reads)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const update = () => {
      vpSizeRef.current = {
        w: vp.clientWidth || (fullScreen ? window.innerWidth : 600),
        h: vp.clientHeight || (fullScreen ? window.innerHeight : 290),
      };
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(vp);
    return () => ro?.disconnect();
  }, [fullScreen, isSynced]);

  const activeWords = useMemo(
    () => (currentLine ? getFallbackLineWords(currentLine, nextLine?.timeMs) : []),
    [currentLine, nextLine?.timeMs]
  );
  // Precompute hero word indices once per song instead of running Unicode regex 40x/sec!
  const heroIndices = useMemo(
    () => lines.map((l, i) => pickHeroWordIndex(getFallbackLineWords(l, lines[i + 1]?.timeMs))),
    [lines]
  );

  let revealedCount = activeWords.length;
  let avgWordDur = 300;
  if (currentLine && activeWords.length > 0 && wordMode !== 'line') {
    revealedCount = 0;
    let sum = 0;
    for (let i = 0; i < activeWords.length; i++) {
      const w = activeWords[i];
      if (positionMs >= w.timeMs) revealedCount = i + 1;
      sum += Math.max(45, w.endMs - w.timeMs);
    }
    avgWordDur = sum / activeWords.length;
  }

  const targetPose: LineWorldPose =
    activeIdx >= 0 && poses[activeIdx]
      ? poses[activeIdx]
      : { wx: 0, wy: 0, angleDeg: 0, lineScale: 1, layout: 'impact' };

  const wordRatio = activeWords.length > 0 ? revealedCount / activeWords.length : 1;
  const pauseZoomOut = !isBreak && currentLine !== null && wordRatio >= 1 && gapAfter >= 950 && sinceEnd > 240;

  const targetRef = useRef({
    wx: 0,
    wy: 0,
    angleDeg: 0,
    scale: 1,
    activeIdx: -1,
    revealedCount: 0,
    isFast: false,
    isBreak: true,
    allowBlur: true,
  });
  targetRef.current = {
    wx: targetPose.wx,
    wy: targetPose.wy,
    angleDeg: targetPose.angleDeg,
    scale: isBreak ? (0.72 / targetPose.lineScale) : pauseZoomOut ? (0.82 / targetPose.lineScale) : ((0.96 + wordRatio * 0.11) / targetPose.lineScale),
    activeIdx,
    revealedCount,
    isFast: avgWordDur < 200,
    isBreak,
    allowBlur: !ecoFps,
  };

  const camRef = useRef({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    ang: 0,
    vang: 0,
    scale: 1,
    vscale: 0,
    wordKick: 0,
    blur: 0,
    prevLineIdx: -1,
    prevWordCnt: 0,
    initialized: false,
    lastTs: 0,
  });

  // Reset camera anchor cleanly on track switch so line 0 opens centered without spinning back from previous song
  useEffect(() => {
    const cam = camRef.current;
    cam.initialized = false;
    cam.vx = 0;
    cam.vy = 0;
    cam.vang = 0;
    cam.vscale = 0;
    cam.blur = 0;
    cam.wordKick = 0;
    cam.prevLineIdx = -1;
    cam.prevWordCnt = 0;
  }, [lyrics?.trackKey]);

  useEffect(() => {
    if (paused) return;
    let rafId = 0;
    let timerId = 0;
    let disposed = false;
    let lastDraw = 0;
    const minFrameMs = ecoFps ? 36 : 16;

    const scheduleNext = () => {
      if (disposed) return;
      if (ecoFps) {
        timerId = window.setTimeout(() => {
          if (!disposed) rafId = requestAnimationFrame(tick);
        }, minFrameMs - 8);
      } else {
        rafId = requestAnimationFrame(tick);
      }
    };

    const tick = (now: number) => {
      rafId = 0;
      if (disposed) return;
      if (now - lastDraw < minFrameMs - 2) {
        scheduleNext();
        return;
      }
      lastDraw = now;

      const world = worldRef.current;
      if (!world) {
        scheduleNext();
        return;
      }

      const cam = camRef.current;
      const dt = cam.lastTs > 0 ? Math.min(0.055, Math.max(0.004, (now - cam.lastTs) / 1000)) : 0.016;
      cam.lastTs = now;

      const tgt = targetRef.current;
      const vpW = vpSizeRef.current.w;
      const vpH = vpSizeRef.current.h;

      if (!cam.initialized) {
        cam.x = tgt.wx;
        cam.y = tgt.wy;
        cam.ang = tgt.angleDeg;
        cam.scale = tgt.scale;
        cam.prevLineIdx = tgt.activeIdx;
        cam.prevWordCnt = tgt.revealedCount;
        cam.initialized = true;
      }

      if (tgt.activeIdx !== cam.prevLineIdx && tgt.activeIdx >= 0) {
        const dAng = Math.abs(tgt.angleDeg - cam.ang);
        const dDist = Math.hypot(tgt.wx - cam.x, tgt.wy - cam.y);
        if (tgt.allowBlur && (dAng > 25 || dDist > 120)) {
          cam.blur = Math.min(7.0, Math.max(cam.blur, dAng * 0.06 + dDist * 0.007));
        }
        cam.wordKick = 0.065;
        cam.prevLineIdx = tgt.activeIdx;
        cam.prevWordCnt = tgt.revealedCount;
      } else if (tgt.revealedCount > cam.prevWordCnt) {
        cam.wordKick = Math.min(0.055, cam.wordKick + (tgt.isFast ? 0.022 : 0.036));
        cam.prevWordCnt = tgt.revealedCount;
      }
      cam.wordKick *= Math.exp(-dt * 18);

      const kPos = tgt.isFast ? 195 : 132;
      const cPos = 2.0 * Math.sqrt(kPos) * 0.88;
      const kAng = tgt.isFast ? 205 : 142;
      const cAng = 2.0 * Math.sqrt(kAng) * 0.86;
      const kSc = 82;
      const cSc = 2.0 * Math.sqrt(kSc) * 0.90;

      cam.vx += ((tgt.wx - cam.x) * kPos - cam.vx * cPos) * dt;
      cam.vy += ((tgt.wy - cam.y) * kPos - cam.vy * cPos) * dt;
      cam.vang += ((tgt.angleDeg - cam.ang) * kAng - cam.vang * cAng) * dt;
      cam.vscale += ((tgt.scale - cam.scale) * kSc - cam.vscale * cSc) * dt;

      cam.x += cam.vx * dt;
      cam.y += cam.vy * dt;
      cam.ang += cam.vang * dt;
      cam.scale += cam.vscale * dt;

      const spec = spectrumRef?.current;
      const beat = spec && !spec.isSilent ? Math.min(1, spec.beat || 0) : 0;
      const bass = spec && !spec.isSilent ? Math.min(1, spec.bass || 0) : 0;

      const finalScale = cam.scale * (1 + cam.wordKick + beat * 0.042 + bass * 0.018);
      const tiltX = Math.sin(now * 0.00075) * 2.2 + Math.max(-5, Math.min(5, cam.vy * 0.0025));
      const tiltY = Math.cos(now * 0.00062) * 2.6 - Math.max(-5, Math.min(5, cam.vx * 0.0025));
      const beatRoll = Math.sin(now * 0.013) * beat * 0.9;

      const speedBlur = tgt.allowBlur && Math.abs(cam.vang) > 150 ? Math.min(6.0, (Math.abs(cam.vang) - 150) * 0.013) : 0;
      cam.blur = tgt.allowBlur ? Math.max(speedBlur, cam.blur * Math.exp(-dt * 22)) : 0;
      if (cam.blur < 0.3) cam.blur = 0;

      const nextBlurAttr = cam.blur > 0 ? `${cam.blur.toFixed(1)} ${(cam.blur * 0.45).toFixed(1)}` : '0 0';
      if (blurNodeRef.current && nextBlurAttr !== lastBlurAttrRef.current) {
        lastBlurAttrRef.current = nextBlurAttr;
        blurNodeRef.current.setAttribute('stdDeviation', nextBlurAttr);
      }

      world.style.transform =
        `translate3d(${(vpW * 0.5).toFixed(1)}px, ${(vpH * 0.5).toFixed(1)}px, 0) ` +
        `scale(${finalScale.toFixed(4)}) ` +
        `rotateX(${tiltX.toFixed(2)}deg) rotateY(${tiltY.toFixed(2)}deg) ` +
        `rotateZ(${(-cam.ang + beatRoll).toFixed(2)}deg) ` +
        `translate3d(${(-cam.x).toFixed(1)}px, ${(-cam.y).toFixed(1)}px, 0)`;
      const wantFilter = cam.blur > 0 ? `url(#${filterId})` : 'none';
      if (world.style.filter !== wantFilter) world.style.filter = wantFilter;

      scheduleNext();
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [filterId, spectrumRef, paused, ecoFps]);

  if (!trackTitle && !lyrics?.found) return null;

  const fontDisplay = "var(--font-display), 'Inter', system-ui, sans-serif";
  const baseFontPx = fullScreen
    ? Math.round(Math.min(72, Math.max(34, window.innerWidth * 0.036)) * sizeScale)
    : Math.round(28 * sizeScale);
  const maxBlockW = fullScreen
    ? Math.round(Math.min(1120, window.innerWidth * 0.72))
    : Math.round(450 * Math.max(0.84, Math.min(1.22, sizeScale)));

  // Keep current + 2 previous lines ALWAYS alive during breaks so posters smoothly breathe & dim (ZERO abrupt unmount or ♪ swap!)
  const visibleIndices: number[] = [];
  if (isSynced && activeIdx >= 0) {
    for (let k = Math.max(0, activeIdx - 2); k <= activeIdx; k++) {
      visibleIndices.push(k);
    }
  }

  const wrapperStyle: React.CSSProperties = fullScreen
    ? {
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 12,
        overflow: 'hidden',
        background: 'transparent',
        perspective: '1100px',
        perspectiveOrigin: '50% 50%',
        pointerEvents: 'none',
        userSelect: 'none',
        WebkitMaskImage:
          'radial-gradient(ellipse 92% 88% at 50% 50%, #000 72%, transparent 100%)',
        maskImage:
          'radial-gradient(ellipse 92% 88% at 50% 50%, #000 72%, transparent 100%)',
      }
    : {
        position: 'relative',
        width: Math.round(620 * Math.max(0.84, Math.min(1.24, sizeScale))),
        height: Math.round(310 * Math.max(0.84, Math.min(1.24, sizeScale))),
        overflow: 'hidden',
        background: 'transparent',
        perspective: '980px',
        perspectiveOrigin: '50% 50%',
        pointerEvents: canSeek ? 'auto' : 'none',
        userSelect: 'none',
        WebkitMaskImage:
          'radial-gradient(ellipse 94% 90% at 50% 50%, #000 66%, transparent 100%)',
        maskImage:
          'radial-gradient(ellipse 94% 90% at 50% 50%, #000 66%, transparent 100%)',
      };

  const hollowSigma = fullScreen ? 1.62 : 1.14;
  const ghostSigma = fullScreen ? 1.12 : 0.82;
  const hollowCurId = `${filterId}-hcur`;
  const hollowDimId = `${filterId}-hdim`;
  const hollowGhostId = `${filterId}-hghost`;

  return (
    <div ref={viewportRef} style={wrapperStyle}>
      <svg width="0" height="0" style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden="true">
        <defs>
          <filter id={filterId} x="-20%" y="-20%" width="140%" height="140%">
            <feGaussianBlur ref={blurNodeRef} in="SourceGraphic" stdDeviation="0 0" />
          </filter>
          {/* Seamless exterior-only hollow outline: merges variable-font overlapping Cyrillic contours (А, Б, Ы, Ь, Р, Ж) before stroking */}
          <filter id={hollowCurId} x="-24%" y="-36%" width="148%" height="172%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceAlpha" stdDeviation={hollowSigma} result="dilBlur" />
            <feComponentTransfer in="dilBlur" result="dilMask">
              <feFuncA type="linear" slope="12" intercept="-0.62" />
            </feComponentTransfer>
            <feComposite in="dilMask" in2="SourceAlpha" operator="out" result="ring" />
            <feFlood floodColor={pal.stroke} floodOpacity="1" result="strokeCol" />
            <feComposite in="strokeCol" in2="ring" operator="in" result="strokeClean" />
            <feGaussianBlur in="ring" stdDeviation={fullScreen ? 4.2 : 2.8} result="glowBlur" />
            <feFlood floodColor={`rgb(${accentRgb})`} floodOpacity="0.5" result="glowCol" />
            <feComposite in="glowCol" in2="glowBlur" operator="in" result="glowClean" />
            <feMerge>
              <feMergeNode in="glowClean" />
              <feMergeNode in="strokeClean" />
            </feMerge>
          </filter>
          <filter id={hollowDimId} x="-18%" y="-28%" width="136%" height="156%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceAlpha" stdDeviation={hollowSigma} result="dilBlur" />
            <feComponentTransfer in="dilBlur" result="dilMask">
              <feFuncA type="linear" slope="12" intercept="-0.62" />
            </feComponentTransfer>
            <feComposite in="dilMask" in2="SourceAlpha" operator="out" result="ring" />
            <feFlood floodColor="rgba(255,255,255,0.48)" floodOpacity="1" result="strokeCol" />
            <feComposite in="strokeCol" in2="ring" operator="in" />
          </filter>
          <filter id={hollowGhostId} x="-18%" y="-28%" width="136%" height="156%" colorInterpolationFilters="sRGB">
            <feGaussianBlur in="SourceAlpha" stdDeviation={ghostSigma} result="dilBlur" />
            <feComponentTransfer in="dilBlur" result="dilMask">
              <feFuncA type="linear" slope="12" intercept="-0.62" />
            </feComponentTransfer>
            <feComposite in="dilMask" in2="SourceAlpha" operator="out" result="ring" />
            <feFlood floodColor={`rgb(${accentRgb})`} floodOpacity="0.42" result="strokeCol" />
            <feComposite in="strokeCol" in2="ring" operator="in" />
          </filter>
        </defs>
      </svg>

      {/* Infinite Rotating 3D Poster Canvas — smoothly dims & pulls back on instrumental breaks (NO jarring ♪ swap!) */}
      <div
        ref={worldRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: 0,
          height: 0,
          transformOrigin: '0 0',
          willChange: 'transform, opacity',
          opacity: worldOpacity,
          transition: worldOpacity === 1
            ? 'opacity 0.34s cubic-bezier(0.22, 1, 0.36, 1)'
            : 'opacity 0.85s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {visibleIndices.map((idx) => {
          const ln = lines[idx];
          const pose = poses[idx];
          if (!ln || !pose) return null;

          const isCurrent = idx === activeIdx;
          const age = activeIdx - idx;
          const words = isCurrent ? activeWords : getFallbackLineWords(ln, lines[idx + 1]?.timeMs);
          const heroWi = heroIndices[idx] ?? 0;
          const layout = pose.layout;

          const blockOpacity = isCurrent ? 1 : age === 1 ? 0.24 : 0.09;
          const baseAnimMs = avgWordDur < 170 ? 85 : 135;
          const nextLineStart = lines[idx + 1]?.timeMs;

          const isStair = layout === 'staircase' && words.length <= 6;
          const isMonolith = layout === 'monolith' || layout === 'pivot-stack';

          return (
            <div
              key={`km-${idx}`}
              onClick={() => !fullScreen && canSeek && onSeek?.(ln.timeMs)}
              style={{
                position: 'absolute',
                left: 0,
                top: 0,
                width: maxBlockW,
                transformOrigin: '0 0',
                transform: `translate3d(${pose.wx.toFixed(1)}px, ${pose.wy.toFixed(1)}px, 0) rotateZ(${pose.angleDeg}deg) scale(${pose.lineScale}) translate(-50%, -50%)`,
                opacity: blockOpacity,
                transition: 'opacity 0.28s ease',
                cursor: !fullScreen && canSeek ? 'pointer' : 'default',
                display: 'flex',
                flexDirection: isStair ? 'column' : 'row',
                flexWrap: isStair ? 'nowrap' : 'wrap',
                alignItems: isStair ? 'flex-start' : 'baseline',
                justifyContent: isMonolith ? 'flex-start' : 'center',
                columnGap: '0.26em',
                rowGap: isStair ? '0.06em' : '0.08em',
                fontFamily: fontDisplay,
                fontSize: baseFontPx,
                fontWeight: 900,
                textTransform: 'uppercase',
                letterSpacing: '-0.03em',
                lineHeight: 1.02,
              }}
            >
              {/* Crisp subtle architectural accent rail on 90° pivot lines */}
              {(layout === 'pivot-stack' || layout === 'monolith') && (
                <div
                  style={{
                    width: fullScreen ? 68 : 42,
                    height: fullScreen ? 5 : 3.5,
                    borderRadius: 999,
                    background: `linear-gradient(90deg, ${pal.core}, ${pal.warmShift})`,
                    boxShadow: `0 0 18px rgba(${accentRgb}, 0.85)`,
                    marginBottom: fullScreen ? 10 : 6,
                    flexBasis: '100%',
                    maxWidth: fullScreen ? 68 : 42,
                    transformOrigin: 'left center',
                    animation: isCurrent ? 'kpSlashGrow 220ms cubic-bezier(0.22,1,0.36,1) both' : 'none',
                  }}
                />
              )}

              {words.map((w, wi) => {
                const isShown = !isCurrent || wordMode === 'line' || positionMs >= w.timeMs;
                if (!isShown) return null;

                const isHero = wi === heroWi;
                const isNewest = isCurrent && wordMode !== 'line' && wi === revealedCount - 1;
                const isHollow = !isHero && ((layout === 'echo' && wi % 2 === 1) || (layout === 'monolith' && wi === 0 && words.length > 2));
                const isKnockoutPill = isHero && layout === 'badge';
                const hasUnderlineSlash = isHero && (layout === 'impact' || layout === 'staircase');
                const hasGhostEcho = isHero && (layout === 'echo' || layout === 'impact');

                // Cohesive album-cover color harmony (hollow words stay opaque white so SVG filter extracts a clean unified contour)
                const wordColor = isKnockoutPill
                  ? pal.pillText
                  : isHollow
                    ? '#ffffff'
                    : isHero
                      ? pal.core
                      : wi % 3 === 1
                        ? pal.warmShift
                        : wi % 4 === 2
                          ? pal.coolShift
                          : '#ffffff';

                const wordScale = isHero ? 1.24 : w.text.length <= 2 ? 0.78 : 1.0;
                const stairIndent = isStair ? `${Math.min(48, wi * 11)}%` : undefined;
                const animName = isHero
                  ? 'kpPopImpact'
                  : layout === 'staircase' || layout === 'pivot-stack'
                    ? 'kpSlamSide'
                    : 'kpSlamUp';
                const tightTail =
                  isCurrent &&
                  wi === words.length - 1 &&
                  typeof nextLineStart === 'number' &&
                  nextLineStart - w.timeMs < 195;
                const wordAnimMs = tightTail ? 38 : baseAnimMs;

                return (
                  <span
                    key={`${idx}-${wi}`}
                    style={{
                      position: 'relative',
                      display: 'inline-block',
                      fontSize: `${wordScale}em`,
                      marginLeft: stairIndent,
                      color: wordColor,
                      filter: isHollow
                        ? `url(#${isCurrent ? hollowCurId : hollowDimId})`
                        : undefined,
                      background: isKnockoutPill ? pal.pillBg : undefined,
                      padding: isKnockoutPill ? '0.04em 0.24em 0.08em' : undefined,
                      borderRadius: isKnockoutPill ? (fullScreen ? 14 : 8) : undefined,
                      boxShadow: isKnockoutPill
                        ? `0 0 28px rgba(${accentRgb}, 0.75), 0 8px 24px rgba(0,0,0,0.55)`
                        : undefined,
                      textShadow: isKnockoutPill || isHollow
                        ? 'none'
                        : isNewest || isHero
                          ? `0 0 26px rgba(${accentRgb}, 0.80), 0 6px 22px rgba(0,0,0,0.92)`
                          : '0 4px 16px rgba(0,0,0,0.88)',
                      animation:
                        isCurrent && wordMode !== 'line'
                          ? `${animName} ${wordAnimMs}ms cubic-bezier(0.16, 1, 0.3, 1) both`
                          : 'none',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {/* Hollow graphic echo duplicate floating behind key hero words */}
                    {hasGhostEcho && isCurrent && (
                      <span
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: fullScreen ? 6 : 4,
                          top: fullScreen ? 6 : 4,
                          color: '#ffffff',
                          filter: `url(#${hollowGhostId})`,
                          textShadow: 'none',
                          pointerEvents: 'none',
                          userSelect: 'none',
                          zIndex: -1,
                        }}
                      >
                        {w.text}
                      </span>
                    )}

                    {w.text}

                    {/* Zipping luminous accent slash bar under hero words */}
                    {hasUnderlineSlash && (
                      <span
                        aria-hidden="true"
                        style={{
                          position: 'absolute',
                          left: 0,
                          right: 0,
                          bottom: '-0.06em',
                          height: fullScreen ? 6 : 4,
                          borderRadius: 999,
                          background: `linear-gradient(90deg, ${pal.core}, #ffffff)`,
                          boxShadow: `0 0 16px rgba(${accentRgb}, 0.9)`,
                          transformOrigin: 'left center',
                          animation: isCurrent ? 'kpSlashGrow 180ms cubic-bezier(0.22, 1, 0.36, 1) both' : 'none',
                        }}
                      />
                    )}
                  </span>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
};
