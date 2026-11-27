export interface ExtractedPalette {
  primary: string;
  secondary: string;
  glowRgb: string;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return '#' + [clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('');
}

export function hexToRgbString(hex: string): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '255, 122, 51';
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return '255, 122, 51';
  return `${r}, ${g}, ${b}`;
}

export function extractPaletteFromImage(imageUrl: string): Promise<ExtractedPalette | null> {
  return new Promise((resolve) => {
    if (!imageUrl) {
      resolve(null);
      return;
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const size = 36;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let bestR = 255, bestG = 122, bestB = 51, bestScore = -1;
        let secR = 130, secG = 90, secB = 255, secScore = -1;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 180) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const lum = (max + min) / 510;
          const sat = max === 0 ? 0 : (max - min) / max;

          // Favor vibrant mid-bright hues that glow beautifully on dark OLED surfaces
          if (lum < 0.14 || lum > 0.90) continue;
          const score = sat * 2.2 + (1 - Math.abs(lum - 0.54)) * 1.1;

          if (score > bestScore) {
            bestScore = score;
            bestR = r;
            bestG = g;
            bestB = b;
          } else {
            const dist = Math.abs(r - bestR) + Math.abs(g - bestG) + Math.abs(b - bestB);
            if (dist > 110 && score > secScore) {
              secScore = score;
              secR = r;
              secG = g;
              secB = b;
            }
          }
        }

        // Lift slightly if too dark
        const boost = (r: number, g: number, b: number) => {
          const m = Math.max(r, g, b, 1);
          const factor = m < 170 ? 190 / m : 1;
          return [Math.min(255, r * factor), Math.min(255, g * factor), Math.min(255, b * factor)] as const;
        };

        const [pr, pg, pb] = boost(bestR, bestG, bestB);
        const [sr, sg, sb] = boost(secR, secG, secB);

        resolve({
          primary: rgbToHex(pr, pg, pb),
          secondary: rgbToHex(sr, sg, sb),
          glowRgb: `${Math.round(pr)}, ${Math.round(pg)}, ${Math.round(pb)}`,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = imageUrl;
  });
}
