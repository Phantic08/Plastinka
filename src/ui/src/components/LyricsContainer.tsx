import React from 'react';
import { createPortal } from 'react-dom';
import type { AudioSpectrum, LyricsPayload, LyricsStyle, LyricsWordMode, MediaState, UiLanguage } from '../types/aura';
import { usePlaybackClock } from '../utils/usePlaybackClock';
import { EditorialLyrics } from './EditorialLyrics';
import { KineticLyrics } from './KineticLyrics';
import { KineticCursorLyrics } from './KineticCursorLyrics';
import { DepthLyrics } from './DepthLyrics';
import { KaraokeLyrics } from './KaraokeLyrics';
import { ChatLyrics } from './ChatLyrics';
import { CodeLyrics } from './CodeLyrics';
import { PosterLyrics } from './PosterLyrics';
import { TypewriterLyrics } from './TypewriterLyrics';
import { ScatterLyrics } from './ScatterLyrics';

interface LyricsContainerProps {
  styleMode: LyricsStyle;
  wordMode: LyricsWordMode;
  media: MediaState;
  lyrics: LyricsPayload | null;
  paused: boolean;
  ecoFps?: boolean;
  offsetMs: number;
  sizeScale: number;
  fullScreen?: boolean;
  accentHex: string;
  accentRgb: string;
  spectrumRef?: React.MutableRefObject<AudioSpectrum>;
  karaokeMaxHeightPx: number;
  lang?: UiLanguage;
  onSeek: (ms: number) => void;
}

/**
 * Self-contained VSync-aligned lyrics host.
 * Stays mounted continuously across ALL style switches (including full-screen `scatter` via portal)
 * so switching between lyrics designs NEVER resets or glitches the playback clock!
 */
export const LyricsContainer: React.FC<LyricsContainerProps> = ({
  styleMode,
  wordMode,
  media,
  lyrics,
  paused,
  ecoFps = false,
  offsetMs,
  sizeScale,
  fullScreen = false,
  accentHex,
  accentRgb,
  spectrumRef,
  karaokeMaxHeightPx,
  lang,
  onSeek,
}) => {
  // Strict trackKey guard: mathematically impossible for previous song's lyrics to ever show on a new track!
  const safeLyrics = lyrics && (!media.trackKey || !lyrics.trackKey || lyrics.trackKey === media.trackKey) ? lyrics : null;
  const isSynced = Boolean(safeLyrics?.found && safeLyrics.synced && safeLyrics.lines.length > 0);
  const clockIntervalMs = wordMode === 'line' || !isSynced ? 110 : ecoFps ? 38 : 22;
  const rawPosMs = usePlaybackClock(media, paused, clockIntervalMs);
  const syncedPosMs = Math.max(0, rawPosMs + offsetMs);

  if (styleMode === 'off') return null;

  if (styleMode === 'editorial') {
    return (
      <EditorialLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentHex={accentHex}
        accentRgb={accentRgb}
        trackTitle={media.title}
        artist={media.artist}
      />
    );
  }

  if (styleMode === 'kinetic') {
    return (
      <KineticLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentRgb={accentRgb}
        trackTitle={media.title}
        artist={media.artist}
      />
    );
  }

  if (styleMode === 'cursor') {
    const node = (
      <KineticCursorLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentHex={accentHex}
        accentRgb={accentRgb}
        trackTitle={media.title}
        paused={paused}
        ecoFps={ecoFps}
        fullScreen={fullScreen}
        canSeek={!fullScreen && (media.canSeek || media.source === 'builtin')}
        onSeek={onSeek}
      />
    );
    return fullScreen ? createPortal(node, document.body) : node;
  }

  if (styleMode === 'depth') {
    const node = (
      <DepthLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentHex={accentHex}
        accentRgb={accentRgb}
        trackTitle={media.title}
        spectrumRef={spectrumRef}
        paused={paused}
        ecoFps={ecoFps}
        fullScreen={fullScreen}
        canSeek={!fullScreen && (media.canSeek || media.source === 'builtin')}
        onSeek={onSeek}
      />
    );
    return fullScreen ? createPortal(node, document.body) : node;
  }

  if (styleMode === 'karaoke') {
    return (
      <KaraokeLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentRgb={accentRgb}
        maxHeightPx={karaokeMaxHeightPx}
        trackTitle={media.title}
        artist={media.artist}
        canSeek={media.canSeek || media.source === 'builtin'}
        onSeek={onSeek}
      />
    );
  }

  if (styleMode === 'chat') {
    return (
      <ChatLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentRgb={accentRgb}
        trackTitle={media.title}
        artist={media.artist}
        canSeek={media.canSeek || media.source === 'builtin'}
        onSeek={onSeek}
      />
    );
  }

  if (styleMode === 'code') {
    return (
      <CodeLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentRgb={accentRgb}
        trackTitle={media.title}
        artist={media.artist}
        canSeek={media.canSeek || media.source === 'builtin'}
        onSeek={onSeek}
      />
    );
  }

  if (styleMode === 'poster') {
    return (
      <PosterLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentHex={accentHex}
        accentRgb={accentRgb}
        trackTitle={media.title}
        artist={media.artist}
        lang={lang}
        canSeek={media.canSeek || media.source === 'builtin'}
        onSeek={onSeek}
      />
    );
  }

  if (styleMode === 'typewriter') {
    return (
      <TypewriterLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentHex={accentHex}
        accentRgb={accentRgb}
        trackTitle={media.title}
        artist={media.artist}
      />
    );
  }

  if (styleMode === 'scatter') {
    return createPortal(
      <ScatterLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        wordMode={wordMode}
        sizeScale={sizeScale}
        accentHex={accentHex}
        accentRgb={accentRgb}
      />,
      document.body
    );
  }

  return null;
};
