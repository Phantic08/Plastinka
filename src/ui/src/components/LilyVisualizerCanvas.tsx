import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { AudioSpectrum } from '../types/aura';

export type BotanicalFlowerVariant = 'lotus' | 'lycoris';

interface LilyVisualizerCanvasProps {
  variant?: BotanicalFlowerVariant;
  sensitivity: number;
  ecoFps: boolean;
  accentHex: string;
  isPlaying: boolean;
  spectrumRef: React.MutableRefObject<AudioSpectrum>;
  audioWakeRef: React.MutableRefObject<Set<() => void>>;
  paused: boolean;
}

type Vec3 = [number, number, number];
type Rgb = [number, number, number];

function createRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function norm3(v: Vec3): Vec3 {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function makeBasis(axis: Vec3): { fwd: Vec3; right: Vec3; up: Vec3 } {
  const fwd = norm3(axis);
  const ref: Vec3 = Math.abs(fwd[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0];
  const right = norm3(cross3(ref, fwd));
  const up = norm3(cross3(fwd, right));
  return { fwd, right, up };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hh = ((h % 1) + 1) % 1;
  if (s <= 0.001) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hue2rgb(hh + 1 / 3), hue2rgb(hh), hue2rgb(hh - 1 / 3)];
}

function hash2(x: number, y: number): number {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return h - Math.floor(h);
}

export interface BotanicalPalette {
  petalMain: Rgb;   // Vivid jewel-toned petal body (tracks album cover!)
  petalDeep: Rgb;   // Deep velvety fold & base heart pigment
  petalSpot: Rgb;   // Deep jewel midrib vein pigment (lotus & spider lily)
  throatGlow: Rgb;  // Contrasting luminous center star & seedpod glow
  pollenWarm: Rgb;  // Glowing golden/coral stamen pollen anthers
  rimGlow: Rgb;     // Ethereal frosted petal rim, cilia halo & silk wave sheen
  foliage: Rgb;     // Harmonized deep botanical emerald-jade pad/leaf tone
}

/**
 * Curated track-adaptive botanical color harmony.
 * Transforms any album cover color into a lush, high-contrast luminous palette (~1.5s liquid GPU blend).
 */
export function computeTrackBotanicalPalette(hex: string, variant: BotanicalFlowerVariant = 'lotus'): BotanicalPalette {
  const clean = (hex || '#e83e8c').replace('#', '');
  const full = clean.length === 3
    ? clean.split('').map((c) => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  const rawR = Number.isNaN(n) ? 0.91 : ((n >> 16) & 255) / 255;
  const rawG = Number.isNaN(n) ? 0.24 : ((n >> 8) & 255) / 255;
  const rawB = Number.isNaN(n) ? 0.55 : (n & 255) / 255;

  const [rawH, rawS] = rgbToHsl(rawR, rawG, rawB);
  const isLycoris = variant === 'lycoris';

  if (rawS < 0.14) {
    // Iconic luminous Higanbana crimson-scarlet for monochrome tracks on Lycoris; moonlit violet-opal on Lotus
    return {
      petalMain: hslToRgb(isLycoris ? 0.985 : 0.74, isLycoris ? 0.92 : 0.54, isLycoris ? 0.56 : 0.68),
      petalDeep: hslToRgb(isLycoris ? 0.96 : 0.71, isLycoris ? 0.94 : 0.64, isLycoris ? 0.28 : 0.34),
      petalSpot: isLycoris ? hslToRgb(0.95, 0.90, 0.20) : hslToRgb(0.70, 0.65, 0.25),
      throatGlow: hslToRgb(isLycoris ? 0.04 : 0.51, isLycoris ? 0.98 : 0.88, 0.68),
      pollenWarm: hslToRgb(0.11, 0.98, 0.68),
      rimGlow: isLycoris ? [1.0, 0.88, 0.84] : [0.97, 0.95, 1.0],
      foliage: hslToRgb(isLycoris ? 0.43 : 0.45, 0.52, isLycoris ? 0.31 : 0.37),
    };
  }

  const h = rawH;
  const s = Math.max(0.74, Math.min(0.96, rawS * 1.18));

  let throatH: number;
  let pollenH: number;
  let foliageH: number;

  if (h >= 0.82 || h < 0.06) {
    // Rose / Crimson / Magenta
    throatH = isLycoris ? 0.05 : 0.13; // fiery coral-amber heart for Lycoris, golden heart for Lotus
    pollenH = 0.11;
    foliageH = 0.41;
  } else if (h >= 0.06 && h < 0.19) {
    // Amber / Sunset Orange / Gold
    throatH = isLycoris ? 0.97 : 0.49;
    pollenH = 0.14;
    foliageH = 0.43;
  } else if (h >= 0.19 && h < 0.44) {
    // Jade / Emerald / Lime
    throatH = 0.92;
    pollenH = 0.11;
    foliageH = 0.48;
  } else if (h >= 0.44 && h < 0.68) {
    // Cyan / Electric Blue / Sapphire
    throatH = isLycoris ? 0.83 : 0.12;
    pollenH = 0.10;
    foliageH = 0.46;
  } else {
    // Violet / Amethyst / Orchid
    throatH = isLycoris ? 0.94 : 0.14;
    pollenH = 0.11;
    foliageH = 0.42;
  }

  return {
    petalMain: hslToRgb(h, isLycoris ? Math.min(0.98, s * 1.05) : s, isLycoris ? 0.57 : 0.59),
    petalDeep: hslToRgb(h - 0.045, Math.min(0.98, s * 1.06), isLycoris ? 0.27 : 0.31),
    petalSpot: isLycoris
      ? hslToRgb(h - 0.07, 0.92, 0.22)
      : hslToRgb(h - 0.06, 0.88, 0.42),
    throatGlow: hslToRgb(throatH, 0.96, isLycoris ? 0.69 : 0.66),
    pollenWarm: hslToRgb(pollenH, 0.98, isLycoris ? 0.68 : 0.62),
    rimGlow: hslToRgb(h + 0.025, isLycoris ? 0.42 : 0.34, 0.96),
    foliage: hslToRgb(foliageH, 0.56, isLycoris ? 0.31 : 0.36),
  };
}

export interface BouquetBuffers {
  // Interleaved points (16 floats):
  // 0..2: pos (x,y,z)
  // 3: role (0=petalBody, 1=throat/seedpod, 2=vein/bark, 3=rimEdge, 4=fringeHalo, 5=foliage/pad, 6=pollenAnther, 7=firefly/driftingPetal)
  // 4: shade
  // 5: mixAmt
  // 6: alpha
  // 7: size
  // 8: phase
  // 9: flutter
  // 10..12: bloomDir (dx,dy,dz)
  // 13: bloomPhase
  // 14: stemFlex
  // 15: extra (u along petal OR drift speed for role 7)
  bodyData: Float32Array;
  bodyCount: number;
  fringeData: Float32Array;
  fringeCount: number;
  // Curved living silk strands (9 floats per vertex):
  // 0..2: pos, 3: alpha, 4: phase, 5: strandT (0..1), 6: waveAmp, 7: tintMix, 8: stemFlex
  lineData: Float32Array;
  lineVertexCount: number;
  motionMode: number; // 0 = lotus rising swirl & concentric ripple, 1 = lycoris ascending ember-lanterns & helical silk
}

function makePusher(bodyPts: number[], fringePts: number[], rand: () => number) {
  return (
    p: Vec3,
    role: number,
    shade: number,
    mixAmt: number,
    alpha: number,
    size: number,
    flutter: number,
    bloomDir: Vec3,
    bloomPhase: number,
    stemFlex: number,
    extra: number,
    toFringe = false
  ) => {
    const target = toFringe ? fringePts : bodyPts;
    target.push(
      p[0], p[1], p[2],
      role,
      shade,
      mixAmt,
      alpha,
      size,
      rand() * Math.PI * 2,
      flutter,
      bloomDir[0], bloomDir[1], bloomDir[2],
      bloomPhase,
      stemFlex,
      extra
    );
  };
}

/**
 * ORIGINAL BOTANICAL SCULPTURE #1 — "3D Celestial Sacred Lotus":
 * - Single grand floating multi-tiered Sacred Lotus tilted gracefully toward the viewer (3/4 elevated view)
 * - 3 concentric sculpted tiers (7 inner + 9 middle + 10 outer = 26 cupped boat petals) with luminous veins & frosted tips
 * - Radiant golden-emerald domed seedpod receptacle + 48 curved glowing stamens
 * - 2 floating jade lotus pads underneath with concentric glowing water ripples
 * - Spiraling elliptical acoustic water-light rings & ascending halo silk ribbons
 * - 380 rising bioluminescent mist/pollen fireflies & soft bokeh orbs
 */
export function buildLotusGeometry(): BouquetBuffers {
  const rand = createRng(20261215);
  const rnd = (a: number, b: number) => a + rand() * (b - a);
  const bodyPts: number[] = [];
  const fringePts: number[] = [];
  const pushPt = makePusher(bodyPts, fringePts, rand);

  // Tilt lotus forward toward camera so viewer admires both the layered 3D cup & glowing golden heart!
  const tiltRad = 0.88; // ~50° pitch towards viewer
  const ct = Math.cos(tiltRad);
  const st = Math.sin(tiltRad);
  const rollRad = -0.06;
  const cr = Math.cos(rollRad);
  const sr = Math.sin(rollRad);

  const toWorld = (lx: number, ly: number, lz: number, yShift = 0.04): Vec3 => {
    // Local frame: lx, lz = horizontal water plane, ly = straight up out of flower heart
    const py = ly * ct - lz * st;
    const pz = ly * st + lz * ct;
    const rx = lx * cr - py * sr;
    const ry = lx * sr + py * cr + yShift;
    return [rx, ry, pz];
  };

  const dirToWorld = (dx: number, dy: number, dz: number): Vec3 => {
    const py = dy * ct - dz * st;
    const pz = dy * st + dz * ct;
    return [dx * cr - py * sr, dx * sr + py * cr, pz];
  };

  const keyLight = norm3([-0.32, 0.56, 0.76]);

  // --- 1. TWO FLOATING SCULPTED JADE LOTUS PADS BELOW THE BLOOM ---
  const addLotusPad = (cx: number, cy: number, cz: number, radius: number, notchAng: number, phase: number) => {
    const nr = 38;
    const na = 126;
    for (let ir = 0; ir < nr; ir++) {
      for (let ia = 0; ia < na; ia++) {
        const r = Math.sqrt((ir + 0.25 + 0.5 * rand()) / nr);
        const ang = ((ia + 0.25 + 0.5 * rand()) / na) * Math.PI * 2;
        // Classic V-notch wedge in a lily pad
        let dAng = Math.atan2(Math.sin(ang - notchAng), Math.cos(ang - notchAng));
        if (Math.abs(dAng) < 0.22 * (0.35 + 0.65 * r)) continue;

        const ruffle = Math.sin(ang * 9.0 + phase) * 0.028 * r * r;
        const rimLift = Math.pow(r, 3.2) * 0.055;
        const lx = cx + Math.cos(ang) * radius * r;
        const lz = cz + Math.sin(ang) * radius * r;
        const ly = cy + ruffle + rimLift;

        const radialVein = Math.pow(Math.max(0, Math.cos(ang * 14.0)), 6.0) * (1 - r * 0.35);
        const rimMask = Math.pow(Math.max(0, (r - 0.80) / 0.20), 1.6);
        const shade = (0.46 + 0.46 * (1 - r * 0.25) + 0.26 * radialVein) * (0.88 + 0.18 * hash2(r * 24, ang * 18));
        const wp = toWorld(lx, ly, lz);
        const bDir = dirToWorld(Math.cos(ang) * 0.025 * r, -0.02 * r, Math.sin(ang) * 0.025 * r);

        pushPt(
          wp,
          5,
          shade,
          Math.min(1, 0.16 + 0.42 * radialVein + 0.44 * rimMask),
          0.97,
          rnd(4.6, 6.2),
          0.14 + r * 0.22,
          bDir,
          phase,
          0.25 + r * 0.25,
          r
        );
      }
    }
  };
  addLotusPad(-0.58, -0.34, 0.32, 0.70, 0.85, 0.5);
  addLotusPad(0.64, -0.36, -0.22, 0.66, -2.15, 2.3);

  // --- 2. THREE CONCENTRIC TIERS OF SCULPTED CUPPED LOTUS PETALS (26 PETALS TOTAL!) ---
  const tiers = [
    {
      count: 10,
      len: 1.02,
      maxW: 0.30,
      baseR: 0.18,
      baseY: -0.10,
      elev: 0.26,     // wide sweeping guard petals
      cupDepth: 0.14,
      tipCurl: -0.24, // graceful outward arch
      twist: 0.12,
      nu: 56,
      nv: 34,
      tierPhase: 0.0,
      bloomAmp: 0.15,
      depthShade: 0.88,
      rimBias: 0.90,
      fringeWisps: 85,
    },
    {
      count: 9,
      len: 0.92,
      maxW: 0.28,
      baseR: 0.15,
      baseY: -0.01,
      elev: 0.62,     // lush high-cupped middle crown
      cupDepth: 0.16,
      tipCurl: -0.08,
      twist: 0.48,
      nu: 48,
      nv: 30,
      tierPhase: 0.95,
      bloomAmp: 0.13,
      depthShade: 1.0,
      rimBias: 0.95,
      fringeWisps: 88,
    },
    {
      count: 7,
      len: 0.72,
      maxW: 0.24,
      baseR: 0.12,
      baseY: 0.07,
      elev: 1.02,     // tight upright inner sanctuary petals
      cupDepth: 0.15,
      tipCurl: 0.10,  // gently embraces the golden heart
      twist: 0.22,
      nu: 42,
      nv: 26,
      tierPhase: 1.85,
      bloomAmp: 0.10,
      depthShade: 1.08,
      rimBias: 1.0,
      fringeWisps: 75,
    },
  ];

  for (let tIdx = 0; tIdx < tiers.length; tIdx++) {
    const tr = tiers[tIdx];
    for (let pIdx = 0; pIdx < tr.count; pIdx++) {
      const ang = tr.twist + (pIdx * Math.PI * 2) / tr.count + rnd(-0.035, 0.035);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const tx = -sa;
      const tz = ca;

      const pLen = tr.len * rnd(0.95, 1.05);
      const pW = tr.maxW * rnd(0.95, 1.05);
      const pElev = tr.elev + rnd(-0.05, 0.05);
      const pPhase = tr.tierPhase + pIdx * 0.48;

      const evalLocal = (u: number, v: number): Vec3 => {
        // Pointed boat-shaped sacred lotus petal profile (plump belly at u=0.45, graceful teardrop tip at u=1!)
        const wEnv = Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(u, 0.68))), 0.74);
        const tipPoint = 1 - 0.35 * Math.pow(u, 3.2);
        const halfW = pW * wEnv * tipPoint;

        const rArch = tr.baseR + pLen * Math.cos(pElev) * Math.pow(u, 0.88) + pLen * 0.22 * Math.sin(u * Math.PI * 0.85) * (1 - tIdx * 0.24);
        const yBase = tr.baseY + pLen * Math.sin(pElev) * Math.pow(u, 0.92) + pLen * tr.tipCurl * Math.pow(u, 2.5);
        // Sculpted spoon/boat concave cupping toward center
        const spoon = tr.cupDepth * (1 - v * v) * Math.sin(Math.PI * u);
        const keel = -0.022 * Math.exp(-Math.pow(v / 0.18, 2)) * Math.sin(Math.PI * u);
        const ruffle = 0.018 * Math.sin(u * 10.5 + pPhase) * (v * v) * Math.sin(Math.PI * u);

        const radTotal = rArch + (spoon + keel) * Math.sin(pElev);
        const yTotal = yBase - (spoon + keel) * Math.cos(pElev) + ruffle;
        const tanOff = v * halfW;

        return [ca * radTotal + tx * tanOff, yTotal, sa * radTotal + tz * tanOff];
      };

      const evalWorld = (u: number, v: number): Vec3 => {
        const lp = evalLocal(u, v);
        return toWorld(lp[0], lp[1], lp[2]);
      };

      const evalNormalW = (u: number, v: number): Vec3 => {
        const eps = 0.025;
        const p0 = evalWorld(u, v);
        const pu = evalWorld(Math.min(0.99, u + eps), v);
        const pv = evalWorld(u, Math.min(0.99, v + eps));
        const du: Vec3 = [pu[0] - p0[0], pu[1] - p0[1], pu[2] - p0[2]];
        const dv: Vec3 = [pv[0] - p0[0], pv[1] - p0[1], pv[2] - p0[2]];
        const n = norm3(cross3(du, dv));
        return n[2] < 0 ? [-n[0], -n[1], -n[2]] : n;
      };

      for (let iu = 0; iu < tr.nu; iu++) {
        for (let iv = 0; iv < tr.nv; iv++) {
          const u = Math.min(0.998, Math.pow((iu + 0.22 + 0.56 * rand()) / tr.nu, 0.88));
          const vRaw = ((iv + 0.22 + 0.56 * rand()) / tr.nv) * 2 - 1;
          const v = Math.sign(vRaw) * Math.pow(Math.abs(vRaw), 0.94);

          const wp = evalWorld(u, v);
          const nrm = evalNormalW(u, v);
          const ndl = Math.max(0, dot3(nrm, keyLight));
          const fresnel = Math.pow(1 - Math.max(0, nrm[2]), 1.7) * 0.30;
          const grain = 0.92 + 0.16 * hash2(u * 56 + pIdx * 11, v * 56 + tIdx * 7);

          // Fine translucent parallel lotus petal veins running root -> tip
          const veinWave = Math.pow(Math.max(0, Math.cos(v * Math.PI * 5.0)), 6.0) * Math.sin(u * Math.PI);
          const baseGlow = Math.exp(-Math.pow(u / 0.26, 2.0));
          const tipGlow = Math.pow(Math.max(0, (u - 0.62) / 0.38), 1.55);
          const edgeMask = Math.pow(Math.max(0, (Math.abs(v) - 0.72) / 0.28), 1.65);
          const rimAmt = Math.min(1, (tipGlow * 0.78 + edgeMask * 0.85) * tr.rimBias);

          const cupAO = (0.58 + 0.42 * Math.min(1, u / 0.30)) * tr.depthShade;
          const shade = (0.48 + 0.64 * ndl + fresnel) * cupAO * grain;

          let role = 0;
          let mixAmt = Math.min(1, Math.max(0, 0.24 + 0.62 * Math.pow(u, 0.72) + 0.22 * ndl));
          let size = rnd(4.6, 6.2);

          if (baseGlow > 0.42) {
            role = 1; // warm radiant throat core inside petal base
            mixAmt = baseGlow * (tIdx === 2 ? 0.92 : 0.62);
          } else if (rimAmt > 0.28) {
            role = 3; // luminous frosted pearl petal rim & pointed tip
            mixAmt = rimAmt;
          } else if (veinWave > 0.64 && u > 0.16 && u < 0.84) {
            role = 2; // subtle sculpted botanical veins
            mixAmt = veinWave * 0.48;
          }

          // Staggered outward blooming vector on bass & beat!
          const bMag = Math.pow(u, 1.3) * tr.bloomAmp;
          const bDir = dirToWorld(ca * bMag * 0.92, -bMag * 0.38, sa * bMag * 0.92);
          const flex = Math.min(1, 0.32 + u * 0.68);

          pushPt(wp, role, shade, mixAmt, 0.98, size, 0.10 + u * 0.36, bDir, pPhase, flex, u, false);
        }
      }

      // Soft frosted ethereal cilia aura tracing the outer rim & pointed lotus tips
      for (let w = 0; w < tr.fringeWisps; w++) {
        const u = 0.22 + 0.78 * Math.pow(rand(), 0.65);
        const side = rand() < 0.5 ? -1 : 1;
        const ep = evalWorld(u, side * rnd(0.92, 1.0));
        const tipBias = Math.max(0, (u - 0.70) / 0.30);
        const outDir = norm3(dirToWorld(ca * (0.4 + tipBias) + tx * side * 0.85, 0.35 * tipBias + rnd(-0.2, 0.2), sa * (0.4 + tipBias) + tz * side * 0.85));
        const hLen = rnd(0.028, 0.075);
        for (let s = 0; s < 4; s++) {
          const frac = (s + rand() * 0.5) / 4;
          const bMag = Math.pow(u, 1.3) * tr.bloomAmp;
          const bDir = dirToWorld(ca * bMag * 0.92, -bMag * 0.38, sa * bMag * 0.92);
          pushPt(
            [ep[0] + outDir[0] * hLen * frac, ep[1] + outDir[1] * hLen * frac, ep[2] + outDir[2] * hLen * frac],
            4,
            1.05,
            1 - frac * 0.45,
            Math.pow(1 - frac * 0.82, 1.3) * 0.44,
            rnd(2.1, 3.8),
            0.48 + frac * 0.65,
            bDir,
            pPhase,
            0.4 + u * 0.6,
            u,
            true
          );
        }
      }
    }
  }

  // --- 3. LUMINOUS DOMED GOLDEN LOTUS SEEDPOD + 48 RADIANT CURVED STAMENS ---
  for (let i = 0; i < 620; i++) {
    const r = Math.sqrt(rand()) * 0.19;
    const ang = rand() * Math.PI * 2;
    const domeY = 0.20 + Math.cos((r / 0.19) * Math.PI * 0.45) * 0.08;
    const wp = toWorld(Math.cos(ang) * r, domeY, Math.sin(ang) * r);
    const seedDot = Math.sin(r * 48) * Math.cos(ang * 8) > 0.55;
    pushPt(
      wp,
      seedDot ? 6 : 1,
      seedDot ? 1.25 : 0.92 + 0.25 * (1 - r / 0.19),
      seedDot ? 0.95 : 0.90,
      0.99,
      seedDot ? rnd(3.2, 4.4) : rnd(2.8, 4.0),
      0.16,
      dirToWorld(0, 0.04, 0),
      2.2,
      0.5,
      0.5
    );
  }

  const stamenCount = 48;
  for (let s = 0; s < stamenCount; s++) {
    const ring = s % 2;
    const ang = (s * Math.PI * 2) / stamenCount + rnd(-0.04, 0.04);
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const r0 = 0.16 + ring * 0.05;
    const len = rnd(0.24, 0.34) + ring * 0.04;
    let tipL: Vec3 = [ca * r0, 0.18, sa * r0];
    for (let k = 0; k < 20; k++) {
      const t = k / 19;
      const lr = r0 + len * (0.48 * t + 0.12 * Math.sin(t * Math.PI));
      const ly = 0.14 + len * (0.95 * t - 0.18 * t * t);
      tipL = [ca * lr, ly, sa * lr];
      pushPt(
        toWorld(tipL[0], tipL[1], tipL[2]),
        1,
        0.95 + 0.22 * t,
        0.94,
        0.97,
        rnd(1.9, 2.7),
        0.30 + t * 0.52,
        dirToWorld(ca * 0.06 * t, 0.03 * t, sa * 0.06 * t),
        1.4 + s * 0.15,
        0.55,
        t
      );
    }
    // Glowing golden pollen bead at stamen tip
    for (let j = 0; j < 18; j++) {
      const a = rand() * Math.PI * 2;
      const b = Math.acos(rnd(-1, 1));
      const rr = 0.022 * Math.cbrt(rand());
      const wp = toWorld(tipL[0] + Math.sin(b) * Math.cos(a) * rr, tipL[1] + Math.cos(b) * rr * 1.4, tipL[2] + Math.sin(b) * Math.sin(a) * rr);
      pushPt(
        wp,
        6,
        1.18,
        0.65 + 0.35 * rand(),
        0.99,
        rnd(2.6, 3.8),
        0.68,
        dirToWorld(ca * 0.08, 0.05, sa * 0.08),
        1.4 + s * 0.15,
        0.65,
        1.0
      );
    }
  }

  // --- 4. 380 RISING BIOLUMINESCENT POLLEN FIREFLIES & SOFT WATER-MIST BOKEH ---
  for (let i = 0; i < 380; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = rnd(0.14, 1.42);
    const px = Math.cos(ang) * rad;
    const py = rnd(-1.42, 1.42);
    const pz = Math.sin(ang) * rad * 0.65 + rnd(-0.25, 0.45);
    const isGold = rand() < 0.58;
    const isBokeh = rand() < 0.18;
    pushPt(
      [px, py, pz],
      7,
      1.20,
      isGold ? 1.0 : 0.0,
      isBokeh ? rnd(0.24, 0.46) : rnd(0.45, 0.90),
      isBokeh ? rnd(5.5, 9.0) : rnd(2.2, 4.8),
      rnd(0.5, 1.2),
      [Math.cos(ang) * 0.08, 0.14, Math.sin(ang) * 0.08],
      rand() * Math.PI * 2,
      rnd(0.4, 1.0),
      rnd(0.14, 0.36),
      true
    );
  }

  // --- 5. CONCENTRIC WATER-LIGHT RIPPLE RINGS & ORBITING HELICAL SILK RIBBONS ---
  const lines: number[] = [];
  const pushClosedRing = (
    radius: number,
    ly: number,
    segs: number,
    alpha: number,
    ph: number,
    waveAmp: number,
    tintMix: number,
    zBackBias = -0.35
  ) => {
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const a0 = t0 * Math.PI * 2;
      const a1 = t1 * Math.PI * 2;
      const w0 = toWorld(Math.cos(a0) * radius, ly, Math.sin(a0) * radius);
      const w1 = toWorld(Math.cos(a1) * radius, ly, Math.sin(a1) * radius);
      // Keep silk water rings delicately layered behind the lotus body
      w0[2] += zBackBias;
      w1[2] += zBackBias;
      lines.push(w0[0], w0[1], w0[2], alpha, ph, t0, waveAmp, tintMix, 0.35);
      lines.push(w1[0], w1[1], w1[2], alpha, ph, t1, waveAmp, tintMix, 0.35);
    }
  };

  // 6 clustered concentric ripple bands on the water plane beneath the lotus
  const rippleRadii = [0.84, 0.98, 1.12, 1.26, 1.40, 1.54];
  for (let ri = 0; ri < rippleRadii.length; ri++) {
    const baseR = rippleRadii[ri];
    const threads = 7;
    for (let k = 0; k < threads; k++) {
      const frac = k / (threads - 1) - 0.5;
      const core = Math.exp(-frac * frac * 9.0);
      const radFade = 1 - ri * 0.11;
      pushClosedRing(
        baseR + frac * 0.075,
        -0.44 - ri * 0.03,
        44,
        (0.16 + 0.22 * core) * radFade,
        ri * 1.15 + frac * 0.8,
        0.045 + ri * 0.012,
        0.22 + 0.55 * (ri / rippleRadii.length),
        -0.38
      );
    }
  }

  // 4 sweeping orbital silk-aurora arcs gently cradling the lotus silhouette
  const segsArc = 24;
  for (let band = 0; band < 4; band++) {
    const tilt = (band - 1.5) * 0.38;
    const baseR = 1.16 + band * 0.11;
    const basePh = band * 1.65;
    for (let k = 0; k < 14; k++) {
      const frac = k / 13 - 0.5;
      const core = Math.exp(-frac * frac * 8.0);
      const startA = band * 1.1 - 1.55 + frac * 0.08;
      const spanA = 3.15;
      for (let s = 0; s < segsArc; s++) {
        const t0 = s / segsArc;
        const t1 = (s + 1) / segsArc;
        const evalArc = (t: number): Vec3 => {
          const a = startA + t * spanA;
          const r = baseR + frac * 0.12 + Math.sin(t * Math.PI * 2) * 0.06;
          const x = Math.cos(a) * r;
          const y = Math.sin(a) * r * 0.55 + x * Math.sin(tilt) * 0.45 + frac * 0.10;
          const z = -0.46 - Math.sin(t * Math.PI) * 0.18 + frac * 0.08;
          return [x, y, z];
        };
        const v0 = evalArc(t0);
        const v1 = evalArc(t1);
        const env0 = Math.pow(Math.max(0, Math.sin(t0 * Math.PI)), 1.35);
        const env1 = Math.pow(Math.max(0, Math.sin(t1 * Math.PI)), 1.35);
        const al = (0.14 + 0.20 * core);
        lines.push(v0[0], v0[1], v0[2], al * env0, basePh + frac * 0.9, t0, 0.085, 0.35 + 0.55 * Math.abs(frac * 2), 0.72);
        lines.push(v1[0], v1[1], v1[2], al * env1, basePh + frac * 0.9, t1, 0.085, 0.35 + 0.55 * Math.abs(frac * 2), 0.72);
      }
    }
  }

  return {
    bodyData: new Float32Array(bodyPts),
    bodyCount: bodyPts.length / 16,
    fringeData: new Float32Array(fringePts),
    fringeCount: fringePts.length / 16,
    lineData: new Float32Array(lines),
    lineVertexCount: lines.length / 9,
    motionMode: 0,
  };
}

/**
 * ORIGINAL BOTANICAL SCULPTURE #2 — "3D Radiant Spider Lily (Lycoris radiata / Ликорис)":
 * - Graceful S-curved slender jade stem crowned with sculpted spathe bracts & 3 sweeping arching strap leaves
 * - Radiant 3D umbel chandelier of 6 Spider Lily blossoms + 1 half-opening asymmetric side bud
 * - 36 long, slender, strongly recurved wavy-ruffled ribbon petals curling backward like luminous silk flames
 * - 42 iconic long upward-curling luminous stamens & pistils fanning far beyond the petals with sparkling jewel anthers
 * - 320 rising bioluminescent Higanbana ember-spores & soft bokeh spirit orbs
 * - 4 twin-braided vertical-helix calligraphic silk ribbons spiraling gracefully behind the stem & crown
 */
export function buildLycorisGeometry(): BouquetBuffers {
  const rand = createRng(20261241);
  const rnd = (a: number, b: number) => a + rand() * (b - a);
  const bodyPts: number[] = [];
  const fringePts: number[] = [];
  const pushPt = makePusher(bodyPts, fringePts, rand);
  const keyLight = norm3([-0.30, 0.58, 0.76]);

  const evalCubic = (p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): Vec3 => {
    const it = 1 - t;
    const b0 = it * it * it;
    const b1 = 3 * it * it * t;
    const b2 = 3 * it * t * t;
    const b3 = t * t * t;
    return [
      b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
      b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
      b0 * p0[2] + b1 * p1[2] + b2 * p2[2] + b3 * p3[2],
    ];
  };

  // --- 1. SLENDER S-CURVED JADE BOTANICAL STEM + SIDE PEDICELS ---
  const addStem = (
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    rStart: number,
    rEnd: number,
    stepsU: number,
    stepsA: number,
    phase: number,
    flexBase = 0.0,
    flexTop = 0.55
  ) => {
    for (let iu = 0; iu < stepsU; iu++) {
      for (let ia = 0; ia < stepsA; ia++) {
        const t = Math.min(0.999, (iu + 0.25 + 0.5 * rand()) / stepsU);
        const ang = ((ia + 0.25 + 0.5 * rand()) / stepsA) * Math.PI * 2;
        const c = evalCubic(p0, p1, p2, p3, t);
        const cNext = evalCubic(p0, p1, p2, p3, Math.min(1, t + 0.02));
        const tang = norm3([cNext[0] - c[0], cNext[1] - c[1], cNext[2] - c[2]]);
        const { right, up } = makeBasis(tang);
        const rad = (rStart * (1 - t) + rEnd * t) * (0.92 + 0.08 * rand());
        const nVec: Vec3 = [
          right[0] * Math.cos(ang) + up[0] * Math.sin(ang),
          right[1] * Math.cos(ang) + up[1] * Math.sin(ang),
          right[2] * Math.cos(ang) + up[2] * Math.sin(ang),
        ];
        const ndl = Math.max(0, dot3(nVec, keyLight));
        const rim = Math.pow(1 - Math.max(0, nVec[2]), 1.9) * 0.45;
        const shade = (0.50 + 0.72 * ndl + rim) * (0.88 + 0.16 * hash2(t * 48, ang * 10));
        const flex = flexBase + (flexTop - flexBase) * t;
        pushPt(
          [c[0] + nVec[0] * rad, c[1] + nVec[1] * rad, c[2] + nVec[2] * rad],
          5,
          shade,
          Math.min(1, 0.22 + 0.44 * ndl + 0.30 * t),
          0.98,
          rnd(3.6, 4.9),
          0.08 + t * 0.16,
          [0, 0.015 * t, 0],
          phase,
          flex,
          t
        );
      }
    }
  };

  const crownCenter: Vec3 = [0.02, 0.24, 0.06];
  addStem([-0.10, -1.44, -0.10], [-0.18, -0.84, -0.02], [0.12, -0.28, 0.04], [0.02, 0.20, 0.06], 0.046, 0.029, 98, 16, 0.3, 0.05, 0.48);

  // Three long sweeping calligraphic strap leaves curving gracefully outward at the base
  const addStrapLeaf = (
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    maxW: number,
    twist: number,
    phase: number
  ) => {
    const nu = 52;
    const nv = 12;
    for (let iu = 0; iu < nu; iu++) {
      for (let iv = 0; iv < nv; iv++) {
        const u = Math.min(0.998, (iu + 0.25 + 0.5 * rand()) / nu);
        const v = ((iv + 0.25 + 0.5 * rand()) / nv) * 2 - 1;
        const c = evalCubic(p0, p1, p2, p3, u);
        const cn = evalCubic(p0, p1, p2, p3, Math.min(1, u + 0.02));
        const tang = norm3([cn[0] - c[0], cn[1] - c[1], cn[2] - c[2]]);
        const { right, up } = makeBasis(tang);
        const a = twist + u * 0.55;
        const rV: Vec3 = [right[0] * Math.cos(a) + up[0] * Math.sin(a), right[1] * Math.cos(a) + up[1] * Math.sin(a), right[2] * Math.cos(a) + up[2] * Math.sin(a)];
        const uV: Vec3 = [-right[0] * Math.sin(a) + up[0] * Math.cos(a), -right[1] * Math.sin(a) + up[1] * Math.cos(a), -right[2] * Math.sin(a) + up[2] * Math.cos(a)];
        const w = maxW * Math.sin(Math.PI * Math.pow(u, 0.62)) * (1 - 0.32 * u * u);
        const cup = 0.018 * (1 - v * v) * Math.sin(u * Math.PI);
        const pos: Vec3 = [
          c[0] + rV[0] * v * w + uV[0] * cup,
          c[1] + rV[1] * v * w + uV[1] * cup,
          c[2] + rV[2] * v * w + uV[2] * cup,
        ];
        const midrib = Math.exp(-Math.pow(v / 0.16, 2));
        const ndl = Math.max(0, Math.abs(dot3(uV, keyLight)));
        pushPt(
          pos,
          5,
          (0.48 + 0.60 * ndl + 0.18 * midrib) * (0.75 + 0.25 * u),
          Math.min(1, 0.16 + 0.45 * midrib + 0.30 * Math.pow(u, 1.5)),
          0.96,
          rnd(3.2, 4.4),
          0.14 + u * 0.42,
          [rV[0] * 0.02 * u, 0.03 * u, 0.02 * u],
          phase,
          0.12 + u * 0.65,
          u
        );
      }
    }
  };
  addStrapLeaf([-0.10, -1.36, -0.08], [-0.46, -0.96, 0.02], [-0.74, -0.58, 0.08], [-0.88, -0.78, -0.02], 0.088, 0.35, 0.9);
  addStrapLeaf([-0.08, -1.32, -0.09], [0.34, -0.98, 0.00], [0.68, -0.62, 0.06], [0.84, -0.82, -0.04], 0.082, -0.45, 2.2);
  addStrapLeaf([-0.12, -1.16, -0.06], [-0.36, -0.66, -0.10], [-0.52, -0.26, -0.14], [-0.66, -0.34, -0.18], 0.062, 0.65, 3.6);

  // Subtle sculpted emerald spathe bracts cupping the crown base
  for (let br = 0; br < 4; br++) {
    const ba = br * (Math.PI * 0.5) + 0.4;
    const bx = Math.cos(ba);
    const bz = Math.sin(ba);
    for (let iu = 0; iu < 16; iu++) {
      for (let iv = 0; iv < 7; iv++) {
        const u = (iu + 0.3 + 0.4 * rand()) / 16;
        const v = ((iv + 0.3 + 0.4 * rand()) / 7) * 2 - 1;
        const w = 0.055 * (1 - u * 0.78) * Math.sin(Math.PI * Math.pow(u, 0.55));
        const r = 0.035 + u * 0.16;
        const y = 0.21 + 0.04 * Math.sin(u * Math.PI) - 0.13 * u * u;
        pushPt(
          [crownCenter[0] + bx * r - bz * v * w, y, crownCenter[2] + bz * r + bx * v * w],
          5,
          0.62 + 0.42 * (1 - u * 0.4),
          0.35 + 0.45 * u,
          0.95,
          rnd(2.8, 3.8),
          0.22,
          [bx * 0.02 * u, -0.015 * u, bz * 0.02 * u],
          br * 1.3,
          0.48,
          u
        );
      }
    }
  }

  // --- 2. ICONIC RADIANT SPIDER LILY BLOSSOM (6 RECURVED RUFFLED FLAME PETALS + 7 SWEEPING STAMENS!) ---
  const addLycorisBlossom = (
    origin: Vec3,
    axis: Vec3,
    scale: number,
    twist: number,
    bPhase: number,
    density = 1.0
  ) => {
    const { fwd, right, up } = makeBasis(axis);
    const petals = 6;
    const nu = Math.round(38 * density);
    const nv = Math.round(13 * density);

    // Glowing throat core cup uniting the 6 petals
    for (let i = 0; i < 65; i++) {
      const a = rand() * Math.PI * 2;
      const rr = scale * 0.055 * Math.sqrt(rand());
      const ff = scale * rnd(0.0, 0.07);
      pushPt(
        [
          origin[0] + fwd[0] * ff + (right[0] * Math.cos(a) + up[0] * Math.sin(a)) * rr,
          origin[1] + fwd[1] * ff + (right[1] * Math.cos(a) + up[1] * Math.sin(a)) * rr,
          origin[2] + fwd[2] * ff + (right[2] * Math.cos(a) + up[2] * Math.sin(a)) * rr,
        ],
        1,
        1.18,
        0.92,
        0.99,
        rnd(3.0, 4.3),
        0.18,
        [fwd[0] * 0.04, fwd[1] * 0.04, fwd[2] * 0.04],
        bPhase,
        0.55,
        0.1
      );
    }

    // 6 slender, crinkled-edge, dramatically recurved flame-ribbon petals
    for (let p = 0; p < petals; p++) {
      const ang = twist + (p * Math.PI * 2) / petals + rnd(-0.045, 0.045);
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const radDir: Vec3 = [right[0] * ca + up[0] * sa, right[1] * ca + up[1] * sa, right[2] * ca + up[2] * sa];
      const tanDir: Vec3 = [-right[0] * sa + up[0] * ca, -right[1] * sa + up[1] * ca, -right[2] * sa + up[2] * ca];

      const pLen = scale * rnd(0.60, 0.69);
      const pMaxW = scale * rnd(0.088, 0.106);
      const curlStrength = rnd(2.25, 2.75);
      const ruffleFreq = rnd(18.0, 23.0);
      const pPhase = bPhase + p * 0.88;

      const evalCenterAndNormal = (u: number): { c: Vec3; n: Vec3; rOut: Vec3 } => {
        const arc = u * pLen;
        const s1 = 0.05 * scale + arc * (0.86 - 0.56 * Math.pow(u, 1.55)) + 0.11 * pLen * Math.sin(u * Math.PI * 1.15);
        const f1 = arc * (0.58 * (1 - u * 1.38)) - 0.24 * pLen * Math.pow(u, 2.35) * (curlStrength / 2.5);
        const swirlT = 0.042 * pLen * Math.sin(u * Math.PI * 1.6 + pPhase) * Math.pow(u, 1.6);

        const c: Vec3 = [
          origin[0] + radDir[0] * s1 + fwd[0] * f1 + tanDir[0] * swirlT,
          origin[1] + radDir[1] * s1 + fwd[1] * f1 + tanDir[1] * swirlT,
          origin[2] + radDir[2] * s1 + fwd[2] * f1 + tanDir[2] * swirlT,
        ];
        const theta = 0.52 - curlStrength * Math.pow(u, 1.35);
        const n = norm3([
          -radDir[0] * Math.sin(theta) + fwd[0] * Math.cos(theta),
          -radDir[1] * Math.sin(theta) + fwd[1] * Math.cos(theta),
          -radDir[2] * Math.sin(theta) + fwd[2] * Math.cos(theta),
        ]);
        const rOut = norm3([
          radDir[0] * Math.cos(theta * 0.4) + fwd[0] * 0.25,
          radDir[1] * Math.cos(theta * 0.4) + fwd[1] * 0.25,
          radDir[2] * Math.cos(theta * 0.4) + fwd[2] * 0.25,
        ]);
        return { c, n, rOut };
      };

      const evalPos = (u: number, v: number): { pos: Vec3; nrm: Vec3; rOut: Vec3 } => {
        const { c, n, rOut } = evalCenterAndNormal(u);
        const env = Math.pow(Math.max(0.0, Math.sin(Math.PI * Math.pow(u, 0.72))), 0.68);
        const tipTaper = 1 - 0.55 * Math.pow(u, 2.2);
        const halfW = pMaxW * (0.14 + 0.86 * env) * tipTaper;

        const edgeWeight = Math.pow(Math.abs(v), 1.35);
        const ruffle = 0.032 * scale * Math.sin(u * ruffleFreq + pPhase + v * 1.1) * edgeWeight * Math.sin(Math.PI * Math.pow(u, 0.78));
        const convexArch = 0.018 * scale * (1 - v * v) * Math.sin(Math.PI * u);
        const nOff = ruffle + convexArch;
        const tOff = v * halfW;

        return {
          pos: [
            c[0] + tanDir[0] * tOff + n[0] * nOff,
            c[1] + tanDir[1] * tOff + n[1] * nOff,
            c[2] + tanDir[2] * tOff + n[2] * nOff,
          ],
          nrm: n,
          rOut,
        };
      };

      for (let iu = 0; iu < nu; iu++) {
        for (let iv = 0; iv < nv; iv++) {
          const u = Math.min(0.996, Math.pow((iu + 0.22 + 0.56 * rand()) / nu, 0.92));
          const vRaw = ((iv + 0.22 + 0.56 * rand()) / nv) * 2 - 1;
          const v = Math.sign(vRaw) * Math.pow(Math.abs(vRaw), 0.90);

          const { pos, nrm, rOut } = evalPos(u, v);
          const ndl = Math.max(0.12, Math.abs(dot3(nrm, keyLight)));
          const fresnel = Math.pow(1 - Math.abs(nrm[2]), 1.6) * 0.36;
          const grain = 0.92 + 0.16 * hash2(u * 62 + p * 9, v * 36);

          const throatMask = Math.exp(-Math.pow(u / 0.22, 2.0));
          const keelMask = Math.exp(-Math.pow(v / 0.17, 2.0)) * Math.sin(u * Math.PI);
          const edgeMask = Math.pow(Math.max(0, (Math.abs(v) - 0.64) / 0.36), 1.45);
          const tipMask = Math.pow(Math.max(0, (u - 0.72) / 0.28), 1.4);
          const rimAmt = Math.min(1, edgeMask * 0.88 + tipMask * 0.82);

          const shade = (0.54 + 0.66 * ndl + fresnel) * (0.72 + 0.28 * Math.min(1, u / 0.24)) * grain;
          let role = 0;
          let mixAmt = Math.min(1, 0.28 + 0.66 * Math.pow(u, 0.74) + 0.14 * ndl);
          let size = rnd(3.8, 5.1);

          if (throatMask > 0.44) {
            role = 1;
            mixAmt = throatMask * 0.90;
          } else if (rimAmt > 0.30) {
            role = 3;
            mixAmt = rimAmt;
            size = rnd(3.5, 4.7);
          } else if (keelMask > 0.72 && u > 0.18 && u < 0.82) {
            role = 2;
            mixAmt = keelMask * 0.56;
          }

          const bMag = Math.pow(u, 1.35) * 0.12 * scale;
          const bDir: Vec3 = [rOut[0] * bMag, rOut[1] * bMag, rOut[2] * bMag];
          const flex = Math.min(1, 0.48 + u * 0.52);
          pushPt(pos, role, shade, mixAmt, 0.98, size, 0.16 + u * 0.52, bDir, pPhase, flex, u, false);
        }
      }

      // Ethereal glowing cilia mist hugging the ruffled petal crests & hooked tips
      for (let w = 0; w < 28; w++) {
        const u = 0.24 + 0.76 * Math.pow(rand(), 0.70);
        const side = rand() < 0.5 ? -1 : 1;
        const { pos: ep, nrm, rOut } = evalPos(u, side * rnd(0.88, 1.0));
        const outD = norm3([tanDir[0] * side * 0.7 + nrm[0] * 0.45 + rOut[0] * 0.35, tanDir[1] * side * 0.7 + nrm[1] * 0.45 + rOut[1] * 0.35, tanDir[2] * side * 0.7 + nrm[2] * 0.45 + rOut[2] * 0.35]);
        const hLen = scale * rnd(0.032, 0.082);
        for (let s = 0; s < 3; s++) {
          const frac = (s + rand() * 0.5) / 3;
          pushPt(
            [ep[0] + outD[0] * hLen * frac, ep[1] + outD[1] * hLen * frac, ep[2] + outD[2] * hLen * frac],
            4,
            1.10,
            1 - frac * 0.4,
            Math.pow(1 - frac * 0.8, 1.3) * 0.44,
            rnd(2.0, 3.5),
            0.55 + frac * 0.65,
            [rOut[0] * 0.08 * u, rOut[1] * 0.08 * u, rOut[2] * 0.08 * u],
            pPhase,
            0.58 + u * 0.42,
            u,
            true
          );
        }
      }
    }

    // --- SIGNATURE SPIDER LILY FIREWORKS: 6 LONG ARCHING LUMINOUS STAMENS + 1 EXTRA-LONG PISTIL! ---
    const filamentCount = 7;
    for (let st = 0; st < filamentCount; st++) {
      const isPistil = st === filamentCount - 1;
      const a = isPistil
        ? twist + 0.25
        : twist + (st * Math.PI * 2) / 6 + Math.PI / 6 + rnd(-0.10, 0.10);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const spreadDir: Vec3 = [right[0] * ca + up[0] * sa, right[1] * ca + up[1] * sa, right[2] * ca + up[2] * sa];
      const fLen = scale * (isPistil ? rnd(1.02, 1.12) : rnd(0.84, 1.00));
      const fanAmt = isPistil ? 0.14 : rnd(0.32, 0.48);
      const upHook = rnd(0.24, 0.38) * scale;
      const steps = 34;
      let tip: Vec3 = [...origin] as Vec3;

      for (let k = 0; k < steps; k++) {
        const t = k / (steps - 1);
        const forwardDist = fLen * (0.94 * t - 0.08 * t * t * t);
        const radDist = fLen * fanAmt * Math.pow(t, 1.28);
        const worldUpCurve = upHook * Math.pow(t, 2.25) - 0.08 * scale * Math.sin(t * Math.PI);
        tip = [
          origin[0] + fwd[0] * forwardDist + spreadDir[0] * radDist,
          origin[1] + fwd[1] * forwardDist + spreadDir[1] * radDist + worldUpCurve,
          origin[2] + fwd[2] * forwardDist + spreadDir[2] * radDist,
        ];
        const bMag = Math.pow(t, 1.45) * 0.14 * scale;
        const bDir: Vec3 = [
          (fwd[0] * 0.55 + spreadDir[0] * 0.65) * bMag,
          (fwd[1] * 0.55 + spreadDir[1] * 0.65 + 0.35) * bMag,
          (fwd[2] * 0.55 + spreadDir[2] * 0.65) * bMag,
        ];
        pushPt(
          tip,
          t < 0.38 ? 1 : 3,
          0.98 + 0.34 * t,
          t < 0.38 ? 0.85 : 0.42 + 0.58 * t,
          0.96,
          (isPistil ? 2.5 : 2.15) - 0.45 * t + rand() * 0.45,
          0.26 + t * 0.78,
          bDir,
          bPhase + st * 0.42,
          0.56 + t * 0.44,
          t,
          false
        );
      }

      const beadPts = isPistil ? 14 : 18;
      for (let j = 0; j < beadPts; j++) {
        const pa = rand() * Math.PI * 2;
        const pb = Math.acos(rnd(-1, 1));
        const rr = scale * (isPistil ? 0.022 : 0.028) * Math.cbrt(rand());
        const bx = Math.sin(pb) * Math.cos(pa) * rr * 1.45;
        const by = Math.cos(pb) * rr * 0.85;
        const bz = Math.sin(pb) * Math.sin(pa) * rr;
        pushPt(
          [tip[0] + bx, tip[1] + by, tip[2] + bz],
          6,
          1.26,
          0.62 + 0.38 * rand(),
          0.99,
          rnd(2.6, 4.1),
          0.88,
          [fwd[0] * 0.09, fwd[1] * 0.09 + 0.06, fwd[2] * 0.09],
          bPhase + st * 0.42,
          0.98,
          1.0,
          false
        );
      }
      for (let h = 0; h < 3; h++) {
        pushPt(
          [tip[0] + rnd(-0.015, 0.015), tip[1] + rnd(-0.015, 0.015), tip[2] + rnd(-0.015, 0.015)],
          4,
          1.28,
          1.0,
          rnd(0.38, 0.62),
          rnd(5.2, 8.2),
          0.92,
          [fwd[0] * 0.09, fwd[1] * 0.09 + 0.06, fwd[2] * 0.09],
          bPhase + st * 0.42,
          0.98,
          1.0,
          true
        );
      }
    }
  };

  // Assemble the iconic 6-blossom 3D chandelier umbel crown
  const crownTilt = 0.36;
  const ctT = Math.cos(crownTilt);
  const stT = Math.sin(crownTilt);
  const rotTilt = (x: number, y: number, z: number): Vec3 => [
    x,
    y * ctT - z * stT,
    y * stT + z * ctT,
  ];

  const umbelCount = 6;
  for (let b = 0; b < umbelCount; b++) {
    const az = b * (Math.PI * 2) / umbelCount + 0.24;
    const elev = b % 2 === 0 ? 0.30 : 0.46;
    const rawDir: Vec3 = [
      Math.cos(az) * Math.cos(elev),
      Math.sin(elev),
      Math.sin(az) * Math.cos(elev),
    ];
    const dir = norm3(rotTilt(rawDir[0], rawDir[1], rawDir[2]));
    const pedLen = 0.145;
    const bloomPos: Vec3 = [
      crownCenter[0] + dir[0] * pedLen,
      crownCenter[1] + dir[1] * pedLen,
      crownCenter[2] + dir[2] * pedLen,
    ];
    addStem(
      crownCenter,
      [crownCenter[0] + dir[0] * 0.05, crownCenter[1] + dir[1] * 0.06, crownCenter[2] + dir[2] * 0.05],
      [crownCenter[0] + dir[0] * 0.10, crownCenter[1] + dir[1] * 0.11, crownCenter[2] + dir[2] * 0.10],
      bloomPos,
      0.018,
      0.014,
      12,
      8,
      b * 0.9,
      0.48,
      0.55
    );
    const scale = b % 2 === 0 ? 0.72 : 0.66;
    addLycorisBlossom(bloomPos, dir, scale, b * 0.58 + 0.15, b * 1.05, b % 2 === 0 ? 1.0 : 0.90);
  }

  // --- 3. GRACEFUL HALF-OPENING SIDE BUD FOR BOTANICAL ASYMMETRY ---
  const budBase: Vec3 = [0.06, -0.44, 0.03];
  const budOrigin: Vec3 = [0.44, -0.22, 0.14];
  addStem(budBase, [0.22, -0.40, 0.06], [0.36, -0.32, 0.11], budOrigin, 0.022, 0.014, 28, 10, 4.1, 0.25, 0.52);
  {
    const budAxis = norm3([0.74, 0.52, 0.42]);
    const { fwd, right, up } = makeBasis(budAxis);
    for (let iu = 0; iu < 24; iu++) {
      for (let ia = 0; ia < 16; ia++) {
        const u = (iu + 0.25 + 0.5 * rand()) / 24;
        const ang = ((ia + 0.25 + 0.5 * rand()) / 16) * Math.PI * 2 + u * 0.9;
        const r = 0.095 * Math.sin(Math.PI * Math.pow(u, 0.68)) * (1 - 0.35 * u * u);
        const rv: Vec3 = [right[0] * Math.cos(ang) + up[0] * Math.sin(ang), right[1] * Math.cos(ang) + up[1] * Math.sin(ang), right[2] * Math.cos(ang) + up[2] * Math.sin(ang)];
        const p: Vec3 = [budOrigin[0] + fwd[0] * u * 0.30 + rv[0] * r, budOrigin[1] + fwd[1] * u * 0.30 + rv[1] * r, budOrigin[2] + fwd[2] * u * 0.30 + rv[2] * r];
        const isPetal = u > 0.26;
        const isTip = u > 0.78;
        pushPt(
          p,
          isTip ? 3 : isPetal ? 0 : 5,
          0.66 + 0.54 * Math.max(0, dot3(rv, keyLight)),
          isTip ? 0.85 : isPetal ? 0.36 + 0.58 * u : 0.42,
          0.98,
          rnd(3.0, 4.2),
          0.26 + u * 0.28,
          [rv[0] * 0.04 * u, rv[1] * 0.04 * u, rv[2] * 0.04 * u],
          4.4,
          0.54,
          u
        );
      }
    }
    for (let w = 0; w < 4; w++) {
      const wa = (w * Math.PI * 2) / 4 + 0.3;
      const sd: Vec3 = [right[0] * Math.cos(wa) + up[0] * Math.sin(wa), right[1] * Math.cos(wa) + up[1] * Math.sin(wa), right[2] * Math.cos(wa) + up[2] * Math.sin(wa)];
      let wt: Vec3 = [...budOrigin] as Vec3;
      for (let k = 0; k < 14; k++) {
        const t = k / 13;
        wt = [
          budOrigin[0] + fwd[0] * (0.26 + t * 0.24) + sd[0] * 0.08 * t * t,
          budOrigin[1] + fwd[1] * (0.26 + t * 0.24) + sd[1] * 0.08 * t * t + 0.07 * t * t,
          budOrigin[2] + fwd[2] * (0.26 + t * 0.24) + sd[2] * 0.08 * t * t,
        ];
        pushPt(wt, 3, 1.12, 0.78, 0.96, rnd(1.7, 2.3), 0.55, [fwd[0] * 0.05, 0.04, fwd[2] * 0.05], 4.8 + w, 0.72, t);
      }
      for (let j = 0; j < 8; j++) {
        pushPt(
          [wt[0] + rnd(-0.012, 0.012), wt[1] + rnd(-0.012, 0.012), wt[2] + rnd(-0.012, 0.012)],
          6,
          1.25,
          0.88,
          0.99,
          rnd(2.4, 3.5),
          0.8,
          [fwd[0] * 0.06, 0.05, fwd[2] * 0.06],
          4.8 + w,
          0.82,
          1.0
        );
      }
    }
  }

  // --- 4. 320 RISING BIOLUMINESCENT HIGANBANA EMBER-LANTERNS & BOKEH ORBS ---
  for (let i = 0; i < 320; i++) {
    const isEmber = i < 120;
    const isBokeh = !isEmber && rand() < 0.19;
    const ang = rand() * Math.PI * 2;
    const rad = rnd(0.18, 1.32);
    const px = Math.cos(ang) * rad;
    const py = rnd(-1.46, 1.46);
    const pz = Math.sin(ang) * rad * 0.58 + rnd(-0.28, 0.44);
    pushPt(
      [px, py, pz],
      7,
      1.22,
      isEmber ? 0.24 : (rand() < 0.62 ? 1.0 : 0.0),
      isEmber ? rnd(0.52, 0.88) : isBokeh ? rnd(0.22, 0.44) : rnd(0.45, 0.90),
      isBokeh ? rnd(5.4, 8.8) : isEmber ? rnd(3.0, 5.2) : rnd(2.0, 4.2),
      rnd(0.55, 1.3),
      [Math.cos(ang) * 0.09, 0.15, Math.sin(ang) * 0.09],
      rand() * Math.PI * 2,
      rnd(0.45, 1.0),
      rnd(0.14, 0.36),
      true
    );
  }

  // --- 5. 4 TWIN-BRAIDED VERTICAL-HELIX CALLIGRAPHIC SILK RIBBONS ---
  const lines: number[] = [];
  const segsH = 26;
  for (let band = 0; band < 4; band++) {
    const baseAz = band * (Math.PI * 0.5) + 0.35;
    const basePh = band * 1.55;
    const threads = 13;
    for (let k = 0; k < threads; k++) {
      const frac = k / (threads - 1) - 0.5;
      const core = Math.exp(-frac * frac * 8.5);
      const al = 0.12 + 0.19 * core;
      for (let s = 0; s < segsH; s++) {
        const t0 = s / segsH;
        const t1 = (s + 1) / segsH;
        const evalHelix = (t: number): Vec3 => {
          const y = -1.38 + t * 2.68;
          const flare = 0.28 + 0.94 * Math.pow(Math.max(0, t), 1.45) + 0.14 * Math.sin(t * Math.PI * 2.2);
          const r = flare + frac * 0.14;
          const a = baseAz + t * Math.PI * 1.55 + frac * 0.18;
          return [Math.cos(a) * r, y + frac * 0.06, -0.44 - Math.abs(Math.sin(a)) * 0.24 + frac * 0.06];
        };
        const v0 = evalHelix(t0);
        const v1 = evalHelix(t1);
        const env0 = Math.pow(Math.max(0, Math.sin(t0 * Math.PI)), 1.30);
        const env1 = Math.pow(Math.max(0, Math.sin(t1 * Math.PI)), 1.30);
        const tint = 0.28 + 0.62 * Math.abs(frac * 2);
        lines.push(v0[0], v0[1], v0[2], al * env0, basePh + frac * 0.85, t0, 0.075, tint, 0.72);
        lines.push(v1[0], v1[1], v1[2], al * env1, basePh + frac * 0.85, t1, 0.075, tint, 0.72);
      }
    }
  }

  return {
    bodyData: new Float32Array(bodyPts),
    bodyCount: bodyPts.length / 16,
    fringeData: new Float32Array(fringePts),
    fringeCount: fringePts.length / 16,
    lineData: new Float32Array(lines),
    lineVertexCount: lines.length / 9,
    motionMode: 1,
  };
}

const POINT_VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aMeta;      // x=role, y=shade, z=mixAmt
attribute vec4 aVisual;    // x=alpha, y=size, z=phase, w=flutter
attribute vec3 aBloomDir;
attribute vec3 aDyn;       // x=bloomPhase, y=stemFlex, z=extra

uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uBeat;
uniform float uAspect;
uniform float uDpr;
uniform float uMotionMode; // 0=lotus rising swirl, 1=lycoris ascending ember-lantern spiral

uniform vec3 uPetalMain;
uniform vec3 uPetalDeep;
uniform vec3 uPetalSpot;
uniform vec3 uThroatGlow;
uniform vec3 uPollenWarm;
uniform vec3 uRimGlow;
uniform vec3 uFoliage;

varying vec3 vCol;
varying float vAlpha;

void main() {
  float role = aMeta.x;
  float shade = aMeta.y;
  float mixAmt = aMeta.z;

  float baseAlpha = aVisual.x;
  float baseSize = aVisual.y;
  float phase = aVisual.z;
  float flutter = aVisual.w;

  float bPhase = aDyn.x;
  float flex = aDyn.y;
  float extra = aDyn.z;

  vec3 pos = aPos;

  if (role > 6.5) {
    if (uMotionMode > 0.5) {
      // Lycoris (Spider Lily): luminous Higanbana ember-spores rising & gently fanning outward like floating lanterns!
      float cyc = fract((pos.y + 1.48) / 2.96 + uTime * extra * 0.19);
      pos.y = cyc * 2.96 - 1.48;
      float orbit = uTime * (0.92 + extra * 1.1) + phase;
      float fan = 1.0 + cyc * 0.24;
      pos.x = pos.x * fan + sin(orbit) * (0.16 + uMid * 0.12);
      pos.z += cos(orbit * 0.9) * (0.14 + uBass * 0.10);
      baseAlpha *= pow(max(0.0, sin(cyc * 3.14159)), 0.78) * (0.64 + 0.36 * sin(uTime * 4.2 + phase) + uBeat * 0.55);
    } else {
      // Lotus: glowing bioluminescent pollen fireflies spiraling gently upward from the golden heart!
      float cycle = fract((pos.y + 1.48) / 2.96 + uTime * extra * 0.14);
      pos.y = cycle * 2.96 - 1.48;
      float swirl = uTime * (0.72 + extra) + phase;
      pos.x += sin(swirl) * (0.13 + uMid * 0.09);
      pos.z += cos(swirl * 0.85) * (0.11 + uBass * 0.07);
      baseAlpha *= sin(cycle * 3.14159) * (0.68 + 0.32 * sin(uTime * 3.4 + phase) + uBeat * 0.45);
    }
  } else {
    float windWave = sin(pos.y * 1.45 + pos.x * 0.85 - uTime * 1.32 + bPhase * 0.4);
    float windGust = cos(pos.x * 1.10 - uTime * 0.76 + bPhase * 0.65);
    float flexPow = flex * flex;
    pos.x += (windWave * 0.052 + windGust * 0.026) * flexPow * (1.0 + uMid * 0.80);
    pos.z += (windGust * 0.044 - windWave * 0.022) * flexPow * (1.0 + uBass * 0.70);

    // Traveling organic petal-curl wave + staggered musical bass blooming!
    float petalRipple = sin(uTime * 1.85 - extra * 3.2 + bPhase) * 0.34;
    float breath = sin(uTime * 1.12 + bPhase) * 0.28 + petalRipple;
    float musicOpen = uBass * 1.75 + uBeat * 0.68;
    pos += aBloomDir * (breath + musicOpen);

    float fl = flutter * (0.012 + uMid * 0.022 + uBeat * 0.024);
    pos.x += sin(uTime * 2.35 + phase) * fl;
    pos.y += cos(uTime * 1.85 + phase * 1.3) * fl * 0.85;
    pos.z += sin(uTime * 1.60 + phase * 0.7) * fl;
  }

  // Slow graceful 3D orbital sway (Lotus floats meditatively; Lycoris rotates gently showing its 360° stamen crown!)
  float swayY = sin(uTime * 0.38) * (uMotionMode > 0.5 ? 0.34 : 0.26) + sin(uTime * 0.17) * 0.08;
  float swayX = cos(uTime * 0.29) * 0.075 + uBeat * 0.028;
  pos.y += sin(uTime * 0.68) * 0.032;

  float cy = cos(swayY);
  float sy = sin(swayY);
  vec3 r1 = vec3(pos.x * cy + pos.z * sy, pos.y, -pos.x * sy + pos.z * cy);

  float cx = cos(swayX);
  float sx = sin(swayX);
  vec3 r2 = vec3(r1.x, r1.y * cx - r1.z * sx, r1.y * sx + r1.z * cx);

  float camZ = 4.62;
  float persp = 2.48 / max(1.2, camZ - r2.z);
  gl_Position = vec4(r2.x * persp / uAspect, (r2.y + 0.03) * persp, -r2.z * 0.24, 1.0);

  vec3 col = vec3(1.0);
  if (role < 0.5) {
    col = mix(uPetalDeep, uPetalMain, mixAmt) * shade;
  } else if (role < 1.5) {
    vec3 baseP = mix(uPetalDeep, uPetalMain, 0.55);
    col = mix(baseP, uThroatGlow, mixAmt) * (shade * 0.62 + 0.50);
  } else if (role < 2.5) {
    col = mix(uPetalMain, uPetalSpot, mixAmt) * max(0.42, shade);
  } else if (role < 3.5) {
    col = mix(uPetalMain, uRimGlow, mixAmt * 0.88) * (shade * 0.68 + 0.36);
  } else if (role < 4.5) {
    col = mix(uPetalMain, uRimGlow, 0.72 + 0.28 * mixAmt) * (1.02 + uBeat * 0.25 + uMid * 0.15);
  } else if (role < 5.5) {
    col = mix(uFoliage * 0.52, uFoliage * 1.48 + vec3(0.08, 0.14, 0.04), mixAmt) * shade;
  } else if (role < 6.5) {
    col = mix(uPollenWarm * 0.78, uPollenWarm * 1.28, mixAmt) * (shade * 0.76 + 0.34) * (1.0 + uMid * 0.24);
  } else {
    // Role 7: glowing petal-tinted Higanbana embers (mixAmt ~0.24) or golden pollen fireflies!
    vec3 emberCol = mix(uPetalMain * 1.35, uThroatGlow * 1.25, 0.42);
    col = (mixAmt > 0.10 && mixAmt < 0.50)
      ? emberCol * (1.06 + uBeat * 0.35)
      : mix(uRimGlow, uPollenWarm * 1.35, mixAmt) * (1.10 + uBeat * 0.45);
  }

  float pulseSize = 1.0 + uBass * 0.10 + uBeat * flutter * 0.15;
  gl_PointSize = clamp(baseSize * persp * 1.66 * uDpr * pulseSize, 2.0, 15.5);

  float depthFade = clamp(0.84 + (r2.z + 1.0) * 0.17, 0.58, 1.15);
  vCol = min(vec3(1.16), col * depthFade * (1.0 + uBass * 0.07));
  vAlpha = baseAlpha * clamp(0.88 + (r2.z + 1.0) * 0.10, 0.45, 1.0);
}
`;

const POINT_FRAG_SRC = `
precision mediump float;
uniform float uHardCut;
varying vec3 vCol;
varying float vAlpha;

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float d2 = dot(uv, uv);
  if (d2 > 0.25) discard;
  if (uHardCut > 0.5) {
    if (d2 > 0.22) discard;
    float edge = smoothstep(0.22, 0.12, d2);
    float a = clamp(vAlpha * (0.78 + 0.22 * edge), 0.0, 1.0);
    gl_FragColor = vec4(vCol * a, a);
  } else {
    float soft = smoothstep(0.25, 0.02, d2);
    float a = vAlpha * soft;
    gl_FragColor = vec4(vCol * a, a);
  }
}
`;

const LINE_VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aSilk1; // x=alpha, y=phase, z=strandT (0..1)
attribute vec3 aSilk2; // x=waveAmp, y=tintMix, z=stemFlex

uniform float uTime;
uniform float uBass;
uniform float uMid;
uniform float uBeat;
uniform float uAspect;
uniform float uMotionMode;
uniform vec3 uRimGlow;
uniform vec3 uPetalMain;
uniform vec3 uThroatGlow;

varying vec3 vCol;
varying float vAlpha;

void main() {
  float baseAlpha = aSilk1.x;
  float phase = aSilk1.y;
  float t = aSilk1.z;

  float waveAmp = aSilk2.x;
  float tintMix = aSilk2.y;
  float flex = aSilk2.z;

  float isClosedRing = (uMotionMode < 0.5 && flex < 0.5) ? 1.0 : 0.0;
  float env = isClosedRing > 0.5 ? 1.0 : sin(t * 3.14159265);

  float travel1 = sin(t * 6.28318 * (isClosedRing > 0.5 ? 3.0 : 1.25) - uTime * 2.25 + phase);
  float travel2 = cos(t * 6.28318 * (isClosedRing > 0.5 ? 5.0 : 2.35) + uTime * 1.65 - phase * 1.3);
  float audioRip = 1.0 + uMid * 1.75 + uBeat * 1.40;

  vec3 pos = aPos;
  if (isClosedRing > 0.5) {
    // Gentle concentric water-ripple expansion on bass beat!
    float radialPulse = 1.0 + sin(uTime * 1.6 - phase) * 0.032 + uBass * 0.085 + uBeat * 0.045;
    pos.x *= radialPulse;
    pos.y += (travel1 * 0.6 + travel2 * 0.35) * waveAmp * 0.55 * audioRip;
  } else {
    pos.y += (travel1 * 0.68 + travel2 * 0.34) * waveAmp * env * audioRip;
    pos.z += (travel2 * 0.50 - travel1 * 0.32) * waveAmp * env * (1.0 + uBass * 1.25);
  }
  pos.y += sin(uTime * 0.68) * 0.032;

  float swayY = sin(uTime * 0.38) * (uMotionMode > 0.5 ? 0.34 : 0.26) + sin(uTime * 0.17) * 0.08;
  float swayX = cos(uTime * 0.29) * 0.075 + uBeat * 0.028;

  float cy = cos(swayY);
  float sy = sin(swayY);
  vec3 r1 = vec3(pos.x * cy + pos.z * sy, pos.y, -pos.x * sy + pos.z * cy);

  float cx = cos(swayX);
  float sx = sin(swayX);
  vec3 r2 = vec3(r1.x, r1.y * cx - r1.z * sx, r1.y * sx + r1.z * cx);

  float camZ = 4.62;
  float persp = 2.48 / max(1.2, camZ - r2.z);
  gl_Position = vec4(r2.x * persp / uAspect, (r2.y + 0.03) * persp, -r2.z * 0.24, 1.0);

  // Flowing iridescent light pulses gliding along every silk ribbon & water ripple ring
  float shimmer = 0.5 + 0.5 * sin(t * 6.28318 * (isClosedRing > 0.5 ? 2.0 : 1.5) - uTime * 3.1 + phase);
  float spark = pow(shimmer, 3.0);
  vec3 baseSilk = mix(uRimGlow, mix(uPetalMain, uThroatGlow, 0.32), tintMix * 0.60);
  vec3 pulseTint = mix(uRimGlow, uThroatGlow, 0.42);
  vCol = mix(baseSilk, pulseTint * 1.24, spark * 0.62) * (0.94 + 0.34 * shimmer + uBeat * 0.30);
  vAlpha = clamp(baseAlpha * (0.66 + 0.68 * shimmer + 0.45 * spark) * (0.95 + uMid * 0.62 + uBeat * 0.42), 0.0, 0.80);
}
`;

const LINE_FRAG_SRC = `
precision mediump float;
varying vec3 vCol;
varying float vAlpha;

void main() {
  gl_FragColor = vec4(vCol * vAlpha, vAlpha);
}
`;

function compileProgram(gl: WebGLRenderingContext, vsSrc: string, fsSrc: string): WebGLProgram | null {
  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };
  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) return null;
  const prog = gl.createProgram();
  if (!prog) return null;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

function decimatePoints(src: Float32Array, count: number, strideFloats: number, step: number): { data: Float32Array; count: number } {
  const outCount = Math.ceil(count / step);
  const out = new Float32Array(outCount * strideFloats);
  let dst = 0;
  for (let i = 0; i < count; i += step) {
    const off = i * strideFloats;
    out.set(src.subarray(off, off + strideFloats), dst);
    dst += strideFloats;
  }
  return { data: out, count: outCount };
}

const geometryCache: Partial<Record<string, BouquetBuffers>> = {};
function getGeometry(variant: BotanicalFlowerVariant, lite: boolean): BouquetBuffers {
  const fullKey = `${variant}:full`;
  if (!geometryCache[fullKey]) {
    geometryCache[fullKey] = variant === 'lycoris' ? buildLycorisGeometry() : buildLotusGeometry();
  }
  const full = geometryCache[fullKey]!;
  if (!lite) return full;

  const liteKey = `${variant}:lite`;
  if (!geometryCache[liteKey]) {
    // 50% vertex & fragment reduction for eco mode / secondary monitors (paired with 1.28x sprite scale -> zero holes!)
    const b = decimatePoints(full.bodyData, full.bodyCount, 16, 2);
    const f = decimatePoints(full.fringeData, full.fringeCount, 16, 2);
    geometryCache[liteKey] = {
      bodyData: b.data,
      bodyCount: b.count,
      fringeData: f.data,
      fringeCount: f.count,
      lineData: full.lineData,
      lineVertexCount: full.lineVertexCount,
      motionMode: full.motionMode,
    };
  }
  return geometryCache[liteKey]!;
}

function lerpRgb(cur: Rgb, dst: Rgb, k: number) {
  cur[0] += (dst[0] - cur[0]) * k;
  cur[1] += (dst[1] - cur[1]) * k;
  cur[2] += (dst[2] - cur[2]) * k;
}

export const LilyVisualizerCanvas: React.FC<LilyVisualizerCanvasProps> = ({
  variant = 'lotus',
  sensitivity,
  ecoFps,
  accentHex,
  isPlaying,
  spectrumRef,
  audioWakeRef,
  paused,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasKey, setCanvasKey] = useState(0);
  const [contextLost, setContextLost] = useState(false);
  const targetPalette = useMemo(() => computeTrackBotanicalPalette(accentHex, variant), [accentHex, variant]);
  const targetPaletteRef = useRef<BotanicalPalette>(targetPalette);
  targetPaletteRef.current = targetPalette;

  const sensRef = useRef(sensitivity);
  sensRef.current = sensitivity;
  const playingRef = useRef(isPlaying);
  playingRef.current = isPlaying;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const stopLoopRef = useRef<(() => void) | null>(null);

  // Pause/resume ONLY the frame scheduler (NEVER destroy/lose the WebGL context on pause -> zero grey ☹ canvas!)
  useEffect(() => {
    if (paused) {
      stopLoopRef.current?.();
    } else {
      wakeLoopRef.current?.();
    }
  }, [paused]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
      stopLoopRef.current?.();
    };
    const onContextRestored = () => {
      setContextLost(false);
      setCanvasKey((k) => k + 1);
    };
    canvas.addEventListener('webglcontextlost', onContextLost, false);
    canvas.addEventListener('webglcontextrestored', onContextRestored, false);

    // Point sprites are already smoothstep alpha anti-aliased -> antialias:false + capped DPR cuts MX150 VRAM bandwidth ~4x!
    const dpr = ecoFps ? 0.92 : Math.min(1.3, window.devicePixelRatio || 1);
    const spriteDpr = ecoFps ? dpr * 1.32 : dpr;
    const cssW = 470;
    const cssH = 510;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: true,
      premultipliedAlpha: true,
      powerPreference: 'default',
    });
    if (!gl || gl.isContextLost()) {
      setContextLost(true);
      const retryTid = window.setTimeout(() => setCanvasKey((k) => k + 1), 650);
      return () => {
        window.clearTimeout(retryTid);
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
      };
    }
    setContextLost(false);

    const ptProg = compileProgram(gl, POINT_VERT_SRC, POINT_FRAG_SRC);
    const lnProg = compileProgram(gl, LINE_VERT_SRC, LINE_FRAG_SRC);
    if (!ptProg || !lnProg) {
      return () => {
        canvas.removeEventListener('webglcontextlost', onContextLost);
        canvas.removeEventListener('webglcontextrestored', onContextRestored);
      };
    }

    const geom = getGeometry(variant, ecoFps);

    const bodyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bodyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, geom.bodyData, gl.STATIC_DRAW);

    const fringeBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, fringeBuf);
    gl.bufferData(gl.ARRAY_BUFFER, geom.fringeData, gl.STATIC_DRAW);

    const lineBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
    gl.bufferData(gl.ARRAY_BUFFER, geom.lineData, gl.STATIC_DRAW);

    const ptStride = 16 * 4;
    const locPos = gl.getAttribLocation(ptProg, 'aPos');
    const locMeta = gl.getAttribLocation(ptProg, 'aMeta');
    const locVis = gl.getAttribLocation(ptProg, 'aVisual');
    const locBloom = gl.getAttribLocation(ptProg, 'aBloomDir');
    const locDyn = gl.getAttribLocation(ptProg, 'aDyn');

    const uPtTime = gl.getUniformLocation(ptProg, 'uTime');
    const uPtBass = gl.getUniformLocation(ptProg, 'uBass');
    const uPtMid = gl.getUniformLocation(ptProg, 'uMid');
    const uPtBeat = gl.getUniformLocation(ptProg, 'uBeat');
    const uPtAspect = gl.getUniformLocation(ptProg, 'uAspect');
    const uPtDpr = gl.getUniformLocation(ptProg, 'uDpr');
    const uPtMotion = gl.getUniformLocation(ptProg, 'uMotionMode');
    const uPtHardCut = gl.getUniformLocation(ptProg, 'uHardCut');
    const uPtPetalMain = gl.getUniformLocation(ptProg, 'uPetalMain');
    const uPtPetalDeep = gl.getUniformLocation(ptProg, 'uPetalDeep');
    const uPtPetalSpot = gl.getUniformLocation(ptProg, 'uPetalSpot');
    const uPtThroatGlow = gl.getUniformLocation(ptProg, 'uThroatGlow');
    const uPtPollenWarm = gl.getUniformLocation(ptProg, 'uPollenWarm');
    const uPtRimGlow = gl.getUniformLocation(ptProg, 'uRimGlow');
    const uPtFoliage = gl.getUniformLocation(ptProg, 'uFoliage');

    const lnStride = 9 * 4;
    const locLPos = gl.getAttribLocation(lnProg, 'aPos');
    const locLS1 = gl.getAttribLocation(lnProg, 'aSilk1');
    const locLS2 = gl.getAttribLocation(lnProg, 'aSilk2');
    const uLnTime = gl.getUniformLocation(lnProg, 'uTime');
    const uLnBass = gl.getUniformLocation(lnProg, 'uBass');
    const uLnMid = gl.getUniformLocation(lnProg, 'uMid');
    const uLnBeat = gl.getUniformLocation(lnProg, 'uBeat');
    const uLnAspect = gl.getUniformLocation(lnProg, 'uAspect');
    const uLnMotion = gl.getUniformLocation(lnProg, 'uMotionMode');
    const uLnRimGlow = gl.getUniformLocation(lnProg, 'uRimGlow');
    const uLnPetalMain = gl.getUniformLocation(lnProg, 'uPetalMain');
    const uLnThroatGlow = gl.getUniformLocation(lnProg, 'uThroatGlow');

    const curPal: BotanicalPalette = {
      petalMain: [...targetPaletteRef.current.petalMain] as Rgb,
      petalDeep: [...targetPaletteRef.current.petalDeep] as Rgb,
      petalSpot: [...targetPaletteRef.current.petalSpot] as Rgb,
      throatGlow: [...targetPaletteRef.current.throatGlow] as Rgb,
      pollenWarm: [...targetPaletteRef.current.pollenWarm] as Rgb,
      rimGlow: [...targetPaletteRef.current.rimGlow] as Rgb,
      foliage: [...targetPaletteRef.current.foliage] as Rgb,
    };

    const bindPointBuffer = (buf: WebGLBuffer | null) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      if (locPos >= 0) {
        gl.enableVertexAttribArray(locPos);
        gl.vertexAttribPointer(locPos, 3, gl.FLOAT, false, ptStride, 0);
      }
      if (locMeta >= 0) {
        gl.enableVertexAttribArray(locMeta);
        gl.vertexAttribPointer(locMeta, 3, gl.FLOAT, false, ptStride, 3 * 4);
      }
      if (locVis >= 0) {
        gl.enableVertexAttribArray(locVis);
        gl.vertexAttribPointer(locVis, 4, gl.FLOAT, false, ptStride, 6 * 4);
      }
      if (locBloom >= 0) {
        gl.enableVertexAttribArray(locBloom);
        gl.vertexAttribPointer(locBloom, 3, gl.FLOAT, false, ptStride, 10 * 4);
      }
      if (locDyn >= 0) {
        gl.enableVertexAttribArray(locDyn);
        gl.vertexAttribPointer(locDyn, 3, gl.FLOAT, false, ptStride, 13 * 4);
      }
    };

    const aspect = cssW / cssH;
    const activeFrameMs = ecoFps ? 40 : 18;
    const idleFrameMs = 110; // ~9 FPS calm idle breath when music is stopped/silent!
    let rafId = 0;
    let timerId = 0;
    let lastDraw = 0;
    let lastNow = performance.now();
    let simTime = 0;
    let smoothBass = 0;
    let smoothMid = 0;
    let smoothBeat = 0;
    let disposed = false;

    const scheduleNext = (delayMs: number) => {
      if (disposed) return;
      if (delayMs >= 34) {
        timerId = window.setTimeout(() => {
          timerId = 0;
          if (!disposed) rafId = requestAnimationFrame(render);
        }, delayMs - 8);
      } else {
        rafId = requestAnimationFrame(render);
      }
    };

    const render = (now: number) => {
      rafId = 0;
      if (disposed || pausedRef.current || gl.isContextLost()) return;
      const spec = spectrumRef.current;
      const isIdle = !playingRef.current && spec.isSilent && smoothBass < 0.01 && smoothBeat < 0.01;
      const minFrameMs = isIdle ? idleFrameMs : activeFrameMs;
      if (now - lastDraw < minFrameMs - 2) {
        scheduleNext(minFrameMs);
        return;
      }
      lastDraw = now;

      const dt = Math.min(0.12, Math.max(0.004, (now - lastNow) / 1000));
      lastNow = now;

      const sens = Math.max(0.25, Math.min(2.5, sensRef.current || 1));
      const activeAudio = playingRef.current && !spec.isSilent;
      const rawBass = activeAudio ? Math.min(1, (spec.bass || 0) * sens) : 0;
      const rawMid = activeAudio ? Math.min(1, (spec.mid || 0) * sens) : 0;
      const rawBeat = activeAudio ? Math.min(1, (spec.beat || 0) * sens) : 0;

      smoothBass += (rawBass - smoothBass) * (rawBass > smoothBass ? 0.36 : 0.12);
      smoothMid += (rawMid - smoothMid) * (rawMid > smoothMid ? 0.34 : 0.14);
      smoothBeat += (rawBeat - smoothBeat) * (rawBeat > smoothBeat ? 0.48 : 0.16);

      // Gentle motion even while paused, extra vivid speed when music plays!
      simTime += dt * (playingRef.current ? 1.0 + smoothBass * 0.25 : 0.42);

      // Smooth ~1.5s liquid palette crossfade whenever track accent color changes
      const dst = targetPaletteRef.current;
      const blendK = Math.min(1, dt * 2.2);
      lerpRgb(curPal.petalMain, dst.petalMain, blendK);
      lerpRgb(curPal.petalDeep, dst.petalDeep, blendK);
      lerpRgb(curPal.petalSpot, dst.petalSpot, blendK);
      lerpRgb(curPal.throatGlow, dst.throatGlow, blendK);
      lerpRgb(curPal.pollenWarm, dst.pollenWarm, blendK);
      lerpRgb(curPal.rimGlow, dst.rimGlow, blendK);
      lerpRgb(curPal.foliage, dst.foliage, blendK);

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clearDepth(1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      // STRICT premultiplied normal alpha blend (NEVER additive ONE,ONE on overlapping silk lines!)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      // PASS 1: Living Silk Ripples / Breeze Ribbons (strictly behind depth-buffered flower body!)
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.useProgram(lnProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, lineBuf);
      if (locLPos >= 0) {
        gl.enableVertexAttribArray(locLPos);
        gl.vertexAttribPointer(locLPos, 3, gl.FLOAT, false, lnStride, 0);
      }
      if (locLS1 >= 0) {
        gl.enableVertexAttribArray(locLS1);
        gl.vertexAttribPointer(locLS1, 3, gl.FLOAT, false, lnStride, 3 * 4);
      }
      if (locLS2 >= 0) {
        gl.enableVertexAttribArray(locLS2);
        gl.vertexAttribPointer(locLS2, 3, gl.FLOAT, false, lnStride, 6 * 4);
      }
      if (locBloom >= 0) gl.disableVertexAttribArray(locBloom);
      if (locDyn >= 0) gl.disableVertexAttribArray(locDyn);

      gl.uniform1f(uLnTime, simTime);
      gl.uniform1f(uLnBass, smoothBass);
      gl.uniform1f(uLnMid, smoothMid);
      gl.uniform1f(uLnBeat, smoothBeat);
      gl.uniform1f(uLnAspect, aspect);
      gl.uniform1f(uLnMotion, geom.motionMode);
      gl.uniform3fv(uLnRimGlow, curPal.rimGlow);
      gl.uniform3fv(uLnPetalMain, curPal.petalMain);
      gl.uniform3fv(uLnThroatGlow, curPal.throatGlow);
      gl.drawArrays(gl.LINES, 0, geom.lineVertexCount);

      // PASS 2: Solid depth-buffered velvety flower sculpture (hard-cut anti-aliased cores)
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.depthMask(true);
      gl.useProgram(ptProg);
      bindPointBuffer(bodyBuf);
      gl.uniform1f(uPtTime, simTime);
      gl.uniform1f(uPtBass, smoothBass);
      gl.uniform1f(uPtMid, smoothMid);
      gl.uniform1f(uPtBeat, smoothBeat);
      gl.uniform1f(uPtAspect, aspect);
      gl.uniform1f(uPtDpr, spriteDpr);
      gl.uniform1f(uPtMotion, geom.motionMode);
      gl.uniform1f(uPtHardCut, 1.0);
      gl.uniform3fv(uPtPetalMain, curPal.petalMain);
      gl.uniform3fv(uPtPetalDeep, curPal.petalDeep);
      gl.uniform3fv(uPtPetalSpot, curPal.petalSpot);
      gl.uniform3fv(uPtThroatGlow, curPal.throatGlow);
      gl.uniform3fv(uPtPollenWarm, curPal.pollenWarm);
      gl.uniform3fv(uPtRimGlow, curPal.rimGlow);
      gl.uniform3fv(uPtFoliage, curPal.foliage);
      gl.drawArrays(gl.POINTS, 0, geom.bodyCount);

      // PASS 3: Ethereal frosted cilia halos, drifting embers & bokeh fireflies (depthMask = false)
      gl.depthMask(false);
      bindPointBuffer(fringeBuf);
      gl.uniform1f(uPtHardCut, 0.0);
      gl.drawArrays(gl.POINTS, 0, geom.fringeCount);
      gl.depthMask(true);
      scheduleNext(isIdle ? idleFrameMs : activeFrameMs);
    };

    const stopLoop = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (timerId) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
    };

    const wake = () => {
      if (disposed || pausedRef.current || gl.isContextLost()) return;
      if (timerId) {
        window.clearTimeout(timerId);
        timerId = 0;
      }
      lastNow = performance.now();
      if (!rafId) rafId = requestAnimationFrame(render);
    };
    wakeLoopRef.current = wake;
    stopLoopRef.current = stopLoop;
    const wakeSet = audioWakeRef.current;
    wakeSet.add(wake);
    if (!pausedRef.current) rafId = requestAnimationFrame(render);

    return () => {
      disposed = true;
      if (wakeLoopRef.current === wake) wakeLoopRef.current = null;
      if (stopLoopRef.current === stopLoop) stopLoopRef.current = null;
      wakeSet.delete(wake);
      stopLoop();
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      if (!gl.isContextLost()) {
        gl.deleteBuffer(bodyBuf);
        gl.deleteBuffer(fringeBuf);
        gl.deleteBuffer(lineBuf);
        gl.deleteProgram(ptProg);
        gl.deleteProgram(lnProg);
      }
    };
  }, [variant, ecoFps, canvasKey, spectrumRef, audioWakeRef]);

  return (
    <canvas
      key={canvasKey}
      ref={canvasRef}
      style={{
        width: 470,
        height: 510,
        display: 'block',
        pointerEvents: 'none',
        opacity: contextLost ? 0 : 1,
        transition: 'opacity 0.25s ease',
      }}
    />
  );
};
