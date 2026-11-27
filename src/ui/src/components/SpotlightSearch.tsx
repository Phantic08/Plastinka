import React, { useEffect, useRef, useState } from 'react';
import { Disc3, ExternalLink, FolderOpen, Link2, Pin, Play, Search, X } from 'lucide-react';
import type { QuickTrackItem, SearchResult } from '../types/aura';
import { formatDuration } from '../utils/lyricsSync';

interface SpotlightSearchProps {
  open: boolean;
  results: SearchResult[];
  searching: boolean;
  hasYtDlp: boolean;
  accentHex: string;
  onClose: () => void;
  onSearch: (query: string) => void;
  onPlay: (track: QuickTrackItem, mode?: string) => void;
  onPin: (track: QuickTrackItem) => void;
  onPickLocalAudio: () => void;
}

export const SpotlightSearch: React.FC<SpotlightSearchProps> = ({
  open,
  results,
  searching,
  hasYtDlp,
  accentHex,
  onClose,
  onSearch,
  onPlay,
  onPin,
  onPickLocalAudio,
}) => {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  if (!open) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    onSearch(trimmed);
  };

  const toTrack = (r: SearchResult): QuickTrackItem => ({
    id: r.id,
    title: r.title,
    artist: r.artist,
    query: `${r.artist} ${r.title}`.trim(),
    url: r.url,
    artworkUrl: r.artworkUrl,
    source: r.source || 'ytmusic',
    durationSec: r.durationSec,
  });

  const pinDirectLink = () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const isUrl = /^https?:\/\//i.test(trimmed) || /^spotify:/i.test(trimmed);
    const item: QuickTrackItem = {
      id: 'custom-' + Date.now().toString(36),
      title: isUrl ? 'Закреплённая ссылка' : trimmed,
      artist: isUrl ? trimmed.replace(/^https?:\/\//, '').slice(0, 32) : 'YouTube Music',
      query: trimmed,
      url: isUrl ? trimmed : `https://music.youtube.com/search?q=${encodeURIComponent(trimmed)}`,
      artworkUrl: '',
      source: trimmed.includes('spotify') ? 'spotify' : trimmed.includes('yandex') ? 'yandex' : 'ytmusic',
      durationSec: 0,
    };
    onPin(item);
    onPlay(item);
    onClose();
  };

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        background: 'rgba(3, 5, 10, 0.56)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'flex-start',
        justifyContent: 'center',
        paddingTop: '12vh',
      }}
    >
      <div
        className="glass-panel"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 580,
          maxWidth: '92vw',
          borderRadius: 24,
          overflow: 'hidden',
        }}
      >
        <form
          onSubmit={submit}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '16px 18px',
            borderBottom: '1px solid rgba(255,255,255,0.09)',
          }}
        >
          <Search size={20} color={accentHex} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Название трека или ссылка (YouTube Music / Spotify / Яндекс)..."
            style={{
              flex: 1,
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: '#fff',
              fontSize: 15,
              fontFamily: 'var(--font-sans)',
            }}
          />
          {searching && (
            <Disc3 size={18} color={accentHex} style={{ animation: 'slowSpin 1s linear infinite' }} />
          )}
          <button type="submit" className="aura-btn aura-btn-accent">
            Найти
          </button>
          <button type="button" onClick={onClose} className="icon-circle-btn" style={{ width: 30, height: 30 }}>
            <X size={15} />
          </button>
        </form>

        {/* Quick actions row */}
        <div
          style={{
            display: 'flex',
            gap: 8,
            padding: '10px 16px',
            borderBottom: '1px solid rgba(255,255,255,0.06)',
            flexWrap: 'wrap',
          }}
        >
          <button className="aura-btn" onClick={onPickLocalAudio}>
            <FolderOpen size={13} /> Добавить MP3 / FLAC с ПК
          </button>
          {query.trim() && (
            <button className="aura-btn" onClick={pinDirectLink}>
              <Link2 size={13} /> Закрепить «{query.trim().slice(0, 26)}» и включить
            </button>
          )}
          {!hasYtDlp && (
            <span style={{ fontSize: 11, color: '#fbbf24', alignSelf: 'center' }}>
              yt-dlp не найден — ссылки откроются в YT Music браузера
            </span>
          )}
        </div>

        {/* Search results */}
        <div className="aura-scroll" style={{ maxHeight: 370, overflowY: 'auto', padding: 10 }}>
          {results.length === 0 ? (
            <div style={{ padding: '26px 16px', textAlign: 'center', fontSize: 13, color: 'rgba(255,255,255,0.48)' }}>
              {searching
                ? 'Ищем треки в YouTube Music...'
                : 'Введи название песни и нажми Enter — можно включить сразу или добавить в избранное'}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {results.map((r) => {
                const track = toTrack(r);
                return (
                  <div
                    key={r.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 12,
                      padding: '8px 10px',
                      borderRadius: 14,
                      background: 'rgba(255,255,255,0.04)',
                      border: '1px solid rgba(255,255,255,0.07)',
                    }}
                  >
                    <img
                      src={r.artworkUrl}
                      alt=""
                      style={{ width: 46, height: 46, borderRadius: 10, objectFit: 'cover', flexShrink: 0, background: '#141824' }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {r.title}
                      </div>
                      <div style={{ fontSize: 11.5, color: 'rgba(255,255,255,0.58)', marginTop: 2 }}>
                        {r.artist} {r.durationSec > 0 ? `· ${formatDuration(r.durationSec * 1000)}` : ''}
                      </div>
                    </div>
                    <button
                      title="Включить сразу (встроенный плеер)"
                      className="aura-btn aura-btn-accent"
                      onClick={() => {
                        onPlay(track, 'builtin');
                        onClose();
                      }}
                    >
                      <Play size={13} /> Играть
                    </button>
                    <button
                      title="Открыть в YT Music"
                      className="icon-circle-btn"
                      style={{ width: 32, height: 32 }}
                      onClick={() => {
                        onPlay(track, 'ytmusic');
                        onClose();
                      }}
                    >
                      <ExternalLink size={13} />
                    </button>
                    <button
                      title="Добавить в избранное"
                      className="icon-circle-btn"
                      style={{ width: 32, height: 32 }}
                      onClick={() => onPin(track)}
                    >
                      <Pin size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
