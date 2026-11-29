import React, { useState } from 'react';
import { Disc3, ExternalLink, History, Music2, Pin, Play, Plus } from 'lucide-react';
import type { QuickTrackItem, UiLanguage } from '../types/aura';
import { resolveLang } from '../utils/i18n';

interface TrackDockProps {
  pinnedTracks: QuickTrackItem[];
  recentTracks: QuickTrackItem[];
  activeTitle: string;
  loadingTrackId: string | null;
  accentHex: string;
  accentRgb: string;
  lang?: UiLanguage;
  onPlayTrack: (track: QuickTrackItem, mode?: string) => void;
  onPinTrack: (track: QuickTrackItem) => void;
  onOpenSearch: () => void;
}

/**
 * Original Neo-Analog Vinyl Crate Track Dock.
 * Starts completely clean — displays ONLY tracks pinned by the user or auto-captured in Recent history.
 */
export const TrackDock: React.FC<TrackDockProps> = ({
  pinnedTracks,
  recentTracks,
  activeTitle,
  loadingTrackId,
  accentHex,
  accentRgb,
  lang = 'ru',
  onPlayTrack,
  onPinTrack,
  onOpenSearch,
}) => {
  const [tab, setTab] = useState<'pinned' | 'recent'>(() => (pinnedTracks.length > 0 ? 'pinned' : 'recent'));
  const list = tab === 'pinned' ? pinnedTracks : recentTracks;
  const isEn = resolveLang(lang) === 'en';

  return (
    <div
      className="glass-panel"
      style={{
        width: 272,
        maxHeight: 375,
        borderRadius: 20,
        padding: 12,
        display: 'flex',
        flexDirection: 'column',
        gap: 10,
      }}
    >
      {/* Header tabs */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
        <div
          style={{
            display: 'flex',
            gap: 4,
            background: 'rgba(255,255,255,0.05)',
            padding: 3,
            borderRadius: 10,
            flex: 1,
          }}
        >
          <button
            onClick={() => setTab('pinned')}
            style={{
              flex: 1,
              border: 'none',
              borderRadius: 8,
              padding: '5px 8px',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
              background: tab === 'pinned' ? `rgba(${accentRgb}, 0.3)` : 'transparent',
              color: tab === 'pinned' ? '#fff' : 'rgba(255,255,255,0.58)',
            }}
          >
            <Pin size={11} /> {isEn ? 'Pinned' : 'Избранное'} ({pinnedTracks.length})
          </button>
          <button
            onClick={() => setTab('recent')}
            style={{
              flex: 1,
              border: 'none',
              borderRadius: 8,
              padding: '5px 8px',
              fontSize: 11,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
              background: tab === 'recent' ? `rgba(${accentRgb}, 0.3)` : 'transparent',
              color: tab === 'recent' ? '#fff' : 'rgba(255,255,255,0.58)',
            }}
          >
            <History size={11} /> {isEn ? 'Recent' : 'История'} ({recentTracks.length})
          </button>
        </div>

        <button
          title={isEn ? 'Find & add track' : 'Найти и добавить трек'}
          onClick={onOpenSearch}
          className="icon-circle-btn"
          style={{ width: 28, height: 28, flexShrink: 0 }}
        >
          <Plus size={14} />
        </button>
      </div>

      {/* Track List */}
      <div className="aura-scroll" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, paddingRight: 2 }}>
        {list.length === 0 ? (
          <div
            onClick={onOpenSearch}
            style={{
              padding: '18px 12px',
              borderRadius: 12,
              border: '1px dashed rgba(255,255,255,0.14)',
              textAlign: 'center',
              fontSize: 11.5,
              lineHeight: 1.5,
              color: 'rgba(255,255,255,0.52)',
              cursor: 'pointer',
            }}
          >
            {tab === 'pinned'
              ? (isEn ? 'List is empty. Click + to add tracks or pin the current song in the player.' : 'Список пуст. Нажми +, чтобы добавить треки, или сохрани текущий в плеере.')
              : (isEn ? 'Play music in any player — recent tracks appear here automatically.' : 'Включи музыку в любом плеере — история появится сама.')}
          </div>
        ) : (
          list.slice(0, 12).map((track) => {
            const isCurrent = Boolean(activeTitle && track.title.toLowerCase() === activeTitle.toLowerCase());
            const isLoading = loadingTrackId === track.id;

            return (
              <div
                key={track.id}
                onClick={() => onPlayTrack(track)}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  padding: '7px 9px',
                  borderRadius: 12,
                  cursor: 'pointer',
                  background: isCurrent ? `rgba(${accentRgb}, 0.18)` : 'rgba(255,255,255,0.035)',
                  border: isCurrent ? `1px solid rgba(${accentRgb}, 0.65)` : '1px solid rgba(255,255,255,0.06)',
                  transition: 'background 0.15s ease',
                }}
              >
                <div
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    overflow: 'hidden',
                    flexShrink: 0,
                    background: `linear-gradient(135deg, rgba(${accentRgb}, 0.55), #171a26)`,
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  {isLoading ? (
                    <Disc3 size={15} color="#fff" style={{ animation: 'slowSpin 1s linear infinite' }} />
                  ) : isCurrent ? (
                    <Play size={13} color={accentHex} fill={accentHex} />
                  ) : (
                    <Music2 size={14} color="rgba(255,255,255,0.85)" />
                  )}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {track.title}
                  </div>
                  <div style={{ fontSize: 10.5, color: 'rgba(255,255,255,0.54)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {track.artist || (isEn ? 'Unknown artist' : 'Неизвестный артист')}
                  </div>
                </div>

                {tab === 'recent' ? (
                  <button
                    title={isEn ? 'Pin to favorites' : 'Добавить в избранное'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPinTrack(track);
                    }}
                    className="icon-circle-btn"
                    style={{ width: 24, height: 24, flexShrink: 0 }}
                  >
                    <Pin size={11} />
                  </button>
                ) : (
                  <button
                    title={isEn ? 'Open in YT Music' : 'Открыть в YT Music'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayTrack(track, 'ytmusic');
                    }}
                    className="icon-circle-btn"
                    style={{ width: 24, height: 24, flexShrink: 0 }}
                  >
                    <ExternalLink size={11} />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
