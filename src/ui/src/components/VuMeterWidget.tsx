import React, { useEffect, useRef } from 'react';
import type { AudioSpectrum, UiLanguage } from '../types/aura';
import { formatAppName, getLocale } from '../utils/i18n';

interface VuMeterWidgetProps {
  accentHex: string;
  accentRgb: string;
  appName: string;
  isPlaying: boolean;
  ecoFps: boolean;
  lang?: UiLanguage;
  spectrumRef: React.MutableRefObject<AudioSpectrum>;
  audioWakeRef: React.MutableRefObject<Set<() => void>>;
  paused: boolean;
}

/**
 * Brand-new Neo-Analog Studio Signal Deck / Live VU Meter Widget.
 * Mutates bar widths directly via DOM refs (ZERO React re-renders!) and auto-sleeps in silence.
 */
export const VuMeterWidget: React.FC<VuMeterWidgetProps> = ({
  accentHex,
  accentRgb,
  appName,
  isPlaying,
  ecoFps,
  lang,
  spectrumRef,
  audioWakeRef,
  paused,
}) => {
  const t = getLocale(lang);
  const formattedApp = formatAppName(appName, lang);
  const bassBarRef = useRef<HTMLDivElement | null>(null);
  const midBarRef = useRef<HTMLDivElement | null>(null);
  const highBarRef = useRef<HTMLDivElement | null>(null);
  const beatDotRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (paused) return;
    let rafId = 0;
    let running = false;
    let lastMs = 0;
    let sb = 0, sm = 0, st = 0, sk = 0;
    const interval = ecoFps ? 40 : 20;

    const tick = (now: number) => {
      rafId = 0;
      if (now - lastMs < interval) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      lastMs = now;

      const s = spectrumRef.current;
      const tb = s.isSilent ? 0 : s.bass;
      const tm = s.isSilent ? 0 : s.mid;
      const tt = s.isSilent ? 0 : s.treble;
      const tk = s.isSilent ? 0 : s.beat;

      sb += (tb - sb) * 0.45;
      sm += (tm - sm) * 0.45;
      st += (tt - st) * 0.45;
      sk += (tk - sk) * 0.55;

      if (sb < 0.005) sb = 0;
      if (sm < 0.005) sm = 0;
      if (st < 0.005) st = 0;
      if (sk < 0.005) sk = 0;

      if (bassBarRef.current) bassBarRef.current.style.transform = `scaleX(${Math.min(1, sb * 1.35).toFixed(3)})`;
      if (midBarRef.current) midBarRef.current.style.transform = `scaleX(${Math.min(1, sm * 1.45).toFixed(3)})`;
      if (highBarRef.current) highBarRef.current.style.transform = `scaleX(${Math.min(1, st * 1.55).toFixed(3)})`;
      if (beatDotRef.current) {
        beatDotRef.current.style.opacity = (0.28 + sk * 0.72).toFixed(2);
        beatDotRef.current.style.transform = `scale(${(1 + sk * 0.45).toFixed(2)})`;
      }

      if (sb > 0 || sm > 0 || st > 0 || sk > 0 || !s.isSilent) {
        rafId = requestAnimationFrame(tick);
      } else {
        running = false;
      }
    };

    const wake = () => {
      if (!running) {
        running = true;
        rafId = requestAnimationFrame(tick);
      }
    };

    wake();
    audioWakeRef.current.add(wake);
    return () => {
      audioWakeRef.current.delete(wake);
      if (rafId) cancelAnimationFrame(rafId);
      running = false;
    };
  }, [ecoFps, spectrumRef, audioWakeRef, paused]);

  return (
    <div
      className="glass-pill"
      style={{
        width: 214,
        borderRadius: 14,
        padding: '8px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        pointerEvents: 'none',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.04em', color: 'rgba(255,255,255,0.72)' }}>
          {formattedApp ? formattedApp.slice(0, 15) : t.vuAudio}
        </span>
        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <span style={{ fontSize: 9.5, fontWeight: 600, color: isPlaying ? '#34d399' : 'rgba(255,255,255,0.45)' }}>
            {isPlaying ? t.statusPlaying : t.statusPaused}
          </span>
          <div
            ref={beatDotRef}
            style={{
              width: 7,
              height: 7,
              borderRadius: '50%',
              background: accentHex,
              opacity: 0.3,
              willChange: 'transform, opacity',
            }}
          />
        </div>
      </div>

      {(
        [
          [t.vuLow, bassBarRef, accentHex],
          [t.vuMid, midBarRef, `rgba(${accentRgb}, 0.78)`],
          [t.vuHigh, highBarRef, '#e2e8f0'],
        ] as const
      ).map(([lbl, ref, col]) => (
        <div key={lbl} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ width: 32, fontSize: 9.5, fontWeight: 600, color: 'rgba(255,255,255,0.52)' }}>
            {lbl}
          </span>
          <div style={{ flex: 1, height: 5, borderRadius: 999, background: 'rgba(255,255,255,0.09)', overflow: 'hidden' }}>
            <div
              ref={ref}
              style={{
                width: '100%',
                height: '100%',
                borderRadius: 999,
                background: col,
                transformOrigin: 'left center',
                transform: 'scaleX(0.02)',
                willChange: 'transform',
              }}
            />
          </div>
        </div>
      ))}
    </div>
  );
};
