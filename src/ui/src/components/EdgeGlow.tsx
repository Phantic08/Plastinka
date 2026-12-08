import React, { useEffect, useRef } from 'react';
import type { AudioSpectrum, BgEffect, EdgeGlowStyle } from '../types/aura';
import { hexToRgbString } from '../utils/colorExtract';

interface EdgeGlowProps {
  enabled: boolean;
  styleMode: EdgeGlowStyle;
  intensity: number; // Strictly brightness / opacity (0.2..1.5)
  thickness: number; // Strictly wave depth / line width / glow radius (0.4..1.8)
  sensitivity: number;
  bgEffect: BgEffect;
  ecoFps: boolean;
  accentRgb: string;
  secondaryHex: string;
  spectrumRef: React.MutableRefObject<AudioSpectrum>;
  audioWakeRef: React.MutableRefObject<Set<() => void>>;
  paused: boolean;
}

interface DustMote {
  x: number;
  y: number;
  vy: number;
  vx: number;
  r: number;
  alpha: number;
}

interface StarPoint {
  x: number;
  y: number;
  r: number;
  phase: number;
  speed: number;
  tinted: boolean;
}

interface ShootingStar {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  active: boolean;
}

interface RainStreak {
  x: number;
  y: number;
  len: number;
  speed: number;
  alpha: number;
  width: number;
  depth: number;
}

interface RainBead {
  x: number;
  y: number;
  r: number;
  vy: number;
  alpha: number;
}

interface MeshCloud {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  fx: number;
  fy: number;
  px: number;
  py: number;
  rad: number;
  useSec: boolean;
}

interface BeatShockwave {
  progress: number;
  strength: number;
  useSec: boolean;
  active: boolean;
}

function parseRgbTuple(rgb: string): [number, number, number] {
  const parts = rgb.split(',').map((s) => Number(s.trim()));
  if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
    return [parts[0], parts[1], parts[2]];
  }
  return [255, 107, 53];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `${r}, ${g}, ${bl}`;
}

/**
 * Audio-Locked Full-Screen Edge Glow & Animated Background Atmosphere Engine (v7):
 * - Brightness (`intensity`) and Width/Size (`thickness`) are 100% independent!
 * - `snake` hugs the exact 0..w, 0..h screen perimeter including all 4 corners (ZERO corner gaps!).
 * - 5 Refined Background Atmospheres: `dust`, `stars`, `rain` (glass rain + glowing beads),
 *   `orbs` (Apple silk mesh light clouds), `waves` (flowing silk sound ribbons).
 */
export const EdgeGlow: React.FC<EdgeGlowProps> = ({
  enabled,
  styleMode,
  intensity,
  thickness,
  sensitivity,
  bgEffect,
  ecoFps,
  accentRgb,
  secondaryHex,
  spectrumRef,
  audioWakeRef,
  paused,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const accentRgbRef = useRef(accentRgb);
  const secRgbRef = useRef(hexToRgbString(secondaryHex));
  const accTupRef = useRef<[number, number, number]>(parseRgbTuple(accentRgb));
  const secTupRef = useRef<[number, number, number]>(parseRgbTuple(secRgbRef.current));
  const intensityRef = useRef(intensity);
  const thicknessRef = useRef(thickness);
  const sensitivityRef = useRef(sensitivity);
  if (accentRgbRef.current !== accentRgb) {
    accentRgbRef.current = accentRgb;
    accTupRef.current = parseRgbTuple(accentRgb);
  }
  const nextSec = hexToRgbString(secondaryHex);
  if (secRgbRef.current !== nextSec) {
    secRgbRef.current = nextSec;
    secTupRef.current = parseRgbTuple(nextSec);
  }
  intensityRef.current = intensity;
  thicknessRef.current = thickness;
  sensitivityRef.current = sensitivity;

  const normBg: 'none' | 'dust' | 'stars' | 'rain' | 'orbs' | 'waves' =
    bgEffect === 'grid' ? 'waves' : bgEffect;
  const hasBgFx = normBg !== 'none';

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    if ((!enabled && !hasBgFx) || paused) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }

    const mode: 'snake' | 'contour' | 'aurora' | 'ripple' | 'ambilight' | 'corners' =
      styleMode === 'snake' || styleMode === 'horizon' || styleMode === 'edge-bars'
        ? 'snake'
        : styleMode === 'contour' || styleMode === 'combo'
          ? 'contour'
          : styleMode === 'aurora'
            ? 'aurora'
            : styleMode === 'ripple'
              ? 'ripple'
              : styleMode === 'corners' || styleMode === 'beat-pump'
                ? 'corners'
                : 'ambilight';

    const isSnakeActive = enabled && mode === 'snake';
    const needsCrisp =
      isSnakeActive ||
      (enabled && mode === 'contour') ||
      normBg === 'rain' ||
      normBg === 'stars' ||
      normBg === 'waves';
    const scaleFactor = isSnakeActive
      ? ecoFps ? 0.44 : 0.62
      : ecoFps ? (needsCrisp ? 0.36 : 0.28) : (needsCrisp ? 0.48 : 0.34);
    const maxCanvasW = isSnakeActive
      ? ecoFps ? 760 : 1200
      : ecoFps ? 600 : 880;

    let w = 480;
    let h = 270;

    const resize = () => {
      const vw = Math.max(320, window.innerWidth);
      const vh = Math.max(200, window.innerHeight);
      const targetW = Math.min(maxCanvasW, Math.max(260, Math.floor(vw * scaleFactor)));
      w = targetW;
      h = Math.max(150, Math.round(targetW * (vh / vw)));
      canvas.width = w;
      canvas.height = h;
    };
    resize();
    window.addEventListener('resize', resize);

    const motes: DustMote[] = Array.from({ length: 22 }, () => ({
      x: Math.random(),
      y: Math.random(),
      vy: 0.00022 + Math.random() * 0.00042,
      vx: (Math.random() - 0.5) * 0.00016,
      r: 0.65 + Math.random() * 1.25,
      alpha: 0.14 + Math.random() * 0.36,
    }));

    const stars: StarPoint[] = Array.from({ length: 54 }, () => ({
      x: Math.random(),
      y: Math.random() * 0.88,
      r: 0.45 + Math.random() * 1.15,
      phase: Math.random() * Math.PI * 2,
      speed: 1.1 + Math.random() * 2.4,
      tinted: Math.random() > 0.72,
    }));

    const meteor: ShootingStar = { x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 0.6, active: false };
    let lastMeteorMs = 0;

    // Refined atmospheric rain (multi-depth soft gradient streaks + slow glass bokeh droplets)
    const rainStreaks: RainStreak[] = Array.from({ length: 34 }, () => {
      const depth = 0.45 + Math.random() * 0.55;
      return {
        x: Math.random() * 1.15,
        y: Math.random(),
        len: (0.045 + Math.random() * 0.065) * depth,
        speed: (0.42 + Math.random() * 0.36) * depth,
        alpha: (0.10 + Math.random() * 0.22) * depth,
        width: 0.75 + depth * 0.75,
        depth,
      };
    });

    const rainBeads: RainBead[] = Array.from({ length: 12 }, () => ({
      x: Math.random(),
      y: Math.random(),
      r: 2.2 + Math.random() * 4.5,
      vy: 0.008 + Math.random() * 0.018,
      alpha: 0.07 + Math.random() * 0.12,
    }));

    // Apple-style giant slow organic mesh light clouds
    const meshClouds: MeshCloud[] = [
      { cx: 0.25, cy: 0.32, rx: 0.16, ry: 0.14, fx: 0.21, fy: 0.15, px: 0.0, py: 1.2, rad: 0.46, useSec: false },
      { cx: 0.74, cy: 0.66, rx: 0.18, ry: 0.15, fx: 0.17, fy: 0.23, px: 2.4, py: 0.5, rad: 0.48, useSec: true },
      { cx: 0.62, cy: 0.24, rx: 0.15, ry: 0.13, fx: 0.25, fy: 0.18, px: 4.1, py: 3.1, rad: 0.40, useSec: false },
      { cx: 0.28, cy: 0.76, rx: 0.14, ry: 0.14, fx: 0.19, fy: 0.22, px: 1.3, py: 4.7, rad: 0.42, useSec: true },
    ];

    const ripples: BeatShockwave[] = Array.from({ length: 6 }, () => ({
      progress: 0,
      strength: 0,
      useSec: false,
      active: false,
    }));

    let rafId = 0;
    let timerId = 0;
    let running = false;
    let disposed = false;
    let lastDrawMs = 0;
    let prevFrameNow = performance.now();
    let liveBeat = 0;
    let prevRawBeat = 0;
    let liveBass = 0;
    let liveMid = 0;
    let liveTreble = 0;

    let contourPhase = 0;
    let snakeHead = 0.12;
    let snakeBoost = 0;
    let auroraTime = 0;
    let lastRippleMs = 0;
    let rippleFlip = false;
    let centerKickGlow = 0;
    let bgTime = 0;

    const contourCurve = new Float32Array(96);
    const snakeN = 145;
    const snakeX = new Float32Array(snakeN);
    const snakeY = new Float32Array(snakeN);
    const contourX = new Float32Array(96);
    const contourY = new Float32Array(96);
    const whiteTup: [number, number, number] = [255, 255, 255];
    const activeFrameInterval = ecoFps ? 40 : 18; // ~25 FPS eco/secondary, ~55 FPS primary
    const idleFrameInterval = isSnakeActive ? (ecoFps ? 42 : 26) : 95; // keep neon snake gliding smoothly even in silence!

    const scheduleNext = (delayMs: number) => {
      if (disposed) return;
      if (delayMs >= 32) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!disposed) rafId = requestAnimationFrame(draw);
        }, delayMs - 8);
      } else {
        rafId = requestAnimationFrame(draw);
      }
    };

    const drawRadialSpot = (cx: number, cy: number, r: number, rgb: string, alpha: number) => {
      if (alpha < 0.005 || r <= 1) return;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
      g.addColorStop(0.45, `rgba(${rgb}, ${(alpha * 0.42).toFixed(3)})`);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    };

    // True arc-length clockwise rounded-rectangle perimeter sampler (C¹-smooth 90° arcs — zero corner kinks or folds!)
    const writeRoundedBorderPoint = (outIdx: number, uRaw: number, inset: number, cr: number) => {
      const u = ((uRaw % 1) + 1) % 1;
      const r = Math.max(0, Math.min(cr, (w - inset * 2) * 0.45, (h - inset * 2) * 0.45));
      const sw = Math.max(0, w - inset * 2 - r * 2);
      const sh = Math.max(0, h - inset * 2 - r * 2);
      const arc = Math.PI * 0.5 * r;
      const perim = 2 * (sw + sh) + 4 * arc;
      if (perim <= 0.001) {
        snakeX[outIdx] = inset;
        snakeY[outIdx] = inset;
        return;
      }
      let d = u * perim;
      if (d < sw) {
        snakeX[outIdx] = inset + r + d;
        snakeY[outIdx] = inset;
        return;
      }
      d -= sw;
      if (d < arc) {
        const a = -Math.PI * 0.5 + (r > 0 ? d / r : 0);
        snakeX[outIdx] = w - inset - r + Math.cos(a) * r;
        snakeY[outIdx] = inset + r + Math.sin(a) * r;
        return;
      }
      d -= arc;
      if (d < sh) {
        snakeX[outIdx] = w - inset;
        snakeY[outIdx] = inset + r + d;
        return;
      }
      d -= sh;
      if (d < arc) {
        const a = r > 0 ? d / r : 0;
        snakeX[outIdx] = w - inset - r + Math.cos(a) * r;
        snakeY[outIdx] = h - inset - r + Math.sin(a) * r;
        return;
      }
      d -= arc;
      if (d < sw) {
        snakeX[outIdx] = w - inset - r - d;
        snakeY[outIdx] = h - inset;
        return;
      }
      d -= sw;
      if (d < arc) {
        const a = Math.PI * 0.5 + (r > 0 ? d / r : 0);
        snakeX[outIdx] = inset + r + Math.cos(a) * r;
        snakeY[outIdx] = h - inset - r + Math.sin(a) * r;
        return;
      }
      d -= arc;
      if (d < sh) {
        snakeX[outIdx] = inset;
        snakeY[outIdx] = h - inset - r - d;
        return;
      }
      d -= sh;
      const a = Math.PI + (r > 0 ? d / r : 0);
      snakeX[outIdx] = inset + r + Math.cos(a) * r;
      snakeY[outIdx] = inset + r + Math.sin(a) * r;
    };

    const traceRoundedFrame = (inset: number, cr: number) => {
      const r = Math.max(0, Math.min(cr, (w - inset * 2) * 0.45, (h - inset * 2) * 0.45));
      const x0 = inset;
      const y0 = inset;
      const x1 = w - inset;
      const y1 = h - inset;
      ctx.beginPath();
      ctx.moveTo(x0 + r, y0);
      ctx.lineTo(x1 - r, y0);
      ctx.arcTo(x1, y0, x1, y0 + r, r);
      ctx.lineTo(x1, y1 - r);
      ctx.arcTo(x1, y1, x1 - r, y1, r);
      ctx.lineTo(x0 + r, y1);
      ctx.arcTo(x0, y1, x0, y1 - r, r);
      ctx.lineTo(x0, y0 + r);
      ctx.arcTo(x0, y0, x0 + r, y0, r);
      ctx.closePath();
    };

    const draw = (now: number) => {
      rafId = 0;
      if (disposed) return;
      const spec = spectrumRef.current;
      const isIdleSilent = spec.isSilent && liveBeat === 0 && liveBass === 0 && liveMid === 0;
      const curInterval = isIdleSilent ? idleFrameInterval : activeFrameInterval;
      if (now - lastDrawMs < curInterval - 2) {
        scheduleNext(curInterval);
        return;
      }
      const dt = Math.min(0.11, Math.max(0.004, (now - prevFrameNow) / 1000));
      prevFrameNow = now;
      lastDrawMs = now;
      bgTime += dt;

      const curSens = sensitivityRef.current;
      const tBeat = spec.isSilent ? 0 : Math.min(1.3, (spec.beat || 0) * curSens);
      const tBass = spec.isSilent ? 0 : Math.min(1.2, (spec.bass || 0) * curSens);
      const tMid = spec.isSilent ? 0 : Math.min(1.2, (spec.mid || 0) * curSens);
      const tTreble = spec.isSilent ? 0 : Math.min(1.2, (spec.treble || 0) * curSens);

      const beatOnset = Math.max(0, tBeat - prevRawBeat);
      prevRawBeat = tBeat;

      liveBeat = tBeat > liveBeat ? tBeat : liveBeat + (tBeat - liveBeat) * 0.28;
      liveBass = tBass > liveBass ? liveBass + (tBass - liveBass) * 0.96 : liveBass + (tBass - liveBass) * 0.24;
      liveMid += (tMid - liveMid) * (tMid > liveMid ? 0.92 : 0.26);
      liveTreble += (tTreble - liveTreble) * (tTreble > liveTreble ? 0.92 : 0.28);

      if (liveBeat < 0.005) liveBeat = 0;
      if (liveBass < 0.005) liveBass = 0;
      if (liveMid < 0.005) liveMid = 0;
      if (liveTreble < 0.005) liveTreble = 0;

      ctx.clearRect(0, 0, w, h);
      let anyMotion = liveBeat > 0 || liveBass > 0 || liveMid > 0 || !spec.isSilent;

      const curAccentRgb = accentRgbRef.current;
      const curSecRgb = secRgbRef.current;
      const accTup = accTupRef.current;
      const secTup = secTupRef.current;

      const bright = Math.max(0.15, Math.min(1.6, intensityRef.current));
      const thick = Math.max(0.35, Math.min(1.9, thicknessRef.current));

      // =========================================================================
      // LAYER 1: Refined Background Atmospheres
      // =========================================================================
      if (normBg === 'orbs') {
        // Apple-style Liquid Mesh Light Aura — huge silky slow atmospheric clouds breathing with bass
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        const maxDim = Math.max(w, h);
        const breath = 1 + liveBass * 0.14 + liveBeat * 0.08;
        for (let i = 0; i < meshClouds.length; i++) {
          const c = meshClouds[i];
          const x = (c.cx + Math.sin(bgTime * c.fx + c.px) * c.rx) * w;
          const y = (c.cy + Math.cos(bgTime * c.fy + c.py) * c.ry) * h;
          const r = c.rad * maxDim * breath;
          const a = Math.min(0.22, (0.11 + liveBass * 0.07 + liveBeat * 0.04));
          drawRadialSpot(x, y, r, c.useSec ? curSecRgb : curAccentRgb, a);
        }
        ctx.restore();
        anyMotion = true;
      } else if (normBg === 'stars') {
        const tSec = now * 0.001;
        for (let i = 0; i < stars.length; i++) {
          const st = stars[i];
          const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(tSec * st.speed + st.phase));
          const a = Math.min(0.95, tw * (0.55 + liveTreble * 0.45 + liveBeat * 0.22));
          ctx.fillStyle = st.tinted
            ? `rgba(${curAccentRgb}, ${(a * 0.85).toFixed(3)})`
            : `rgba(255, 255, 255, ${(a * 0.82).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(st.x * w, st.y * h, st.r * (0.9 + tw * 0.25), 0, Math.PI * 2);
          ctx.fill();
        }
        if (!meteor.active && ((beatOnset > 0.12 && now - lastMeteorMs > 4200) || now - lastMeteorMs > 11000)) {
          meteor.active = true;
          meteor.life = 0;
          meteor.maxLife = 0.55 + Math.random() * 0.3;
          meteor.x = (0.15 + Math.random() * 0.7) * w;
          meteor.y = (0.04 + Math.random() * 0.24) * h;
          const dir = Math.random() > 0.5 ? 1 : -1;
          meteor.vx = dir * w * (0.32 + Math.random() * 0.18);
          meteor.vy = h * (0.22 + Math.random() * 0.14);
          lastMeteorMs = now;
        }
        if (meteor.active) {
          meteor.life += dt;
          if (meteor.life >= meteor.maxLife) {
            meteor.active = false;
          } else {
            meteor.x += meteor.vx * dt;
            meteor.y += meteor.vy * dt;
            const p = meteor.life / meteor.maxLife;
            const a = Math.sin(p * Math.PI) * 0.78;
            const tx = meteor.x - meteor.vx * 0.11;
            const ty = meteor.y - meteor.vy * 0.11;
            const g = ctx.createLinearGradient(meteor.x, meteor.y, tx, ty);
            g.addColorStop(0, `rgba(255,255,255,${a.toFixed(3)})`);
            g.addColorStop(0.35, `rgba(${curAccentRgb},${(a * 0.7).toFixed(3)})`);
            g.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.strokeStyle = g;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.moveTo(meteor.x, meteor.y);
            ctx.lineTo(tx, ty);
            ctx.stroke();
          }
        }
        anyMotion = true;
      } else if (normBg === 'rain') {
        // Atmospheric Glass Rain: soft tapered rain streaks + slowly sliding glowing bokeh droplets
        const boost = 1 + liveBass * 0.55 + liveBeat * 0.4;
        ctx.save();
        ctx.lineCap = 'round';
        for (let i = 0; i < rainStreaks.length; i++) {
          const d = rainStreaks[i];
          d.y += d.speed * boost * dt;
          d.x -= d.speed * 0.11 * boost * dt;
          if (d.y > 1.1) {
            d.y = -0.1 - Math.random() * 0.15;
            d.x = Math.random() * 1.15;
          }
          if (d.x < -0.06) d.x += 1.14;

          const x2 = d.x * w;
          const y2 = d.y * h;
          const x1 = x2 + d.len * h * 0.11;
          const y1 = y2 - d.len * h;
          const a = Math.min(0.45, d.alpha * (0.85 + liveBeat * 0.35));

          const rg = ctx.createLinearGradient(x1, y1, x2, y2);
          const col = i % 3 === 0 ? curAccentRgb : '225, 236, 255';
          rg.addColorStop(0, 'rgba(0,0,0,0)');
          rg.addColorStop(0.7, `rgba(${col}, ${(a * 0.45).toFixed(3)})`);
          rg.addColorStop(1, `rgba(${col}, ${a.toFixed(3)})`);

          ctx.strokeStyle = rg;
          ctx.lineWidth = d.width;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
        }

        // Slow defocused raindrop bokeh droplets gliding gently down the dark glass
        for (let i = 0; i < rainBeads.length; i++) {
          const b = rainBeads[i];
          b.y += b.vy * (1 + liveBass * 0.6) * dt;
          if (b.y > 1.06) {
            b.y = -0.05;
            b.x = Math.random();
          }
          const bx = b.x * w;
          const by = b.y * h;
          const ba = b.alpha * (0.8 + liveBeat * 0.55);
          drawRadialSpot(bx, by, b.r * 2.4, i % 2 === 0 ? curAccentRgb : '255,255,255', ba);
          ctx.strokeStyle = `rgba(255, 255, 255, ${(ba * 0.7).toFixed(3)})`;
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          ctx.arc(bx, by, b.r * 0.65, -Math.PI * 0.8, -Math.PI * 0.25);
          ctx.stroke();
        }
        ctx.restore();
        anyMotion = true;
      } else if (normBg === 'waves') {
        // Flowing Silk Sound Ribbons (clean Apple Siri / PS3 XMB style silk light waves)
        const waveTime = bgTime * (0.75 + liveMid * 0.5 + liveBass * 0.35);
        const drawSilkWave = (
          yCenterRatio: number,
          ampRatio: number,
          freq: number,
          speedMul: number,
          phase: number,
          rgb: string,
          alpha: number
        ) => {
          const pts = 36;
          const step = w / (pts - 1);
          const xs = new Float32Array(pts);
          const ys = new Float32Array(pts);
          const amp = h * ampRatio * (0.65 + liveMid * 0.65 + liveBass * 0.45 + liveBeat * 0.35);

          for (let i = 0; i < pts; i++) {
            const t = i / (pts - 1);
            const env = Math.sin(t * Math.PI);
            const yOff =
              Math.sin(t * Math.PI * freq + waveTime * speedMul + phase) * 0.65 +
              Math.cos(t * Math.PI * (freq * 1.7) - waveTime * speedMul * 0.7 + phase) * 0.35;
            xs[i] = i * step;
            ys[i] = h * yCenterRatio + yOff * amp * env;
          }

          ctx.save();
          // Soft translucent veil below the silk curve
          ctx.beginPath();
          ctx.moveTo(xs[0], ys[0]);
          for (let i = 1; i < pts - 1; i++) {
            ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[i + 1]) * 0.5, (ys[i] + ys[i + 1]) * 0.5);
          }
          ctx.lineTo(xs[pts - 1], ys[pts - 1]);
          ctx.lineTo(w, h);
          ctx.lineTo(0, h);
          ctx.closePath();

          const g = ctx.createLinearGradient(0, h * (yCenterRatio - 0.12), 0, h);
          g.addColorStop(0, `rgba(${rgb}, ${(alpha * 0.34).toFixed(3)})`);
          g.addColorStop(0.55, `rgba(${rgb}, ${(alpha * 0.08).toFixed(3)})`);
          g.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = g;
          ctx.fill();

          // Delicate luminous silk spine
          ctx.beginPath();
          ctx.moveTo(xs[0], ys[0]);
          for (let i = 1; i < pts - 1; i++) {
            ctx.quadraticCurveTo(xs[i], ys[i], (xs[i] + xs[i + 1]) * 0.5, (ys[i] + ys[i + 1]) * 0.5);
          }
          ctx.lineTo(xs[pts - 1], ys[pts - 1]);
          // Translucent wide halo stroke replaces expensive Canvas 2D shadowBlur=12!
          const spineAlpha = Math.min(0.62, alpha * (0.9 + liveBeat * 0.45));
          ctx.strokeStyle = `rgba(${rgb}, ${(spineAlpha * 0.22).toFixed(3)})`;
          ctx.lineWidth = 7.0;
          ctx.stroke();
          ctx.strokeStyle = `rgba(${rgb}, ${spineAlpha.toFixed(3)})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.restore();
        };

        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        drawSilkWave(0.70, 0.085, 2.2, 1.0, 0.0, curAccentRgb, 0.42);
        drawSilkWave(0.75, 0.070, 2.8, -0.82, 1.9, curSecRgb, 0.32);
        drawSilkWave(0.80, 0.055, 3.4, 1.25, 3.7, mixRgb(accTup, whiteTup, 0.35), 0.24);
        ctx.restore();
        anyMotion = true;
      } else if (normBg === 'dust') {
        const boost = 1 + liveBeat * 5.0 + liveBass * 1.5;
        for (let i = 0; i < motes.length; i++) {
          const m = motes[i];
          m.y -= m.vy * boost;
          m.x += m.vx;
          if (m.y < -0.02) {
            m.y = 1.02;
            m.x = Math.random();
          }
          if (m.x < 0) m.x = 1;
          if (m.x > 1) m.x = 0;

          const a = Math.min(0.92, m.alpha * (0.65 + liveBeat * 1.2));
          ctx.fillStyle =
            i % 3 === 0 ? `rgba(${curAccentRgb}, ${a.toFixed(2)})` : `rgba(255,255,255,${(a * 0.68).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(m.x * w, m.y * h, m.r * (1 + liveBeat * 0.35), 0, Math.PI * 2);
          ctx.fill();
        }
        anyMotion = true;
      }

      // =========================================================================
      // LAYER 2: Audio-Locked Edge Effects (`bright` = opacity, `thick` = size!)
      // =========================================================================
      if (enabled) {
        if (mode === 'snake') {
          const N = snakeN;
          const minDim = Math.min(w, h);
          const resScale = Math.max(0.55, w / 960);
          const kickImpulse = beatOnset > 0.035 ? beatOnset : 0;

          if (kickImpulse > 0) {
            snakeBoost = Math.min(0.46, snakeBoost + kickImpulse * 0.50);
          }
          snakeBoost *= Math.exp(-4.8 * dt);

          // Always glides smoothly around the rounded screen frame; surges faster on bass & beats
          const baseCruise = spec.isSilent ? 0.072 : 0.105 + liveBass * 0.105;
          const speed = baseCruise + snakeBoost + liveBeat * 0.078;
          snakeHead = (snakeHead + speed * dt) % 1;

          const bodyLen = Math.min(0.68, 0.48 + liveBass * 0.07 + snakeBoost * 0.24);
          const inset = Math.max(2.5, (3.2 + 2.2 * thick) * resScale);
          const cornerR = Math.max(10 * resScale, Math.min(34 * resScale, minDim * 0.038));

          for (let i = 0; i < N; i++) {
            const s = i / (N - 1);
            writeRoundedBorderPoint(i, snakeHead - s * bodyLen, inset, cornerR);
          }

          const glowBright = spec.isSilent
            ? 0.68 * bright
            : Math.min(1.5, (0.76 + liveBass * 0.26 + liveBeat * 0.34 + snakeBoost * 0.52) * bright);
          const coreRgb = mixRgb(accTup, whiteTup, 0.58);

          ctx.save();
          ctx.lineJoin = 'round';

          // Ultra-subtle ambient neon bezel rail framing all 4 smooth rounded corners
          traceRoundedFrame(inset, cornerR);
          ctx.strokeStyle = `rgba(${curAccentRgb}, ${Math.min(0.11, 0.055 * bright).toFixed(3)})`;
          ctx.lineWidth = Math.max(1, 1.3 * thick * resScale);
          ctx.stroke();

          // Monochrome neon runner split into 18 seamless tapered segments (tail -> bright head, zero shadowBlur)
          const buckets = 18;
          const segStep = (N - 1) / buckets;
          ctx.lineCap = 'butt';

          const layers: Array<{ width: number; alpha: number; rgb: string; pow: number }> = [
            { width: 22 * thick * resScale, alpha: 0.095 * glowBright, rgb: curAccentRgb, pow: 1.75 },
            { width: 10.5 * thick * resScale, alpha: 0.24 * glowBright, rgb: curAccentRgb, pow: 1.6 },
            { width: 4.0 * thick * resScale, alpha: 0.76 * glowBright, rgb: curAccentRgb, pow: 1.4 },
            { width: 1.6 * thick * resScale, alpha: 0.98 * glowBright, rgb: coreRgb, pow: 1.15 },
          ];

          for (let l = 0; l < layers.length; l++) {
            const layer = layers[l];
            ctx.lineWidth = Math.max(0.9, layer.width);
            for (let b = buckets - 1; b >= 0; b--) {
              const i0 = Math.floor(b * segStep);
              const i1 = Math.min(N - 1, Math.ceil((b + 1) * segStep));
              const sMid = ((i0 + i1) * 0.5) / (N - 1);
              const fade = Math.pow(Math.max(0, 1 - sMid), layer.pow);
              const a = Math.min(1, layer.alpha * fade);
              if (a < 0.004) continue;
              ctx.beginPath();
              ctx.moveTo(snakeX[i0], snakeY[i0]);
              for (let i = i0 + 1; i <= i1; i++) {
                ctx.lineTo(snakeX[i], snakeY[i]);
              }
              ctx.strokeStyle = `rgba(${layer.rgb}, ${a.toFixed(3)})`;
              ctx.stroke();
            }
          }

          // Smooth rounded comet head flare pulsing on kicks
          const hx = snakeX[0];
          const hy = snakeY[0];
          const headBoost = 1 + liveBeat * 0.35 + snakeBoost * 0.8;
          drawRadialSpot(hx, hy, 18 * thick * resScale * headBoost, curAccentRgb, Math.min(0.62, 0.36 * glowBright));
          drawRadialSpot(hx, hy, 5.5 * thick * resScale * headBoost, coreRgb, Math.min(0.96, 0.85 * glowBright));

          ctx.restore();
          anyMotion = true;
        } else if (mode === 'contour') {
          const N = 96;
          const perim = 2 * (w + h);
          const minDim = Math.min(w, h);
          contourPhase += (2.5 + liveBeat * 8.5 + liveBass * 3.6) * dt;

          for (let i = 0; i < N; i++) {
            const u = i / N;
            const sym = Math.abs(((u * 4) % 2) - 1);
            const bandIdx = Math.min(spec.bands.length - 1, Math.floor(sym * Math.max(1, spec.bands.length * 0.88)));
            const bandVal = spec.isSilent ? 0 : (spec.bands[bandIdx] || 0) * curSens;
            const travel =
              0.52 +
              0.30 * Math.sin(u * Math.PI * 10 - contourPhase) +
              0.18 * Math.cos(u * Math.PI * 16 + contourPhase * 1.45);
            const targetAmp = spec.isSilent
              ? 0
              : (bandVal * 0.72 + liveBass * 0.28 + liveBeat * 0.52) * Math.max(0.25, travel);
            contourCurve[i] += (targetAmp - contourCurve[i]) * (targetAmp > contourCurve[i] ? 0.82 : 0.24);
            if (contourCurve[i] < 0.004) contourCurve[i] = 0;
            else anyMotion = true;
          }

          const writePerimeterPoint = (idx: number, u: number, inset: number) => {
            const d = ((u % 1) + 1) % 1 * perim;
            if (d < w) {
              contourX[idx] = d;
              contourY[idx] = inset * (0.45 + 0.55 * Math.sin((d / w) * Math.PI));
            } else if (d < w + h) {
              const t = (d - w) / h;
              contourX[idx] = w - inset * (0.45 + 0.55 * Math.sin(t * Math.PI));
              contourY[idx] = d - w;
            } else if (d < 2 * w + h) {
              const t = (d - w - h) / w;
              contourX[idx] = w - (d - w - h);
              contourY[idx] = h - inset * (0.45 + 0.55 * Math.sin(t * Math.PI));
            } else {
              const t = (d - 2 * w - h) / h;
              contourX[idx] = inset * (0.45 + 0.55 * Math.sin(t * Math.PI));
              contourY[idx] = h - (d - 2 * w - h);
            }
          };

          const drawContourRibbon = (
            ampScale: number,
            phaseShift: number,
            rgb: string,
            lineWidth: number,
            fillAlpha: number,
            strokeAlpha: number
          ) => {
            const maxDepth = minDim * 0.14 * ampScale * thick;
            const baseInset = minDim * 0.014 * ampScale * thick;

            for (let i = 0; i < N; i++) {
              const u = i / N;
              const waveRipple = 0.78 + 0.22 * Math.sin(u * Math.PI * 12 - contourPhase * 1.15 + phaseShift);
              writePerimeterPoint(i, u, baseInset + contourCurve[i] * maxDepth * waveRipple);
            }

            ctx.save();
            ctx.beginPath();
            ctx.rect(0, 0, w, h);

            const firstMidX = (contourX[N - 1] + contourX[0]) * 0.5;
            const firstMidY = (contourY[N - 1] + contourY[0]) * 0.5;
            ctx.moveTo(firstMidX, firstMidY);
            for (let i = 0; i < N; i++) {
              const ni = (i + 1) % N;
              ctx.quadraticCurveTo(contourX[i], contourY[i], (contourX[i] + contourX[ni]) * 0.5, (contourY[i] + contourY[ni]) * 0.5);
            }
            ctx.closePath();

            const alphaF = Math.min(0.60, fillAlpha * (0.25 + liveBass * 0.45 + liveBeat * 0.45) * bright);
            if (alphaF > 0.008) {
              ctx.fillStyle = `rgba(${rgb}, ${alphaF.toFixed(3)})`;
              ctx.fill('evenodd');
            }

            ctx.beginPath();
            ctx.moveTo(firstMidX, firstMidY);
            for (let i = 0; i < N; i++) {
              const ni = (i + 1) % N;
              ctx.quadraticCurveTo(contourX[i], contourY[i], (contourX[i] + contourX[ni]) * 0.5, (contourY[i] + contourY[ni]) * 0.5);
            }
            ctx.closePath();
            const alphaS = Math.min(0.95, strokeAlpha * (0.22 + liveBass * 0.35 + liveBeat * 0.55) * bright);
            // Wide soft halo stroke replaces shadowBlur=14!
            ctx.strokeStyle = `rgba(${rgb}, ${(alphaS * 0.22).toFixed(3)})`;
            ctx.lineWidth = lineWidth * thick * 5.2;
            ctx.stroke();
            ctx.strokeStyle = `rgba(${rgb}, ${alphaS.toFixed(3)})`;
            ctx.lineWidth = lineWidth * thick;
            ctx.stroke();
            ctx.restore();
          };

          drawContourRibbon(1.0, 0, curAccentRgb, 2.2, 0.34, 0.92);
          drawContourRibbon(0.58, 1.9, curSecRgb, 1.35, 0.16, 0.72);
        } else if (mode === 'aurora') {
          auroraTime += (0.38 + liveMid * 0.75 + liveBeat * 0.95) * dt;
          const energy = spec.isSilent
            ? 0.48 * bright
            : Math.min(1.4, (0.56 + liveMid * 0.36 + liveBass * 0.28 + liveBeat * 0.34) * bright);

          ctx.save();
          ctx.globalCompositeOperation = 'lighter';

          const washH = Math.min(h * 0.72, h * 0.44 * thick);
          const washA = Math.min(0.26, 0.13 * energy);
          const skyGrad = ctx.createLinearGradient(0, 0, 0, washH);
          skyGrad.addColorStop(0, `rgba(${curSecRgb}, ${washA.toFixed(3)})`);
          skyGrad.addColorStop(0.55, `rgba(${curAccentRgb}, ${(washA * 0.45).toFixed(3)})`);
          skyGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = skyGrad;
          ctx.fillRect(0, 0, w, washH);

          const drawAuroraCurtain = (
            baseYRatio: number,
            tiltRatio: number,
            rayHeightRatio: number,
            waveSpeed: number,
            phase: number,
            lowRgb: string,
            highRgb: string,
            alphaScale: number
          ) => {
            // 18 wider soft columns (~53% fewer gradients & fills/frame with identical lush curtain overlap!)
            const cols = ecoFps ? 14 : 20;
            const stepX = (w * 1.16) / (cols - 1);
            const startX = -w * 0.08;
            const colW = stepX * 5.8;

            for (let i = 0; i < cols; i++) {
              const t = i / (cols - 1);
              const x = startX + i * stepX;
              const sideFade = Math.pow(Math.sin(Math.min(1, Math.max(0, t)) * Math.PI), 0.55);
              const sym = Math.abs(t - 0.5) * 2;
              const bandIdx = Math.min(spec.bands.length - 1, Math.floor(sym * Math.max(1, spec.bands.length * 0.82)));
              const bandVal = spec.isSilent ? 0.14 : (spec.bands[bandIdx] || 0) * curSens;

              const arcY =
                h *
                (baseYRatio * (0.72 + 0.28 * thick) +
                  (t - 0.5) * tiltRatio +
                  Math.sin(t * Math.PI * 1.65 + auroraTime * waveSpeed + phase) * 0.055 +
                  Math.cos(t * Math.PI * 3.1 - auroraTime * waveSpeed * 0.6 + phase * 1.4) * 0.024);

              const shimmer =
                0.56 +
                0.28 * Math.sin(t * 16.0 + auroraTime * 1.4 + phase) +
                0.16 * Math.cos(t * 27.0 - auroraTime * 1.9 + phase);
              const pillarH =
                h * (rayHeightRatio + bandVal * 0.14 + liveBeat * 0.055) * (0.75 + 0.35 * shimmer) * thick;

              const yBottom = arcY + h * 0.065;
              const yTop = Math.max(-h * 0.04, arcY - pillarH);
              const a = Math.min(0.34, alphaScale * sideFade * shimmer * energy * (0.72 + bandVal * 0.45));
              if (a < 0.005) continue;

              const rg = ctx.createLinearGradient(0, yTop, 0, yBottom);
              rg.addColorStop(0.0, 'rgba(0,0,0,0)');
              rg.addColorStop(0.26, `rgba(${highRgb}, ${(a * 0.42).toFixed(3)})`);
              rg.addColorStop(0.68, `rgba(${lowRgb}, ${(a * 0.92).toFixed(3)})`);
              rg.addColorStop(0.84, `rgba(${lowRgb}, ${a.toFixed(3)})`);
              rg.addColorStop(1.0, 'rgba(0,0,0,0)');

              ctx.fillStyle = rg;
              ctx.beginPath();
              ctx.ellipse(x, (yTop + yBottom) * 0.5, colW * 0.5, (yBottom - yTop) * 0.5, 0.06, 0, Math.PI * 2);
              ctx.fill();
            }
          };

          const blendHue = mixRgb(accTup, secTup, 0.45);
          drawAuroraCurtain(0.27, -0.07, 0.26, 0.72, 0.0, curAccentRgb, curSecRgb, 0.13);
          drawAuroraCurtain(0.21, 0.08, 0.22, -0.58, 2.3, curSecRgb, blendHue, 0.10);

          ctx.restore();
          anyMotion = true;
        } else if (mode === 'ripple') {
          const kickHit = beatOnset > 0.05 && tBeat > 0.16 && now - lastRippleMs > 175;
          const bassHit = !spec.isSilent && liveBass > 0.34 && now - lastRippleMs > 780;

          if (kickHit || bassHit) {
            const slot = ripples.find((r) => !r.active);
            if (slot) {
              slot.active = true;
              slot.progress = 0;
              slot.strength = Math.min(1.25, Math.max(0.5, tBeat * 0.92 + liveBass * 0.38));
              slot.useSec = rippleFlip;
              rippleFlip = !rippleFlip;
              lastRippleMs = now;
              centerKickGlow = Math.min(1.0, centerKickGlow + slot.strength * 0.75);
            }
          }
          centerKickGlow *= Math.exp(-5.8 * dt);

          const cx = w * 0.5;
          const cy = h * 0.5;
          const maxR = Math.hypot(w, h) * 0.58;

          ctx.save();
          ctx.globalCompositeOperation = 'lighter';

          if (centerKickGlow > 0.02) {
            drawRadialSpot(cx, cy, maxR * 0.36 * thick, curAccentRgb, Math.min(0.28, centerKickGlow * 0.20 * bright));
          }

          let hasActiveWave = centerKickGlow > 0.02;
          let edgeCatchAccent = 0;
          let edgeCatchSec = 0;

          for (let i = 0; i < ripples.length; i++) {
            const rp = ripples[i];
            if (!rp.active) continue;

            rp.progress += (0.72 + liveBass * 0.26) * dt;
            if (rp.progress >= 1) {
              rp.active = false;
              continue;
            }
            hasActiveWave = true;

            const p = rp.progress;
            const eased = 1 - Math.pow(1 - p, 2.25);
            const outerR = Math.max(8, maxR * (0.10 + eased * 1.04));
            const bandW = maxR * (0.15 + eased * 0.13) * thick;
            const innerR = Math.max(0, outerR - bandW);

            const env = Math.sin(Math.min(1, p * 4.5) * Math.PI * 0.5) * Math.pow(1 - p, 1.15);
            const peakA = Math.min(0.45, env * rp.strength * 0.34 * bright);
            const rgb = rp.useSec ? curSecRgb : curAccentRgb;
            const crestRgb = mixRgb(whiteTup, rp.useSec ? secTup : accTup, 0.55);

            if (p > 0.56) {
              const hit = Math.sin(((p - 0.56) / 0.44) * Math.PI) * rp.strength;
              if (rp.useSec) edgeCatchSec = Math.max(edgeCatchSec, hit);
              else edgeCatchAccent = Math.max(edgeCatchAccent, hit);
            }

            if (peakA > 0.006) {
              const g = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
              g.addColorStop(0.0, 'rgba(0,0,0,0)');
              g.addColorStop(0.45, `rgba(${rgb}, ${(peakA * 0.28).toFixed(3)})`);
              g.addColorStop(0.76, `rgba(${rgb}, ${(peakA * 0.88).toFixed(3)})`);
              g.addColorStop(0.89, `rgba(${crestRgb}, ${(peakA * 0.72).toFixed(3)})`);
              g.addColorStop(1.0, 'rgba(0,0,0,0)');

              ctx.fillStyle = g;
              ctx.beginPath();
              ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          const drawEdgeEcho = (rgb: string, power: number) => {
            const a = Math.min(0.52, power * 0.38 * bright);
            if (a < 0.012) return;
            ctx.save();
            ctx.translate(cx, cy);
            ctx.scale(w * 0.53, h * 0.53);
            const innerClear = Math.max(0.42, 0.84 - 0.18 * thick);
            const g = ctx.createRadialGradient(0, 0, innerClear, 0, 0, 1.36);
            g.addColorStop(0, 'rgba(0,0,0,0)');
            g.addColorStop(0.65, `rgba(${rgb}, ${(a * 0.32).toFixed(3)})`);
            g.addColorStop(1, `rgba(${rgb}, ${a.toFixed(3)})`);
            ctx.fillStyle = g;
            ctx.fillRect(-1.5, -1.5, 3, 3);
            ctx.restore();
          };

          drawEdgeEcho(curAccentRgb, Math.max(edgeCatchAccent, liveBass * 0.24));
          drawEdgeEcho(curSecRgb, edgeCatchSec);

          ctx.restore();
          if (hasActiveWave) anyMotion = true;
        } else if (mode === 'ambilight') {
          const power = (liveBass * 0.55 + liveBeat * 0.85) * bright;
          const alphaOuter = Math.min(0.86, 0.08 * bright + power * 0.62);
          const alphaMid = Math.min(0.46, power * 0.32);

          if (alphaOuter > 0.01) {
            ctx.save();
            ctx.translate(w * 0.5, h * 0.5);
            ctx.scale(w * 0.52, h * 0.52);

            const baseClear = Math.max(0.32, Math.min(0.95, 1.0 - 0.24 * thick));
            const innerClear = Math.max(0.28, baseClear - (liveBass * 0.12 + liveBeat * 0.18) * thick);
            const g = ctx.createRadialGradient(0, 0, innerClear, 0, 0, 1.38);
            g.addColorStop(0, 'rgba(0,0,0,0)');
            g.addColorStop(0.58, `rgba(${curAccentRgb}, ${alphaMid.toFixed(3)})`);
            g.addColorStop(1, `rgba(${curAccentRgb}, ${alphaOuter.toFixed(3)})`);

            ctx.fillStyle = g;
            ctx.fillRect(-1.5, -1.5, 3, 3);
            ctx.restore();
          }

          const vocalGlow = liveMid * 0.45 * bright;
          if (vocalGlow > 0.02) {
            drawRadialSpot(w * 0.5, -h * 0.22, w * 0.56 * thick, curSecRgb, Math.min(0.40, vocalGlow));
          }
        } else {
          const kickBright = (liveBass * 0.55 + liveBeat * 0.9) * bright;
          const vocalBright = (liveMid * 0.6 + liveTreble * 0.6) * bright;

          const kickR = Math.min(w, h) * (0.34 + (liveBass * 0.22 + liveBeat * 0.28)) * thick;
          const vocalR = Math.min(w, h) * (0.26 + (liveMid * 0.18 + liveTreble * 0.22)) * thick;

          drawRadialSpot(0, h, kickR, curAccentRgb, Math.min(0.84, 0.08 * bright + kickBright * 0.58));
          drawRadialSpot(w, h, kickR, curAccentRgb, Math.min(0.84, 0.08 * bright + kickBright * 0.58));
          drawRadialSpot(0, 0, vocalR, curSecRgb, Math.min(0.64, 0.05 * bright + vocalBright * 0.45));
          drawRadialSpot(w, 0, vocalR, curSecRgb, Math.min(0.64, 0.05 * bright + vocalBright * 0.45));
        }
      }

      if (anyMotion) {
        const nextDelay = spec.isSilent && liveBeat === 0 && liveBass === 0 && liveMid === 0 ? idleFrameInterval : activeFrameInterval;
        scheduleNext(nextDelay);
      } else {
        running = false;
      }
    };

    const wake = () => {
      if (disposed) return;
      if (timerId) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
      if (!running || !rafId) {
        running = true;
        prevFrameNow = performance.now();
        rafId = requestAnimationFrame(draw);
      }
    };

    wake();
    audioWakeRef.current.add(wake);

    return () => {
      disposed = true;
      audioWakeRef.current.delete(wake);
      if (rafId) cancelAnimationFrame(rafId);
      if (timerId) window.clearTimeout(timerId);
      running = false;
      window.removeEventListener('resize', resize);
    };
  }, [enabled, styleMode, normBg, hasBgFx, ecoFps, spectrumRef, audioWakeRef, paused]);

  if (!enabled && !hasBgFx) return null;

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100vh',
        zIndex: 5,
        pointerEvents: 'none',
      }}
    />
  );
};
