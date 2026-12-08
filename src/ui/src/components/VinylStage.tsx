import React, { useEffect, useRef } from 'react';
import type { AudioSpectrum, UiLanguage, VisualizerStyle } from '../types/aura';
import { hexToRgbString } from '../utils/colorExtract';
import { getLocale } from '../utils/i18n';
import { LilyVisualizerCanvas } from './LilyVisualizerCanvas';

interface VinylStageProps {
  styleMode: VisualizerStyle;
  sensitivity: number;
  ecoFps: boolean;
  accentHex: string;
  accentRgb: string;
  vinylLabelHex: string;
  vinylShowCover: boolean;
  coverUrl: string;
  trackTitle: string;
  artist: string;
  isPlaying: boolean;
  lang?: UiLanguage;
  spectrumRef: React.MutableRefObject<AudioSpectrum>;
  audioWakeRef: React.MutableRefObject<Set<() => void>>;
  paused: boolean;
  onTogglePlay: () => void;
}

const GROOVE_RADII = [
  66, 71, 76, 81, 86, 91, 97, 102, 107, 112, 117, 123, 128, 133, 138, 143, 148,
];

/**
 * 6 Studio Centerpiece Visualizers (all clickable for Play/Pause, zero-lag WASAPI audio reactive):
 * 1. `vinyl`: Neo-analog matte-black spinning vinyl disc + titanium tonearm
 * 2. `cassette`: Smoked translucent retro audio cassette deck with twin spinning reels & live VU bar
 * 3. `cd`: Holographic iridescent spinning Compact Disc with metallic refraction & glass hub
 * 4. `orb`: Liquid morphing ferrofluid/plasma audio sphere around floating cover art
 * 5. `radial`: Clean floating circular album cover + neon 360° equalizer ring
 * 6. `bars`: Sleek rounded mirrored equalizer bars with soft reflection
 */
export const VinylStage: React.FC<VinylStageProps> = ({
  styleMode,
  sensitivity,
  ecoFps,
  accentHex,
  accentRgb,
  vinylLabelHex,
  vinylShowCover,
  coverUrl,
  trackTitle,
  artist,
  isPlaying,
  lang,
  spectrumRef,
  audioWakeRef,
  paused,
  onTogglePlay,
}) => {
  const ringCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pulseWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const isFlower = styleMode === 'lily' || styleMode === 'lycoris' || (styleMode as string) === 'sakura';
    if (styleMode === 'off' || isFlower || paused) return;
    const canvas = ringCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isBars = styleMode === 'bars';
    const isCassette = styleMode === 'cassette';
    const isOrb = styleMode === 'orb';

    const width = isBars ? 580 : isCassette ? 340 : 410;
    const height = isBars ? 128 : isCassette ? 32 : 410;
    canvas.width = width;
    canvas.height = height;

    let rafId = 0;
    let timerId = 0;
    let running = false;
    let disposed = false;
    let lastDrawMs = 0;
    let smoothBeat = 0;
    let smoothBass = 0;
    let orbPhase = 0;
    const smoothBars = new Float32Array(48);
    const orbX = new Float32Array(48);
    const orbY = new Float32Array(48);
    const frameInterval = ecoFps ? 36 : 0;

    // 2 reusable vertical gradients for bars mode (replaces 40 createLinearGradient calls/frame!)
    const baseYBars = height - 22;
    const barGradNormal = ctx.createLinearGradient(0, 8, 0, baseYBars);
    barGradNormal.addColorStop(0, `rgba(${accentRgb}, 0.98)`);
    barGradNormal.addColorStop(1, `rgba(${accentRgb}, 0.34)`);
    const barGradHot = ctx.createLinearGradient(0, 8, 0, baseYBars);
    barGradHot.addColorStop(0, '#ffffff');
    barGradHot.addColorStop(0.35, `rgba(${accentRgb}, 0.96)`);
    barGradHot.addColorStop(1, `rgba(${accentRgb}, 0.36)`);

    const scheduleNext = () => {
      if (disposed) return;
      if (frameInterval > 0) {
        timerId = window.setTimeout(() => {
          if (!disposed) rafId = requestAnimationFrame(drawFrame);
        }, frameInterval - 8);
      } else {
        rafId = requestAnimationFrame(drawFrame);
      }
    };

    const drawFrame = (now: number) => {
      rafId = 0;
      if (disposed) return;
      if (now - lastDrawMs < frameInterval - 2) {
        scheduleNext();
        return;
      }
      lastDrawMs = now;

      const spec = spectrumRef.current;
      const bands = spec.bands;
      const targetBeat = spec.isSilent ? 0 : Math.min(1, (spec.beat || 0) * sensitivity);
      const targetBass = spec.isSilent ? 0 : Math.min(1, (spec.bass || 0) * sensitivity);
      smoothBeat += (targetBeat - smoothBeat) * (targetBeat > smoothBeat ? 0.55 : 0.22);
      smoothBass += (targetBass - smoothBass) * (targetBass > smoothBass ? 0.5 : 0.2);
      if (smoothBeat < 0.004) smoothBeat = 0;
      if (smoothBass < 0.004) smoothBass = 0;

      // Subtle beat thump on centerpiece wrapper via GPU transform
      if (pulseWrapRef.current) {
        const amt = isCassette ? 0.018 : isOrb ? 0.045 : 0.032;
        const s = 1 + smoothBeat * amt;
        pulseWrapRef.current.style.transform = `scale(${s.toFixed(4)})`;
      }

      ctx.clearRect(0, 0, width, height);
      let anyEnergy = smoothBeat > 0.004 || smoothBass > 0.004;

      if (isBars) {
        const count = 40;
        const gap = 5;
        const barW = (width - gap * (count - 1)) / count;
        const baseY = height - 22;

        for (let i = 0; i < count; i++) {
          const mirror = Math.abs(i - (count - 1) / 2) / ((count - 1) / 2);
          const idx = Math.min(bands.length - 1, Math.floor(mirror * Math.max(1, bands.length * 0.84)));
          const raw = spec.isSilent ? 0 : (bands[idx] || 0) * sensitivity;
          smoothBars[i] += (raw - smoothBars[i]) * (raw > smoothBars[i] ? 0.52 : 0.24);
          if (smoothBars[i] < 0.005) smoothBars[i] = 0;
          else anyEnergy = true;

          const h = Math.max(4, Math.min(baseY - 6, smoothBars[i] * (baseY - 10)));
          const x = i * (barW + gap);
          const r = Math.min(barW * 0.5, 4);

          ctx.fillStyle = smoothBars[i] > 0.58 ? barGradHot : barGradNormal;
          ctx.beginPath();
          ctx.roundRect(x, baseY - h, barW, h, r);
          ctx.fill();

          // Soft mirror reflection beneath baseline
          const refH = Math.min(18, h * 0.22);
          ctx.fillStyle = `rgba(${accentRgb}, ${(0.16 * Math.min(1, smoothBars[i] + 0.2)).toFixed(3)})`;
          ctx.beginPath();
          ctx.roundRect(x, baseY + 3, barW, refH, r);
          ctx.fill();
        }
      } else if (isCassette) {
        // Sleek glowing LED strip audio meter inside the cassette deck bridge
        const segs = 28;
        const gap = 3;
        const segW = (width - gap * (segs - 1)) / segs;
        for (let i = 0; i < segs; i++) {
          const mirror = Math.abs(i - (segs - 1) / 2) / ((segs - 1) / 2);
          const idx = Math.min(bands.length - 1, Math.floor(mirror * Math.max(1, bands.length * 0.85)));
          const raw = spec.isSilent ? 0 : (bands[idx] || 0) * sensitivity;
          smoothBars[i] += (raw - smoothBars[i]) * (raw > smoothBars[i] ? 0.55 : 0.25);
          if (smoothBars[i] < 0.005) smoothBars[i] = 0;
          else anyEnergy = true;

          const bh = Math.max(3, Math.min(height - 4, smoothBars[i] * (height - 4) + smoothBeat * 5));
          const x = i * (segW + gap);
          const y = (height - bh) * 0.5;
          ctx.fillStyle =
            smoothBars[i] > 0.58
              ? 'rgba(255,255,255,0.94)'
              : `rgba(${accentRgb}, ${(0.28 + smoothBars[i] * 0.72).toFixed(2)})`;
          ctx.beginPath();
          ctx.roundRect(x, y, segW, bh, 2);
          ctx.fill();
        }
      } else if (isOrb) {
        // Liquid Morphing Audio Plasma / Ferrofluid Sphere (3 concentric smooth organic spline shells)
        const cx = width / 2;
        const cy = height / 2;
        const N = 48;
        orbPhase += (0.032 + smoothBass * 0.05 + smoothBeat * 0.09) * (ecoFps ? 1.8 : 1.0);

        for (let i = 0; i < N; i++) {
          const half = N / 2;
          const sym = i < half ? i : N - i;
          const bIdx = Math.min(bands.length - 1, Math.floor((sym / half) * Math.max(1, bands.length * 0.82)));
          const raw = spec.isSilent ? 0 : (bands[bIdx] || 0) * sensitivity;
          smoothBars[i] += (raw - smoothBars[i]) * (raw > smoothBars[i] ? 0.52 : 0.22);
          if (smoothBars[i] < 0.004) smoothBars[i] = 0;
          else anyEnergy = true;
        }

        const drawOrganicRing = (baseR: number, ampMul: number, phaseOff: number, fillA: number, strokeA: number, lw: number) => {
          for (let i = 0; i < N; i++) {
            const a = (i / N) * Math.PI * 2;
            const organic =
              Math.sin(a * 3 + orbPhase + phaseOff) * 5.5 +
              Math.cos(a * 5 - orbPhase * 1.35 + phaseOff) * 3.5;
            const audioPush = smoothBars[i] * 34 * ampMul + smoothBeat * 14 * ampMul;
            const r = baseR + organic * (0.65 + smoothBass * 0.85) + audioPush;
            orbX[i] = cx + Math.cos(a) * r;
            orbY[i] = cy + Math.sin(a) * r;
          }

          ctx.beginPath();
          const mx0 = (orbX[N - 1] + orbX[0]) * 0.5;
          const my0 = (orbY[N - 1] + orbY[0]) * 0.5;
          ctx.moveTo(mx0, my0);
          for (let i = 0; i < N; i++) {
            const ni = (i + 1) % N;
            ctx.quadraticCurveTo(orbX[i], orbY[i], (orbX[i] + orbX[ni]) * 0.5, (orbY[i] + orbY[ni]) * 0.5);
          }
          ctx.closePath();

          if (fillA > 0) {
            ctx.fillStyle = `rgba(${accentRgb}, ${fillA.toFixed(3)})`;
            ctx.fill();
          }
          // Translucent wide outer halo stroke replaces expensive Canvas 2D shadowBlur=16!
          ctx.strokeStyle = `rgba(${accentRgb}, ${(strokeA * 0.24).toFixed(3)})`;
          ctx.lineWidth = lw * 4.5;
          ctx.stroke();
          ctx.strokeStyle = `rgba(${accentRgb}, ${strokeA.toFixed(3)})`;
          ctx.lineWidth = lw;
          ctx.stroke();
        };

        ctx.save();
        drawOrganicRing(136, 1.15, 0.0, 0.09 + smoothBeat * 0.08, 0.36 + smoothBeat * 0.35, 1.6);
        drawOrganicRing(120, 0.85, 2.1, 0.14 + smoothBass * 0.09, 0.68 + smoothBeat * 0.25, 2.2);
        drawOrganicRing(106, 0.55, 4.2, 0.08, 0.92, 1.4);
        ctx.restore();
        if (!spec.isSilent) anyEnergy = true;
      } else {
        // Circular equalizer ticks for `vinyl`, `cd`, and `radial`
        const cx = width / 2;
        const cy = height / 2;
        const baseR = styleMode === 'radial' ? 132 : 158;
        const count = styleMode === 'radial' ? 48 : 36;

        ctx.lineCap = 'round';
        ctx.lineWidth = styleMode === 'radial' ? 3.4 : styleMode === 'cd' ? 2.4 : 2.2;

        for (let i = 0; i < count; i++) {
          const a = (i / count) * Math.PI * 2 - Math.PI / 2;
          const half = count / 2;
          const sym = i < half ? i : count - i;
          const bIdx = Math.min(bands.length - 1, Math.floor((sym / half) * Math.max(1, bands.length * 0.85)));
          const raw = spec.isSilent ? 0 : (bands[bIdx] || 0) * sensitivity;
          smoothBars[i] += (raw - smoothBars[i]) * (raw > smoothBars[i] ? 0.5 : 0.24);
          if (smoothBars[i] < 0.005) smoothBars[i] = 0;
          else anyEnergy = true;

          const maxLen = styleMode === 'radial' ? 56 : 42;
          const len = Math.max(4, Math.min(maxLen, smoothBars[i] * (styleMode === 'radial' ? 54 : 34) + smoothBeat * 10));
          const r0 = baseR;
          const r1 = r0 + len;
          const cos = Math.cos(a);
          const sin = Math.sin(a);

          ctx.strokeStyle =
            smoothBars[i] > 0.55
              ? 'rgba(255,255,255,0.92)'
              : `rgba(${accentRgb}, ${(0.28 + smoothBars[i] * 0.72).toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(cx + cos * r0, cy + sin * r0);
          ctx.lineTo(cx + cos * r1, cy + sin * r1);
          ctx.stroke();
        }
      }

      if (anyEnergy || !spec.isSilent) {
        scheduleNext();
      } else {
        running = false;
      }
    };

    const wake = () => {
      if (!running && !disposed) {
        running = true;
        rafId = requestAnimationFrame(drawFrame);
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
    };
  }, [styleMode, sensitivity, ecoFps, accentRgb, spectrumRef, audioWakeRef, paused]);

  if (styleMode === 'off') return null;

  const t = getLocale(lang);
  const toggleHint = isPlaying ? t.clickToPause : t.clickToPlay;

  // 0. 3D WebGL Botanical Sculptures: Sacred Lotus ('lily') & Glowing Spider Lily ('lycoris', + legacy 'sakura' alias)
  const isLycoris = styleMode === 'lycoris' || (styleMode as string) === 'sakura';
  if (styleMode === 'lily' || isLycoris) {
    return (
      <div
        onClick={onTogglePlay}
        title={isPlaying ? t.pause : t.resume}
        style={{
          cursor: 'pointer',
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          userSelect: 'none',
        }}
      >
        <LilyVisualizerCanvas
          variant={isLycoris ? 'lycoris' : 'lotus'}
          sensitivity={sensitivity}
          ecoFps={ecoFps}
          accentHex={accentHex}
          isPlaying={isPlaying}
          spectrumRef={spectrumRef}
          audioWakeRef={audioWakeRef}
          paused={paused}
        />
      </div>
    );
  }

  const labelRgb = hexToRgbString(vinylLabelHex);
  const shortTitle = (trackTitle || t.noTrackUpper).slice(0, 17).toUpperCase();
  const shortArtist = (artist || t.waitingForTrack).slice(0, 22);
  const spinRunning = isPlaying && !paused;

  // 1. Sleek Rounded Bars
  if (styleMode === 'bars') {
    return (
      <div style={{ pointerEvents: 'none' }}>
        <canvas ref={ringCanvasRef} style={{ display: 'block', width: 580, height: 128 }} />
      </div>
    );
  }

  // 2. Retro Smoked-Glass Audio Cassette Deck (twin spinning reels!)
  if (styleMode === 'cassette') {
    const renderSpool = (cx: number, cy: number) => (
      <g
        className="vinyl-spin-layer"
        style={{
          transformOrigin: `${cx}px ${cy}px`,
          animationDuration: '2.8s',
          animationPlayState: spinRunning ? 'running' : 'paused',
        }}
      >
        <circle cx={cx} cy={cy} r="28" fill="#0d0f17" stroke="rgba(255,255,255,0.22)" strokeWidth="1.5" />
        <circle cx={cx} cy={cy} r="17" fill="#181c28" stroke={`rgba(${accentRgb}, 0.72)`} strokeWidth="1.5" />
        {[0, 60, 120, 180, 240, 300].map((deg) => (
          <rect
            key={deg}
            x={cx - 2.3}
            y={cy - 17}
            width="4.6"
            height="7"
            rx="1.2"
            fill="#e5e9f5"
            transform={`rotate(${deg} ${cx} ${cy})`}
          />
        ))}
        <circle cx={cx} cy={cy} r="7.5" fill="#080a10" stroke="rgba(255,255,255,0.45)" strokeWidth="1.2" />
      </g>
    );

    return (
      <div
        ref={pulseWrapRef}
        onClick={onTogglePlay}
        title={toggleHint}
        style={{
          position: 'relative',
          width: 396,
          height: 256,
          cursor: 'pointer',
          willChange: 'transform',
        }}
      >
        {/* Ambient backlight behind cassette */}
        <div
          style={{
            position: 'absolute',
            inset: -18,
            borderRadius: 34,
            background: `radial-gradient(ellipse at 50% 50%, rgba(${accentRgb}, 0.28) 0%, transparent 72%)`,
            pointerEvents: 'none',
          }}
        />

        <svg viewBox="0 0 396 256" width={396} height={256} style={{ display: 'block', position: 'relative', zIndex: 1 }}>
          <defs>
            <linearGradient id="cassShell" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="rgba(28, 32, 46, 0.92)" />
              <stop offset="50%" stopColor="rgba(14, 17, 25, 0.94)" />
              <stop offset="100%" stopColor="rgba(22, 25, 36, 0.92)" />
            </linearGradient>
            <linearGradient id="cassSticker" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor={accentHex} stopOpacity="0.88" />
              <stop offset="100%" stopColor={vinylLabelHex} stopOpacity="0.65" />
            </linearGradient>
            <clipPath id="cassCoverClip">
              <rect x="26" y="22" width="344" height="148" rx="10" />
            </clipPath>
          </defs>

          {/* Outer smoked polycarbonate cassette body */}
          <rect
            x="4"
            y="4"
            width="388"
            height="248"
            rx="20"
            fill="url(#cassShell)"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="1.4"
          />

          {/* 4 corner micro screws */}
          {([
            [20, 20],
            [376, 20],
            [20, 236],
            [376, 236],
          ] as const).map(([sx, sy], idx) => (
            <g key={idx}>
              <circle cx={sx} cy={sy} r="4.5" fill="#0b0d14" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
              <line x1={sx - 2.4} y1={sy} x2={sx + 2.4} y2={sy} stroke="rgba(255,255,255,0.28)" strokeWidth="0.9" />
            </g>
          ))}

          {/* Top cassette label area with subtle album art glaze */}
          <rect x="26" y="22" width="344" height="148" rx="10" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.10)" />
          {coverUrl && (
            <g clipPath="url(#cassCoverClip)">
              <image href={coverUrl} x="26" y="22" width="344" height="148" preserveAspectRatio="xMidYMid slice" opacity="0.24" />
              <rect x="26" y="22" width="344" height="148" fill="rgba(10,12,20,0.52)" />
            </g>
          )}

          {/* Accent stripe across top of sticker */}
          <rect x="26" y="22" width="344" height="32" rx="10" fill="url(#cassSticker)" opacity="0.9" />
          <rect x="26" y="42" width="344" height="12" fill="url(#cassSticker)" opacity="0.9" />

          {/* Side A + Track Info */}
          <text x="40" y="42" fill="#ffffff" fontSize="11.5" fontWeight="800" letterSpacing="1.2">
            A-SIDE · {shortTitle}
          </text>
          <text x="356" y="42" textAnchor="end" fill="rgba(255,255,255,0.86)" fontSize="10" fontWeight="700">
            C-90
          </text>
          <text x="40" y="72" fill="rgba(255,255,255,0.72)" fontSize="10.5" fontWeight="600">
            {shortArtist}
          </text>
          <circle cx="348" cy="68" r="4" fill={spinRunning ? '#34d399' : '#fbbf24'} />

          {/* Dark central tape window housing twin spinning reels */}
          <rect x="64" y="86" width="268" height="72" rx="36" fill="rgba(6,8,13,0.92)" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" />
          {/* Tape spool ribbon strip between reels */}
          <rect x="148" y="102" width="100" height="40" rx="6" fill="rgba(20,24,36,0.9)" stroke="rgba(255,255,255,0.08)" />
          <line x1="158" y1="122" x2="238" y2="122" stroke={`rgba(${accentRgb}, 0.55)`} strokeWidth="1.5" strokeDasharray="4 4" />
          <circle cx="118" cy="122" r="32" fill="rgba(255,255,255,0.04)" />
          <circle cx="278" cy="122" r="32" fill="rgba(255,255,255,0.04)" />

          {renderSpool(118, 122)}
          {renderSpool(278, 122)}

          {/* Classic cassette trapezoid bridge at bottom */}
          <path
            d="M 76 252 L 92 184 L 304 184 L 320 252 Z"
            fill="rgba(18, 21, 32, 0.94)"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="1.2"
          />
          <circle cx="118" cy="236" r="5" fill="#080a10" stroke="rgba(255,255,255,0.22)" />
          <circle cx="278" cy="236" r="5" fill="#080a10" stroke="rgba(255,255,255,0.22)" />
        </svg>

        {/* Live WASAPI mini equalizer inside the cassette bridge */}
        <canvas
          ref={ringCanvasRef}
          style={{
            position: 'absolute',
            left: 28,
            top: 196,
            width: 340,
            height: 32,
            zIndex: 2,
            pointerEvents: 'none',
          }}
        />
      </div>
    );
  }

  // 3. Liquid Audio Plasma / Ferrofluid Orb
  if (styleMode === 'orb') {
    return (
      <div
        style={{
          position: 'relative',
          width: 410,
          height: 410,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 45,
            top: 45,
            width: 320,
            height: 320,
            borderRadius: '50%',
            background: `radial-gradient(circle, rgba(${accentRgb}, 0.34) 0%, rgba(${accentRgb}, 0.08) 54%, transparent 74%)`,
            pointerEvents: 'none',
          }}
        />
        <canvas
          ref={ringCanvasRef}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: 410,
            height: 410,
            pointerEvents: 'none',
          }}
        />
        <div
          ref={pulseWrapRef}
          onClick={onTogglePlay}
          title={toggleHint}
          style={{
            width: 196,
            height: 196,
            borderRadius: '50%',
            overflow: 'hidden',
            position: 'relative',
            cursor: 'pointer',
            border: `1.5px solid rgba(${accentRgb}, 0.55)`,
            boxShadow: `0 0 42px rgba(${accentRgb}, 0.38), inset 0 0 28px rgba(255,255,255,0.18)`,
            background: `radial-gradient(circle at 32% 28%, rgba(255,255,255,0.38), rgba(${accentRgb}, 0.72) 48%, #0a0d18 100%)`,
            willChange: 'transform',
          }}
        >
          {coverUrl && (
            <img
              src={coverUrl}
              alt=""
              referrerPolicy="no-referrer"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                opacity: 0.84,
              }}
            />
          )}
          {/* Glass sphere specular highlight */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              background:
                'radial-gradient(circle at 32% 24%, rgba(255,255,255,0.34) 0%, rgba(255,255,255,0.06) 36%, transparent 62%, rgba(0,0,0,0.45) 100%)',
              pointerEvents: 'none',
            }}
          />
        </div>
      </div>
    );
  }

  // 4. Clean Floating Radial Spectrum (real album cover core — NO vinyl disc!)
  if (styleMode === 'radial') {
    return (
      <div
        style={{
          position: 'relative',
          width: 410,
          height: 410,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 55,
            top: 55,
            width: 300,
            height: 300,
            borderRadius: '50%',
            background: `radial-gradient(circle, rgba(${accentRgb}, 0.28) 0%, transparent 72%)`,
            pointerEvents: 'none',
          }}
        />
        <canvas
          ref={ringCanvasRef}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: 410,
            height: 410,
            pointerEvents: 'none',
          }}
        />
        <div
          ref={pulseWrapRef}
          onClick={onTogglePlay}
          title={toggleHint}
          style={{
            width: 242,
            height: 242,
            borderRadius: '50%',
            overflow: 'hidden',
            position: 'relative',
            cursor: 'pointer',
            border: `2px solid rgba(${accentRgb}, 0.52)`,
            boxShadow: `0 18px 46px rgba(0,0,0,0.58), 0 0 32px rgba(${accentRgb}, 0.24)`,
            background: `radial-gradient(circle at 35% 30%, rgba(${accentRgb}, 0.42), #0d1019 80%)`,
            display: 'grid',
            placeItems: 'center',
            willChange: 'transform',
          }}
        >
          {coverUrl ? (
            <img src={coverUrl} alt="" referrerPolicy="no-referrer" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
          ) : (
            <div style={{ textAlign: 'center', padding: 18 }}>
              <div style={{ fontSize: 34, color: '#fff', textShadow: `0 0 18px rgba(${accentRgb}, 0.9)` }}>♪</div>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'rgba(255,255,255,0.85)', marginTop: 6 }}>{shortTitle}</div>
            </div>
          )}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              background: 'linear-gradient(135deg, rgba(255,255,255,0.16) 0%, transparent 45%, rgba(0,0,0,0.32) 100%)',
              pointerEvents: 'none',
            }}
          />
        </div>
      </div>
    );
  }

  // 5. Holographic Iridescent Spinning Compact Disc (`cd`)
  if (styleMode === 'cd') {
    return (
      <div
        style={{
          position: 'relative',
          width: 410,
          height: 410,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            position: 'absolute',
            left: 45,
            top: 45,
            width: 320,
            height: 320,
            borderRadius: '50%',
            background: `radial-gradient(circle, rgba(${accentRgb}, 0.30) 0%, rgba(124,92,255,0.10) 52%, transparent 74%)`,
            pointerEvents: 'none',
          }}
        />
        <canvas
          ref={ringCanvasRef}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: 410,
            height: 410,
            pointerEvents: 'none',
          }}
        />
        <div
          ref={pulseWrapRef}
          onClick={onTogglePlay}
          title={toggleHint}
          style={{
            position: 'relative',
            width: 304,
            height: 304,
            borderRadius: '50%',
            cursor: 'pointer',
            willChange: 'transform',
            boxShadow: `0 22px 54px rgba(0,0,0,0.62), 0 0 28px rgba(${accentRgb}, 0.22)`,
          }}
        >
          {/* Spinning metallic iridescent disc surface */}
          <div
            className="vinyl-spin-layer"
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              animationDuration: '4.4s',
              animationPlayState: spinRunning ? 'running' : 'paused',
              background: `conic-gradient(
                from 0deg,
                #d7dde9 0deg,
                #7dd3fc 38deg,
                #c084fc 74deg,
                #f9a8d4 108deg,
                #fef08a 142deg,
                #e2e8f0 180deg,
                #67e8f9 220deg,
                #818cf8 262deg,
                #f472b6 300deg,
                #cbd5e1 335deg,
                #d7dde9 360deg
              )`,
              border: '1.5px solid rgba(255,255,255,0.45)',
              overflow: 'hidden',
            }}
          >
            {/* Optional subtle album artwork printed softly on CD face */}
            {coverUrl && (
              <img
                src={coverUrl}
                alt=""
                referrerPolicy="no-referrer"
                style={{
                  position: 'absolute',
                  inset: 0,
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  opacity: vinylShowCover ? 0.56 : 0.24,
                  mixBlendMode: 'multiply',
                }}
              />
            )}
            {/* Subtle accent tint */}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: `radial-gradient(circle, transparent 28%, rgba(${accentRgb}, 0.22) 72%, rgba(10,12,20,0.34) 100%)`,
              }}
            />
          </div>

          {/* Fixed-world prismatic light flare */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              background:
                'conic-gradient(from 32deg, transparent 0deg, rgba(255,255,255,0.46) 22deg, transparent 52deg, transparent 180deg, rgba(255,255,255,0.36) 204deg, transparent 236deg)',
              pointerEvents: 'none',
            }}
          />

          {/* Clear polycarbonate clamping hub ring & center spindle cutout */}
          <div
            style={{
              position: 'absolute',
              left: '50%',
              top: '50%',
              width: 96,
              height: 96,
              transform: 'translate(-50%, -50%)',
              borderRadius: '50%',
              background: 'radial-gradient(circle, transparent 42%, rgba(255,255,255,0.16) 44%, rgba(20,24,36,0.52) 82%, rgba(255,255,255,0.42) 100%)',
              border: '1.2px solid rgba(255,255,255,0.45)',
              display: 'grid',
              placeItems: 'center',
              pointerEvents: 'none',
            }}
          >
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: '50%',
                background: '#07090f',
                border: '2px solid rgba(255,255,255,0.55)',
                boxShadow: 'inset 0 2px 8px rgba(0,0,0,0.85)',
              }}
            />
          </div>
        </div>
      </div>
    );
  }

  // 6. Classic Neo-Analog Vinyl Record (`vinyl`)
  return (
    <div
      style={{
        position: 'relative',
        width: 450,
        height: 410,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 45,
          top: 45,
          width: 320,
          height: 320,
          borderRadius: '50%',
          background: `radial-gradient(circle, rgba(${labelRgb}, 0.28) 0%, rgba(${accentRgb}, 0.10) 52%, transparent 74%)`,
          pointerEvents: 'none',
        }}
      />

      <canvas
        ref={ringCanvasRef}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: 410,
          height: 410,
          pointerEvents: 'none',
        }}
      />

      <div
        ref={pulseWrapRef}
        onClick={onTogglePlay}
        title={toggleHint}
        style={{
          position: 'absolute',
          left: 51,
          top: 51,
          width: 308,
          height: 308,
          borderRadius: '50%',
          cursor: 'pointer',
          willChange: 'transform',
        }}
      >
        <svg
          viewBox="0 0 320 320"
          width={308}
          height={308}
          className="vinyl-spin-layer"
          style={{
            display: 'block',
            animationPlayState: spinRunning ? 'running' : 'paused',
          }}
        >
          <defs>
            <radialGradient id="vinylBody" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#1b1d26" />
              <stop offset="32%" stopColor="#0b0c11" />
              <stop offset="72%" stopColor="#13151e" />
              <stop offset="96%" stopColor="#090a0f" />
              <stop offset="100%" stopColor="#2c303e" />
            </radialGradient>
            <radialGradient id="vinylCenterLabel" cx="38%" cy="35%" r="65%">
              <stop offset="0%" stopColor={vinylLabelHex} />
              <stop offset="82%" stopColor={vinylLabelHex} stopOpacity="0.82" />
              <stop offset="100%" stopColor="#141118" />
            </radialGradient>
            <clipPath id="vinylLabelClip">
              <circle cx="160" cy="160" r="58" />
            </clipPath>
          </defs>

          <circle cx="160" cy="160" r="154" fill="url(#vinylBody)" stroke="rgba(255,255,255,0.16)" strokeWidth="1.2" />

          {GROOVE_RADII.map((r, i) => (
            <circle
              key={r}
              cx="160"
              cy="160"
              r={r}
              fill="none"
              stroke={i === 5 || i === 11 ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.045)'}
              strokeWidth={i === 5 || i === 11 ? 1.1 : 0.75}
            />
          ))}

          <circle cx="160" cy="160" r="58" fill="url(#vinylCenterLabel)" />

          {vinylShowCover && coverUrl && (
            <g clipPath="url(#vinylLabelClip)">
              <image href={coverUrl} x="102" y="102" width="116" height="116" preserveAspectRatio="xMidYMid slice" opacity="0.58" />
              <circle cx="160" cy="160" r="58" fill={vinylLabelHex} opacity="0.24" />
            </g>
          )}

          <circle cx="160" cy="160" r="58" fill="none" stroke="rgba(255,255,255,0.34)" strokeWidth="1.2" />
          <circle cx="160" cy="160" r="52" fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth="0.8" />
          <circle cx="160" cy="160" r="21" fill="none" stroke="rgba(0,0,0,0.32)" strokeWidth="1" />

          <text x="160" y="129" textAnchor="middle" fill="rgba(255,255,255,0.92)" fontSize="7.5" fontWeight="700" letterSpacing="1.2">
            33⅓ RPM
          </text>
          <text x="160" y="192" textAnchor="middle" fill="#ffffff" fontSize="8.5" fontWeight="800" letterSpacing="0.4">
            {shortTitle.slice(0, 15)}
          </text>
          <text x="160" y="202" textAnchor="middle" fill="rgba(255,255,255,0.78)" fontSize="7.2" fontWeight="500">
            {shortArtist.slice(0, 18)}
          </text>

          <circle cx="160" cy="160" r="8.5" fill="#090a0f" stroke="rgba(255,255,255,0.58)" strokeWidth="1.6" />
        </svg>

        <div
          style={{
            position: 'absolute',
            inset: 4,
            borderRadius: '50%',
            background:
              'linear-gradient(128deg, transparent 22%, rgba(255,255,255,0.085) 45%, transparent 51%, transparent 72%, rgba(255,255,255,0.055) 84%, transparent 94%)',
            pointerEvents: 'none',
          }}
        />
      </div>

      {/* Articulated Titanium Tonearm */}
      <div
        style={{
          position: 'absolute',
          left: 368,
          top: 76,
          width: 44,
          height: 44,
          pointerEvents: 'none',
        }}
      >
        <div
          style={{
            width: 38,
            height: 38,
            borderRadius: '50%',
            background: 'radial-gradient(circle at 35% 35%, #2a2f3e, #10121a)',
            border: '1.5px solid rgba(255,255,255,0.22)',
            display: 'grid',
            placeItems: 'center',
            boxShadow: '0 8px 18px rgba(0,0,0,0.55)',
          }}
        >
          <div style={{ width: 13, height: 13, borderRadius: '50%', background: vinylLabelHex }} />
        </div>

        <svg
          width="110"
          height="240"
          viewBox="0 0 110 240"
          style={{
            position: 'absolute',
            left: -36,
            top: -8,
            overflow: 'visible',
            transformOrigin: '55px 27px',
            transform: spinRunning ? 'rotate(23deg)' : 'rotate(2deg)',
            transition: 'transform 0.55s cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <path
            d="M 55 12 L 55 162 L 29 200"
            fill="none"
            stroke="#d5dbe8"
            strokeWidth="4.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <g transform="translate(29, 200) rotate(32)">
            <rect x="-7" y="-5" width="14" height="24" rx="3" fill="#181b25" stroke="rgba(255,255,255,0.36)" strokeWidth="1.1" />
            {spinRunning && <circle cx="0" cy="14" r="2.6" fill={accentHex} />}
          </g>
        </svg>
      </div>
    </div>
  );
};
