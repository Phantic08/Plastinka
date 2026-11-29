import React from 'react';
import type { LyricsPayload, LyricsStyle, LyricsWordMode, MediaState } from '../types/aura';
import { usePlaybackClock } from '../utils/usePlaybackClock';
import { EditorialLyrics } from './EditorialLyrics';
import { KineticLyrics } from './KineticLyrics';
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
  lyricsLoading: boolean;
  lyricsAligning?: boolean;
  paused: boolean;
  offsetMs: number;
  sizeScale: number;
  accentHex: string;
  accentRgb: string;
  karaokeMaxHeightPx: number;
  onSeek: (ms: number) => void;
  onRetryLyrics: (customQuery?: string) => void;
  onNudgeOffset: (deltaMs: number) => void;
}

/**
 * Self-contained 25ms-precision lyrics host so high-frequency word highlighting
 * NEVER triggers re-renders in App.tsx or other widgets!
 */
export const LyricsContainer: React.FC<LyricsContainerProps> = ({
  styleMode,
  wordMode,
  media,
  lyrics,
  paused,
  offsetMs,
  sizeScale,
  accentHex,
  accentRgb,
  karaokeMaxHeightPx,
  onSeek,
}) => {
  const rawPosMs = usePlaybackClock(media, paused);
  const syncedPosMs = Math.max(0, rawPosMs + offsetMs);
  // Strict trackKey guard: mathematically impossible for previous song's lyrics to ever show on a new track!
  const safeLyrics = lyrics && (!media.trackKey || !lyrics.trackKey || lyrics.trackKey === media.trackKey) ? lyrics : null;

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
        sizeScale={sizeScale}
        accentHex={accentHex}
        accentRgb={accentRgb}
        trackTitle={media.title}
        artist={media.artist}
      />
    );
  }

  if (styleMode === 'scatter') {
    return (
      <ScatterLyrics
        lyrics={safeLyrics}
        positionMs={syncedPosMs}
        sizeScale={sizeScale}
        accentHex={accentHex}
        accentRgb={accentRgb}
      />
    );
  }

  return null;
};
