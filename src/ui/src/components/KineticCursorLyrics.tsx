import React, { useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import type { LyricsLine, LyricsPayload, LyricsWordMode } from '../types/aura';
import { computeCoverColorHarmony, type CoverColorHarmony } from '../utils/colorHarmony';
import { findActiveLyricIndex, getFallbackLineWords, getInstrumentalBreakState } from '../utils/lyricsSync';

interface KineticCursorLyricsProps {
  lyrics: LyricsPayload | null;
  positionMs: number;
  wordMode: LyricsWordMode;
  sizeScale: number;
  accentHex: string;
  accentRgb: string;
  trackTitle: string;
  paused?: boolean;
  ecoFps?: boolean;
  fullScreen?: boolean;
  canSeek?: boolean;
  onSeek?: (ms: number) => void;
}

function pickHarmonicWordColor(
  word: string,
  wordIdx: number,
  lineIdx: number,
  isLast: boolean,
  pal: ReturnType<typeof computeCoverColorHarmony>
): string {
  const bare = word.replace(/[^\p{L}\p{N}]+/gu, '');
  if (bare.length <= 2 && !isLast) return pal.pastel;
  if (isLast && bare.length >= 4) return pal.core;
  const slot = (wordIdx * 3 + lineIdx * 5) % 8;
  if (slot === 0) return pal.core;
  if (slot === 2 || slot === 6) return pal.warmShift;
  if (slot === 4) return pal.coolShift;
  if (slot === 5) return pal.pastel;
  return pal.pureWhite;
}

interface TypedSegment {
  text: string;
  color: string;
  isTyping: boolean;
}

function buildFastTypedWords(
  line: LyricsLine,
  lineIdx: number,
  positionMs: number,
  nextLineTimeMs: number | undefined,
  wordMode: LyricsWordMode,
  pal: CoverColorHarmony
): { segments: TypedSegment[]; done: boolean; avgWordDur: number } {
  const words = getFallbackLineWords(line, nextLineTimeMs);
  if (words.length === 0) return { segments: [], done: true, avgWordDur: 320 };

  let sumDur = 0;
  for (let i = 0; i < words.length; i++) {
    const raw = Math.max(45, words[i].endMs - words[i].timeMs);
    const nxt = i + 1 < words.length ? words[i + 1].timeMs - words[i].timeMs : raw;
    sumDur += nxt > 35 ? Math.min(raw, nxt) : raw;
  }
  const avgWordDur = sumDur / words.length;

  if (wordMode === 'line') {
    return {
      segments: words.map((w, i) => ({
        text: w.text,
        color: pickHarmonicWordColor(w.text, i, lineIdx, i === words.length - 1, pal),
        isTyping: false,
      })),
      done: true,
      avgWordDur,
    };
  }

  const out: TypedSegment[] = [];
  let allDone = true;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (positionMs < w.timeMs) {
      allDone = false;
      break;
    }

    const isLast = i === words.length - 1;
    const rawDur = Math.max(40, w.endMs - w.timeMs);
    const nextStart = !isLast ? words[i + 1].timeMs : nextLineTimeMs;

    let dur = rawDur;
    if (!isLast && typeof nextStart === 'number' && nextStart > w.timeMs + 30) {
      // Strictly finish inside [w.timeMs, nextWord.timeMs] (88% of fast spans so full word pops BEFORE next word!)
      const gap = nextStart - w.timeMs;
      dur = Math.min(rawDur, gap < 220 ? gap * 0.84 : gap * 0.94);
    } else if (isLast) {
      // Strictly cap last word against nextLineTimeMs with breathing margin so final letters glow cleanly BEFORE next line!
      const hasNext = typeof nextStart === 'number' && Number.isFinite(nextStart);
      const headroom = hasNext ? Math.max(30, nextStart - w.timeMs - 45) : Math.max(rawDur, 360);
      const minPleasant = Math.min(250, Math.max(125, w.text.length * 26));
      dur = Math.min(headroom, Math.max(rawDur * 0.86, Math.min(minPleasant, headroom)));
    }
    dur = Math.max(26, dur);

    const col = pickHarmonicWordColor(w.text, i, lineIdx, isLast, pal);
    const finishNearNext =
      isLast && typeof nextStart === 'number' && Number.isFinite(nextStart) && positionMs >= nextStart - 56;
    if (wordMode === 'word' || finishNearNext || positionMs >= w.timeMs + dur) {
      out.push({ text: w.text, color: col, isTyping: false });
      continue;
    }

    // Front-loaded snappy typing curve (pow 0.72) so every letter arrives crisply ON BEAT even on fast rap!
    const rawP = Math.max(0, Math.min(1, (positionMs - w.timeMs) / dur));
    const snappy = Math.pow(rawP, 0.72);
    const charCount = Math.max(1, Math.min(w.text.length, Math.ceil(snappy * w.text.length)));
    out.push({
      text: w.text.slice(0, charCount),
      color: col,
      isTyping: true,
    });
    allDone = false;
    break;
  }

  return { segments: out, done: allDone, avgWordDur };
}

/**
 * «Живой курсор» / «Kinetic Cursor»:
 * - Restores the energetic viral 3D cursor-chasing live letter-by-letter typing animation + whip-pan horizontal blur + pause zoom-out!
 * - 100% transparent background, ZERO line numbers, ZERO top clock/track title, ZERO code syntax (`function()`/`.dots`)
 * - Vibrant colored words harmonized strictly inside your chosen accent / album cover color family
 * - High-speed adaptive spring camera + front-loaded typing math so fast rap tracks NEVER lag behind
 * - Full-Screen (`100vw × 100vh`) & desktop widget support (`pointer-events: none` in full-screen!)
 */
export const KineticCursorLyrics: React.FC<KineticCursorLyricsProps> = ({
  lyrics,
  positionMs,
  wordMode,
  sizeScale,
  accentHex,
  accentRgb,
  trackTitle,
  paused = false,
  ecoFps = false,
  fullScreen = false,
  canSeek = false,
  onSeek,
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const filterId = `kc-whip-${uid}`;

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const cursorRef = useRef<HTMLSpanElement | null>(null);
  const activeRowRef = useRef<HTMLDivElement | null>(null);
  const blurNodeRef = useRef<SVGFEGaussianBlurElement | null>(null);
  const lastBlurAttrRef = useRef<string>('0 0');
  const vpSizeRef = useRef({ w: fullScreen ? window.innerWidth : 590, h: fullScreen ? window.innerHeight : 256 });
  const measuredCursorRef = useRef<{ valid: boolean; rowLeft: number; curX: number; curY: number; rowW: number }>({
    valid: false,
    rowLeft: 0,
    curX: 0,
    curY: 0,
    rowW: 0,
  });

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

  const breakState = getInstrumentalBreakState(lines, activeIdx, positionMs, 1500, 4200, 1150, 3200);
  const isBeforeIntro = isSynced && activeIdx < 0 && lines.length > 0;
  const msUntilFirstLine = isBeforeIntro ? lines[0].timeMs - positionMs : 0;
  const showPreIntroCue = isBeforeIntro && msUntilFirstLine <= 1600;
  const gapAfterCurrent = currentLine && nextLine ? nextLine.timeMs - currentLine.endMs : 9999;
  const timeSinceCurrentEnd = currentLine ? positionMs - currentLine.endMs : 0;
  const msUntilNextLine = currentLine && nextLine ? nextLine.timeMs - positionMs : 99999;

  const activeBuilt = useMemo(() => {
    if (!currentLine) return { segments: [], done: true, avgWordDur: 320 };
    return buildFastTypedWords(currentLine, activeIdx, positionMs, nextLine?.timeMs, wordMode, pal);
  }, [currentLine, activeIdx, positionMs, nextLine?.timeMs, wordMode, pal]);

  // Smooth cinematic stage opacity — NEVER wipes lyrics to swap in a jarring lone `♪` note!
  const isLingeringBreak = isSynced && activeIdx >= 0 && (breakState.isLongBreak || breakState.isOutroSilence);
  const isDeepBreakFade =
    isLingeringBreak &&
    (breakState.isOutroSilence
      ? timeSinceCurrentEnd > 4200
      : timeSinceCurrentEnd > 7500 && msUntilNextLine > 1200);
  const stageOpacity = !isSynced
    ? 0
    : isBeforeIntro
      ? (showPreIntroCue ? 0.65 : 0)
      : isDeepBreakFade
        ? 0
        : isLingeringBreak
          ? 0.36
          : 1;

  const isZoomedOutPause =
    !isSynced ||
    isBeforeIntro ||
    isLingeringBreak ||
    wordMode === 'line' ||
    (currentLine !== null && activeBuilt.done && timeSinceCurrentEnd > 240 && gapAfterCurrent >= 950);

  // Measure cursor & active row ONLY when typed text / line changes (eliminates forced sync reflow every rAF!)
  const typedLenSig = activeBuilt.segments.reduce((acc, s) => acc + s.text.length + 1, 0);
  useLayoutEffect(() => {
    const curEl = cursorRef.current;
    const rowEl = activeRowRef.current;
    if (curEl && rowEl) {
      const rowLeft = rowEl.offsetLeft;
      const curX = rowLeft + curEl.offsetLeft;
      const curY = rowEl.offsetTop + rowEl.offsetHeight * 0.5;
      const rowW = Math.max(rowEl.scrollWidth, curX + 24);
      measuredCursorRef.current = { valid: true, rowLeft, curX, curY, rowW };
    } else {
      measuredCursorRef.current.valid = false;
    }
  }, [activeIdx, typedLenSig, showPreIntroCue, sizeScale, fullScreen]);

  // Cache viewport size via ResizeObserver (no per-frame clientWidth/clientHeight reads)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const update = () => {
      vpSizeRef.current = {
        w: vp.clientWidth || (fullScreen ? window.innerWidth : 590),
        h: vp.clientHeight || (fullScreen ? window.innerHeight : 256),
      };
    };
    update();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(vp);
    return () => ro?.disconnect();
  }, [fullScreen, isSynced]);

  const camIntentRef = useRef({
    zoomedOut: true,
    activeIdx: -1,
    avgWordDur: 320,
    fullScreen: false,
    allowBlur: true,
  });
  camIntentRef.current = {
    zoomedOut: isZoomedOutPause,
    activeIdx,
    avgWordDur: activeBuilt.avgWordDur,
    fullScreen,
    allowBlur: !ecoFps,
  };

  const camStateRef = useRef({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    scale: 1.0,
    vs: 0,
    rotY: -4,
    rotX: 3,
    blurX: 0,
    prevLineIdx: -1,
    initialized: false,
    lastTs: 0,
  });

  // Reset camera anchor cleanly when switching tracks so line 0 opens centered without whipping from line 50
  useEffect(() => {
    const st = camStateRef.current;
    st.initialized = false;
    st.vx = 0;
    st.vy = 0;
    st.vs = 0;
    st.blurX = 0;
    st.prevLineIdx = -1;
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

      const stage = stageRef.current;
      if (!stage) {
        scheduleNext();
        return;
      }

      const st = camStateRef.current;
      const dt = st.lastTs > 0 ? Math.min(0.055, Math.max(0.004, (now - st.lastTs) / 1000)) : 0.016;
      st.lastTs = now;

      const intent = camIntentRef.current;
      const vpW = vpSizeRef.current.w;
      const vpH = vpSizeRef.current.h;
      const isFast = intent.avgWordDur < 210;

      let targetX = vpW * 0.14;
      let targetY = vpH * 0.50;
      let targetScale = intent.zoomedOut ? 0.88 : (intent.fullScreen ? 1.28 : 1.24);

      const mc = measuredCursorRef.current;
      if (mc.valid) {
        if (intent.zoomedOut) {
          const maxFit = vpW * (intent.fullScreen ? 0.78 : 0.84);
          const fitScale = mc.rowW > maxFit ? Math.max(0.56, maxFit / mc.rowW) : 0.96;
          targetScale = Math.min(0.98, fitScale);
          const midX = mc.rowLeft + mc.rowW * 0.5;
          targetX = vpW * 0.5 - midX * targetScale;
          targetY = vpH * 0.54 - mc.curY * targetScale;
        } else {
          const leadPad = isFast ? (intent.fullScreen ? 110 : 52) : (intent.fullScreen ? 40 : 18);
          const focusAnchorX = vpW * (isFast ? 0.56 : 0.62);
          const rawPanX = focusAnchorX - (mc.curX + leadPad) * targetScale;
          const maxLeftPad = vpW * (intent.fullScreen ? 0.20 : 0.14);
          targetX = Math.min(maxLeftPad, rawPanX);
          targetY = vpH * 0.56 - mc.curY * targetScale;
        }
      } else {
        targetX = vpW * 0.12;
        targetY = vpH * 0.45;
        targetScale = 1.0;
      }

      if (!st.initialized) {
        st.x = targetX;
        st.y = targetY;
        st.scale = targetScale;
        st.prevLineIdx = intent.activeIdx;
        st.initialized = true;
      }

      if (intent.activeIdx !== st.prevLineIdx && intent.activeIdx >= 0) {
        const jumpDist = Math.abs(targetX - st.x);
        if (intent.allowBlur && jumpDist > 75) {
          st.blurX = Math.min(12.5, st.blurX + jumpDist * 0.03);
        }
        st.prevLineIdx = intent.activeIdx;
      }

      const stiffness = intent.zoomedOut ? 56 : isFast ? 225 : 135;
      const damping = 2.0 * Math.sqrt(stiffness) * 0.92;
      const kScale = 44;
      const cScale = 2.0 * Math.sqrt(kScale) * 0.94;

      st.vx += ((targetX - st.x) * stiffness - st.vx * damping) * dt;
      st.vy += ((targetY - st.y) * (stiffness * 0.9) - st.vy * damping) * dt;
      st.vs += ((targetScale - st.scale) * kScale - st.vs * cScale) * dt;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      st.scale += st.vs * dt;

      const breathY = Math.sin(now * 0.00085) * 2.0;
      const breathX = Math.cos(now * 0.00068) * 1.3;
      const velTiltY = Math.max(-7.5, Math.min(7.5, -st.vx * 0.0068));
      const baseTiltY = intent.zoomedOut ? -2.2 : -4.8;
      const baseTiltX = intent.zoomedOut ? 1.8 : 3.2;
      st.rotY += (baseTiltY + breathY + velTiltY - st.rotY) * Math.min(1, dt * 9);
      st.rotX += (baseTiltX + breathX - st.rotX) * Math.min(1, dt * 7);

      const speedBlur = intent.allowBlur && Math.abs(st.vx) > 420 ? Math.min(11.5, (Math.abs(st.vx) - 420) * 0.01) : 0;
      st.blurX = intent.allowBlur ? Math.max(speedBlur, st.blurX * Math.exp(-dt * 20)) : 0;
      if (st.blurX < 0.3) st.blurX = 0;

      const nextBlurAttr = st.blurX > 0 ? `${st.blurX.toFixed(1)} 0` : '0 0';
      if (blurNodeRef.current && nextBlurAttr !== lastBlurAttrRef.current) {
        lastBlurAttrRef.current = nextBlurAttr;
        blurNodeRef.current.setAttribute('stdDeviation', nextBlurAttr);
      }

      stage.style.transform = `translate3d(${st.x.toFixed(1)}px, ${st.y.toFixed(1)}px, 0) scale(${st.scale.toFixed(4)}) rotateX(${st.rotX.toFixed(2)}deg) rotateY(${st.rotY.toFixed(2)}deg)`;
      const wantFilter = st.blurX > 0 ? `url(#${filterId})` : 'none';
      if (stage.style.filter !== wantFilter) stage.style.filter = wantFilter;

      scheduleNext();
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      disposed = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
    };
  }, [filterId, paused, ecoFps]);

  if (!trackTitle && !lyrics?.found) return null;

  const fontBody = "var(--font-display), 'Inter', system-ui, sans-serif";
  const maxVisible = 4;
  const startIdx = Math.max(0, activeIdx - (maxVisible - 1));
  const visibleSlice = activeIdx >= 0 ? lines.slice(startIdx, activeIdx + 1) : [];

  // Alternate between iconic glowing rounded block cursor & sleek radiant beam cursor (zero code tag!)
  const useAltCursor = activeIdx >= 0 && activeIdx % 2 === 1;
  const activeCursorCol = useAltCursor ? pal.cursorAlt : pal.cursorPrimary;

  const activeFontSize = fullScreen
    ? Math.round(Math.min(72, Math.max(36, window.innerWidth * 0.036)) * sizeScale)
    : Math.round(29 * sizeScale);
  const pastFontSize = Math.round(activeFontSize * 0.82);

  const containerStyle: React.CSSProperties = fullScreen
    ? {
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 12,
        overflow: 'hidden',
        background: 'transparent',
        perspective: '1150px',
        perspectiveOrigin: '50% 50%',
        pointerEvents: 'none',
        userSelect: 'none',
        WebkitMaskImage:
          'linear-gradient(90deg, transparent 0%, #000 6%, #000 94%, transparent 100%)',
        maskImage:
          'linear-gradient(90deg, transparent 0%, #000 6%, #000 94%, transparent 100%)',
      }
    : {
        position: 'relative',
        width: Math.round(620 * Math.max(0.84, Math.min(1.24, sizeScale))),
        height: Math.round(256 * Math.max(0.84, Math.min(1.24, sizeScale))),
        overflow: 'hidden',
        background: 'transparent',
        perspective: '1050px',
        perspectiveOrigin: '50% 50%',
        pointerEvents: canSeek ? 'auto' : 'none',
        userSelect: 'none',
        WebkitMaskImage:
          'linear-gradient(90deg, transparent 0%, #000 6%, #000 93%, transparent 100%)',
        maskImage:
          'linear-gradient(90deg, transparent 0%, #000 6%, #000 93%, transparent 100%)',
      };

  return (
    <div ref={viewportRef} style={containerStyle}>
      {/* SVG directional horizontal motion-blur filter for whip-pan streaks */}
      <svg width="0" height="0" style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden="true">
        <defs>
          <filter id={filterId} x="-15%" y="-5%" width="130%" height="110%">
            <feGaussianBlur ref={blurNodeRef} in="SourceGraphic" stdDeviation="0 0" />
          </filter>
        </defs>
      </svg>

      {/* 100% Transparent 3D Spring Camera Stage (smooth opacity fade on breaks — ZERO jarring ♪ swap!) */}
      <div
        ref={stageRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          transformOrigin: '0 0',
          willChange: 'transform, opacity',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-start',
          gap: fullScreen ? Math.round(20 * sizeScale) : Math.round(11 * sizeScale),
          padding: '16px 20px',
          background: 'transparent',
          opacity: stageOpacity,
          transition: stageOpacity === 1
            ? 'opacity 0.36s cubic-bezier(0.22, 1, 0.36, 1)'
            : 'opacity 0.82s cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {/* Subtle pre-intro cursor + whisper preview only inside the last 1.6s before line 0 */}
        {isSynced && showPreIntroCue && nextLine && (
          <div
            ref={activeRowRef}
            style={{
              position: 'relative',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 14,
              whiteSpace: 'nowrap',
              padding: '4px 0',
              background: 'transparent',
            }}
          >
            <span
              ref={cursorRef}
              className="code-cursor"
              style={{
                display: 'inline-block',
                width: Math.max(9, Math.round(activeFontSize * 0.28)),
                height: Math.round(activeFontSize * 0.98),
                borderRadius: 4,
                background: pal.cursorPrimary,
                boxShadow: `0 0 18px ${pal.cursorPrimary}, 0 0 34px rgba(${accentRgb}, 0.72)`,
              }}
            />
            <span
              style={{
                fontFamily: fontBody,
                fontSize: Math.round(pastFontSize * 0.88),
                fontWeight: 600,
                color: 'rgba(255, 255, 255, 0.28)',
                textShadow: '0 3px 12px rgba(0,0,0,0.75)',
              }}
            >
              {nextLine.text}
            </span>
          </div>
        )}

        {/* Synced pure-word cover-harmonized colorful rows — stay mounted & breathe gently during breaks! */}
        {isSynced &&
          visibleSlice.map((line, offset) => {
            const realIdx = startIdx + offset;
            const isCurrent = realIdx === activeIdx;
            const age = activeIdx - realIdx;
            const rowOpacity = isCurrent ? 1 : age === 1 ? 0.56 : age === 2 ? 0.30 : 0.14;
            const nxtStart = realIdx + 1 < lines.length ? lines[realIdx + 1].timeMs : undefined;

            const built = isCurrent
              ? activeBuilt
              : buildFastTypedWords(line, realIdx, Number.MAX_SAFE_INTEGER, nxtStart, 'line', pal);

            return (
              <div
                key={realIdx}
                ref={isCurrent ? activeRowRef : null}
                onClick={() => !fullScreen && canSeek && onSeek?.(line.timeMs)}
                style={{
                  position: 'relative',
                  display: 'inline-flex',
                  alignItems: 'center',
                  whiteSpace: 'nowrap',
                  opacity: rowOpacity,
                  cursor: !fullScreen && canSeek ? 'pointer' : 'default',
                  padding: '2px 0',
                  background: 'transparent',
                  transition: 'opacity 0.35s ease',
                }}
              >
                <div
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    fontFamily: fontBody,
                    fontSize: isCurrent ? activeFontSize : pastFontSize,
                    fontWeight: isCurrent ? 800 : 700,
                    letterSpacing: '-0.022em',
                    lineHeight: 1.18,
                  }}
                >
                  {built.segments.map((seg, wi) => (
                    <span
                      key={wi}
                      style={{
                        color: seg.color,
                        marginRight: wi + 1 < built.segments.length ? '0.28em' : 0,
                        textShadow: seg.isTyping
                          ? `0 0 22px ${seg.color}, 0 0 14px rgba(${accentRgb}, 0.72), 0 4px 16px rgba(0,0,0,0.92)`
                          : isCurrent
                            ? `0 0 14px rgba(${accentRgb}, 0.32), 0 4px 16px rgba(0,0,0,0.88)`
                            : '0 3px 12px rgba(0,0,0,0.78)',
                      }}
                    >
                      {seg.text}
                    </span>
                  ))}

                  {/* Iconic glowing block / beam cursor right at the live typing tip (blinks softly during pauses) */}
                  {isCurrent && (
                    <span
                      ref={cursorRef}
                      className={isLingeringBreak || (activeBuilt.done && timeSinceCurrentEnd > 450) ? 'code-cursor' : undefined}
                      style={{
                        display: 'inline-block',
                        width: useAltCursor
                          ? Math.max(4, Math.round(activeFontSize * 0.13))
                          : Math.max(9, Math.round(activeFontSize * 0.32)),
                        height: Math.round(activeFontSize * 1.04),
                        marginLeft: built.segments.length > 0 ? Math.max(5, Math.round(activeFontSize * 0.16)) : 0,
                        borderRadius: useAltCursor ? 999 : 4,
                        background: activeCursorCol,
                        boxShadow: `0 0 18px ${activeCursorCol}, 0 0 36px rgba(${accentRgb}, 0.78)`,
                        verticalAlign: 'middle',
                        flexShrink: 0,
                      }}
                    />
                  )}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
};
