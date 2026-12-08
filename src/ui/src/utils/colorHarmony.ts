function hexToHsl(hex: string): [number, number, number] {
  const clean = (hex || '#f43f5e').replace('#', '');
  const full =
    clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  const r = (Number.isNaN(n) ? 244 : (n >> 16) & 255) / 255;
  const g = (Number.isNaN(n) ? 63 : (n >> 8) & 255) / 255;
  const b = (Number.isNaN(n) ? 94 : n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return [h * 360, s * 100, l * 100];
}

export interface CoverColorHarmony {
  core: string;
  warmShift: string;
  coolShift: string;
  pastel: string;
  pureWhite: string;
  cursorPrimary: string;
  cursorAlt: string;
  pillBg: string;
  pillText: string;
  stroke: string;
}

/**
 * Generates a vibrant, cohesive analogous palette locked to the track's chosen accent color
 * (album cover, Windows system accent, or custom color) with sleek silver-ice fallback for neutral covers.
 */
export function computeCoverColorHarmony(accentHex: string): CoverColorHarmony {
  const [rawH, rawS] = hexToHsl(accentHex);
  if (rawS < 12) {
    return {
      core: '#e2e8f0',
      warmShift: '#cbd5e1',
      coolShift: '#c7d2fe',
      pastel: '#f1f5f9',
      pureWhite: '#ffffff',
      cursorPrimary: '#f8fafc',
      cursorAlt: '#a5b4fc',
      pillBg: '#f8fafc',
      pillText: '#090b12',
      stroke: 'rgba(241, 245, 249, 0.90)',
    };
  }

  const h = Math.round(rawH);
  const s = Math.max(64, Math.min(96, Math.round(rawS * 1.13)));
  const hPlus = (h + 24) % 360;
  const hMinus = (h + 336) % 360;

  return {
    core: `hsl(${h}, ${s}%, 67%)`,
    warmShift: `hsl(${hPlus}, ${Math.min(96, s + 4)}%, 73%)`,
    coolShift: `hsl(${hMinus}, ${Math.max(58, s - 5)}%, 75%)`,
    pastel: `hsl(${h}, ${Math.max(42, Math.round(s * 0.6))}%, 87%)`,
    pureWhite: '#ffffff',
    cursorPrimary: `hsl(${h}, ${Math.min(98, s + 6)}%, 62%)`,
    cursorAlt: `hsl(${hPlus}, ${Math.min(98, s + 8)}%, 66%)`,
    pillBg: `hsl(${h}, ${Math.min(98, s + 4)}%, 60%)`,
    pillText: '#08090e',
    stroke: `hsla(${h}, ${s}%, 76%, 0.92)`,
  };
}
