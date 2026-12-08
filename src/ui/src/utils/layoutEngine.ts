import type { AppConfig, SafeAreaInsets, WidgetPosition } from '../types/aura';

export interface ResolvedWidgetSlot {
  pos: WidgetPosition;
  autoScale: number;
}

/**
 * Multi-resolution, aspect-ratio-aware collision-free layout engine:
 * - Cleanly adapts across HD laptops (1280x720 / 1366x768 @ 125-150% DPI), Full HD (1920x1080),
 *   2K (2560x1440), 4K (3840x2160), AND 21:9 Ultrawide (2560x1080 / 3440x1440)!
 * - Keeps every widget strictly above the Windows Taskbar Safe Area with zero overlap.
 */
export function computeSafeSlots(
  config: AppConfig,
  vw: number,
  vh: number,
  safe: SafeAreaInsets
): Record<string, ResolvedWidgetSlot> {
  const usableW = Math.max(640, vw - safe.left - safe.right);
  const usableH = Math.max(420, vh - safe.top - safe.bottom);
  const aspect = usableW / usableH;

  // On 21:9 Ultrawide monitors, gently pull outer columns inward into a balanced cinematic focal zone
  const isUltrawide = aspect >= 2.08;
  const isCompact = usableW <= 1380 || usableH <= 760;

  const toScreen = (ux: number, uy: number): WidgetPosition => {
    const mappedX = isUltrawide ? 50 + (ux - 50) * 0.78 : ux;
    return {
      x: Number((((safe.left + (mappedX / 100) * usableW) / Math.max(1, vw)) * 100).toFixed(2)),
      y: Number((((safe.top + (uy / 100) * usableH) / Math.max(1, vh)) * 100).toFixed(2)),
    };
  };

  // Smooth scaling: compact on small laptops (0.68..0.84), crisp on 1080p (1.0), spacious on 2K/4K (up to 1.14)
  const rawScale = Math.min(usableW / 1540, usableH / 860);
  const vpScale = Math.max(0.68, Math.min(1.14, rawScale));

  const hasKaraoke = config.lyricsStyle === 'karaoke';
  const hasKinetic =
    config.lyricsStyle === 'kinetic' ||
    config.lyricsStyle === 'poster' ||
    config.lyricsStyle === 'typewriter';
  const hasChatOrCode =
    config.lyricsStyle === 'chat' ||
    config.lyricsStyle === 'code' ||
    config.lyricsStyle === 'cursor' ||
    config.lyricsStyle === 'depth';
  const hasVinyl =
    config.visualizerStyle === 'vinyl' ||
    config.visualizerStyle === 'cassette' ||
    config.visualizerStyle === 'cd' ||
    config.visualizerStyle === 'orb' ||
    config.visualizerStyle === 'radial' ||
    config.visualizerStyle === 'lily' ||
    config.visualizerStyle === 'lycoris' ||
    (config.visualizerStyle as string) === 'sakura';
  const hasBars = config.visualizerStyle === 'bars';
  const hasDock = config.showTrackDock;
  const hasPlayer = config.showFloatingPlayer;

  if (hasKaraoke) {
    // Dedicated 2-column Karaoke stage: Left = Clock + Vinyl + Player/Dock; Right = Apple Music floating lyrics
    const vinylScale = hasPlayer ? Math.min(vpScale, isCompact ? 0.72 : 0.80) : Math.min(vpScale, 0.94);
    return {
      sysStats: { pos: toScreen(12, 6), autoScale: vpScale },
      clock: { pos: toScreen(hasVinyl ? 24 : 25, 11), autoScale: Math.min(vpScale, 0.86) },
      visualizer: { pos: toScreen(hasDock ? 34 : 24, hasPlayer ? 43 : 54), autoScale: vinylScale },
      trackDock: { pos: toScreen(11, 55), autoScale: Math.min(vpScale, 0.84) },
      player: { pos: toScreen(hasDock ? 34 : 24, 81), autoScale: Math.min(vpScale, 0.90) },
      lyrics: { pos: toScreen(73, 51), autoScale: vpScale },
      vuMeter: { pos: toScreen(88, 6), autoScale: vpScale },
      weather: { pos: toScreen(10, 92), autoScale: vpScale },
    };
  }

  if (hasChatOrCode) {
    // Messenger / IDE Code stage: Left = live chat or code editor; Center = Vinyl/Radial; Right = Player
    return {
      sysStats: { pos: toScreen(12, 6), autoScale: vpScale },
      clock: { pos: toScreen(50, 9), autoScale: vpScale },
      lyrics: { pos: toScreen(isCompact ? 23 : 22, 52), autoScale: Math.min(vpScale, isCompact ? 0.86 : 1.0) },
      trackDock: { pos: toScreen(14, 84), autoScale: Math.min(vpScale, 0.86) },
      visualizer: {
        pos: hasBars ? toScreen(50, 88) : toScreen(hasPlayer ? 54 : 64, 52),
        autoScale: Math.min(vpScale, isCompact ? 0.88 : 1.0),
      },
      player: {
        pos: config.playerStyle === 'bar' ? toScreen(54, 88) : toScreen(85, 52),
        autoScale: Math.min(vpScale, 0.92),
      },
      vuMeter: { pos: toScreen(88, 6), autoScale: vpScale },
      weather: { pos: toScreen(10, 92), autoScale: vpScale },
    };
  }

  if (hasKinetic) {
    // Bold Kinetic stage: Left = Large synced lyrics (+ Dock below); Center = Vinyl; Right = Player
    return {
      sysStats: { pos: toScreen(12, 6), autoScale: vpScale },
      clock: { pos: toScreen(50, 9), autoScale: vpScale },
      lyrics: { pos: toScreen(isCompact ? 24 : 23, hasDock ? 30 : 44), autoScale: Math.min(vpScale, isCompact ? 0.86 : 1.0) },
      trackDock: { pos: toScreen(16, 73), autoScale: Math.min(vpScale, 0.88) },
      visualizer: {
        pos: hasBars ? toScreen(50, 88) : toScreen(hasPlayer ? 56 : 67, 51),
        autoScale: Math.min(vpScale, isCompact ? 0.90 : 1.0),
      },
      player: {
        pos: config.playerStyle === 'bar' ? toScreen(56, 88) : toScreen(85, 51),
        autoScale: Math.min(vpScale, 0.92),
      },
      vuMeter: { pos: toScreen(88, 6), autoScale: vpScale },
      weather: { pos: toScreen(10, 92), autoScale: vpScale },
    };
  }

  // Editorial / Minimal Studio layout (Center: Clock + Vinyl/Bars + Sleek Lyrics Card | Sides: Dock & Player)
  const centerX = hasDock && hasPlayer ? 50 : hasDock ? 61 : hasPlayer && config.playerStyle !== 'bar' ? 38 : 50;
  return {
    sysStats: { pos: toScreen(12, 6), autoScale: vpScale },
    clock: { pos: toScreen(50, 9), autoScale: vpScale },
    trackDock: { pos: toScreen(13, 52), autoScale: Math.min(vpScale, 0.88) },
    visualizer: {
      pos: hasBars ? toScreen(50, 87) : toScreen(centerX, 45),
      autoScale: Math.min(vpScale, isCompact ? 0.88 : 1.0),
    },
    lyrics: {
      pos: hasVinyl ? toScreen(centerX, 81) : toScreen(50, hasBars ? 46 : 52),
      autoScale: vpScale,
    },
    player: {
      pos: config.playerStyle === 'bar'
        ? toScreen(50, hasBars ? 72 : 87)
        : toScreen(hasDock || hasVinyl ? 85 : 26, 50),
      autoScale: Math.min(vpScale, 0.92),
    },
    vuMeter: { pos: toScreen(88, 6), autoScale: vpScale },
    weather: { pos: toScreen(10, 92), autoScale: vpScale },
  };
}
