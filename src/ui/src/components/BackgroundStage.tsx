import React, { useEffect, useRef, useState } from 'react';
import type { BackgroundStyle, BgPattern } from '../types/aura';

interface BackgroundStageProps {
  styleMode: BackgroundStyle;
  bgPattern: BgPattern;
  bgDim: number;
  bgBlur: number;
  accentRgb: string;
  secondaryHex: string;
  coverUrl: string;
  customBgUrl: string;
  paused?: boolean;
}

// Lightweight inline SVG film-grain texture (0% CPU, cached once by Chromium GPU compositor)
const FILM_GRAIN_SVG =
  "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.55'/%3E%3C/svg%3E\")";

/**
 * Zero-CPU GPU-composited studio backgrounds with customizable texture pattern, dim, and blur.
 */
export const BackgroundStage: React.FC<BackgroundStageProps> = React.memo(
  ({ styleMode, bgPattern, bgDim, bgBlur, accentRgb, secondaryHex, coverUrl, customBgUrl, paused = false }) => {
    const isVideoCustom = /\.(mp4|webm)(\?|$)/i.test(customBgUrl);
    const clampedDim = Math.max(0, Math.min(0.9, bgDim ?? 0.45));
    const clampedBlur = Math.max(0, Math.min(1, bgBlur ?? 0.55));
    const customBlurPx = Math.round(clampedBlur * 20);
    const coverBrightness = Math.max(0.16, 0.86 - clampedDim * 0.72);
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const [bakedAuraUrl, setBakedAuraUrl] = useState<string>('');

    // Bake blurred album cover ONCE into a tiny 64x64 offscreen canvas (eliminates full-screen 40-64px GPU blur!)
    useEffect(() => {
      if (styleMode !== 'aura' || !coverUrl) {
        setBakedAuraUrl('');
        return;
      }
      let alive = true;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => {
        if (!alive) return;
        try {
          const sz = Math.max(24, Math.round(96 - clampedBlur * 64));
          const c = document.createElement('canvas');
          c.width = sz;
          c.height = sz;
          const ctx = c.getContext('2d');
          if (!ctx) return;
          const smallBlur = (0.6 + clampedBlur * 2.8).toFixed(2);
          ctx.filter = `blur(${smallBlur}px) saturate(148%)`;
          ctx.drawImage(img, -4, -4, sz + 8, sz + 8);
          setBakedAuraUrl(c.toDataURL('image/jpeg', 0.82));
        } catch {
          // Cross-origin tainted fallback uses CSS blur capped softly
          setBakedAuraUrl('');
        }
      };
      img.onerror = () => { if (alive) setBakedAuraUrl(''); };
      img.src = coverUrl;
      return () => { alive = false; };
    }, [styleMode, coverUrl, clampedBlur]);

    // Pause custom <video> decoder whenever wallpaper is paused/occluded!
    useEffect(() => {
      const v = videoRef.current;
      if (!v) return;
      if (paused) {
        try { v.pause(); } catch { }
      } else {
        v.play().catch(() => {});
      }
    }, [paused, customBgUrl, styleMode]);

    return (
      <div
        style={{
          position: 'fixed',
          inset: 0,
          zIndex: 0,
          overflow: 'hidden',
          pointerEvents: 'none',
          background: '#06070b',
        }}
      >
        {/* Studio Carbon soft stage spotlight */}
        {styleMode === 'carbon' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: `
                radial-gradient(circle at 50% 48%, rgba(${accentRgb}, ${(0.20 * (1 - clampedDim * 0.55)).toFixed(3)}) 0%, rgba(16, 18, 28, 0.94) 46%, #06070b 100%)
              `,
            }}
          />
        )}

        {/* Pure OLED Obsidian */}
        {styleMode === 'obsidian' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background: `radial-gradient(circle at 50% 50%, rgba(${accentRgb}, ${(0.12 * (1 - clampedDim * 0.5)).toFixed(3)}) 0%, #030305 64%)`,
            }}
          />
        )}

        {/* Blurred Album Cover Aura (stretched tiny offscreen bokeh canvas = ~0.1% GPU cost!) */}
        {styleMode === 'aura' && (
          <>
            {coverUrl && (
              <img
                src={bakedAuraUrl || coverUrl}
                alt=""
                referrerPolicy="no-referrer"
                style={{
                  position: 'absolute',
                  inset: '-8%',
                  width: '116%',
                  height: '116%',
                  objectFit: 'cover',
                  opacity: coverBrightness,
                  filter: bakedAuraUrl
                    ? undefined
                    : `blur(${Math.round(8 + clampedBlur * 28)}px) saturate(140%)`,
                  transform: 'translateZ(0)',
                }}
              />
            )}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: `
                  radial-gradient(circle at 26% 32%, rgba(${accentRgb}, 0.24) 0%, transparent 50%),
                  radial-gradient(circle at 75% 68%, ${secondaryHex}2c 0%, transparent 52%),
                  linear-gradient(180deg, rgba(6,7,11,${(0.18 + clampedDim * 0.45).toFixed(2)}) 0%, rgba(4,5,9,${(0.42 + clampedDim * 0.48).toFixed(2)}) 100%)
                `,
              }}
            />
          </>
        )}

        {/* Custom Image / Video */}
        {styleMode === 'custom' && customBgUrl && (
          <>
            {isVideoCustom ? (
              <video
                ref={videoRef}
                src={customBgUrl}
                autoPlay={!paused}
                loop
                muted
                playsInline
                style={{
                  position: 'absolute',
                  inset: customBlurPx > 0 ? '-4%' : 0,
                  width: customBlurPx > 0 ? '108%' : '100%',
                  height: customBlurPx > 0 ? '108%' : '100%',
                  objectFit: 'cover',
                  filter: customBlurPx > 0 ? `blur(${customBlurPx}px)` : undefined,
                  transform: 'translateZ(0)',
                }}
              />
            ) : (
              <img
                src={customBgUrl}
                alt=""
                style={{
                  position: 'absolute',
                  inset: customBlurPx > 0 ? '-4%' : 0,
                  width: customBlurPx > 0 ? '108%' : '100%',
                  height: customBlurPx > 0 ? '108%' : '100%',
                  objectFit: 'cover',
                  filter: customBlurPx > 0 ? `blur(${customBlurPx}px)` : undefined,
                  transform: 'translateZ(0)',
                }}
              />
            )}
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background: `radial-gradient(circle at center, rgba(0,0,0,${(clampedDim * 0.55).toFixed(2)}) 0%, rgba(0,0,0,${Math.min(0.92, clampedDim + 0.16).toFixed(2)}) 100%)`,
              }}
            />
          </>
        )}

        {/* Optional GPU Background Texture / Pattern Layer */}
        {bgPattern === 'dots' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              opacity: 0.24,
              backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.20) 1px, transparent 1px)',
              backgroundSize: '26px 26px',
              maskImage: 'radial-gradient(circle at 50% 48%, #000 18%, transparent 82%)',
              WebkitMaskImage: 'radial-gradient(circle at 50% 48%, #000 18%, transparent 82%)',
            }}
          />
        )}

        {bgPattern === 'grid' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              opacity: 0.18,
              backgroundImage: `
                linear-gradient(rgba(255,255,255,0.16) 1px, transparent 1px),
                linear-gradient(90deg, rgba(255,255,255,0.16) 1px, transparent 1px)
              `,
              backgroundSize: '42px 42px',
              maskImage: 'radial-gradient(circle at 50% 50%, #000 22%, transparent 86%)',
              WebkitMaskImage: 'radial-gradient(circle at 50% 50%, #000 22%, transparent 86%)',
            }}
          />
        )}

        {bgPattern === 'noise' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              opacity: 0.11,
              backgroundImage: FILM_GRAIN_SVG,
              backgroundSize: '180px 180px',
              mixBlendMode: 'overlay',
            }}
          />
        )}

        {bgPattern === 'vignette' && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              background:
                'radial-gradient(ellipse at 50% 50%, rgba(0,0,0,0) 38%, rgba(0,0,0,0.68) 100%)',
            }}
          />
        )}
      </div>
    );
  }
);
