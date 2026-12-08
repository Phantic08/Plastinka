(() => {
  const host = location.hostname;
  const site =
    host.includes('music.youtube.com') ? 'ytmusic' :
    host.includes('youtube.com') ? 'youtube' :
    host.includes('music.yandex') ? 'yandex' :
    host.includes('open.spotify.com') ? 'spotify' : 'browser';

  const appName =
    site === 'ytmusic' ? 'YouTube Music' :
    site === 'youtube' ? 'YouTube' :
    site === 'yandex' ? 'Yandex Music' :
    site === 'spotify' ? 'Spotify' : 'Browser';

  let lastSentKey = '';
  let lastSentAt = 0;
  let boundMedia = null;
  let inFlight = false;

  // Live hardware audio clock, exact Spotify player state, and verified native synced lyrics from page-hook.js
  let hookedClock = null;
  let hookedSpotifyState = null;
  const spotifyLyricsByTrackId = new Map(); // trackId -> { source, lines, imageHash, ts }
  let nativeLyrics = null; // For Yandex / YouTube / fallback matched Spotify lyrics
  let lastTrackSigForNative = '';
  let lastTrackSwitchedAt = 0;
  let prevTrackDurMs = 0;
  let prevTrackPosMs = 0;

  function cleanStr(s) {
    return (s || '')
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normTitle(s) {
    return cleanStr(s).toLowerCase();
  }

  function extractSpotifyImageHash(url) {
    if (!url || typeof url !== 'string') return '';
    let decoded = url;
    try { decoded = decodeURIComponent(url); } catch { }
    const m = decoded.match(/ab67616d[0-9a-f]{8}([0-9a-f]{24})/i);
    if (m) return m[1].toLowerCase();
    const m2 = decoded.match(/\/image\/([0-9a-f]{24,40})/i);
    return m2 ? m2[1].slice(-24).toLowerCase() : '';
  }

  function pickLargestArtwork(artArr) {
    if (!Array.isArray(artArr) || artArr.length === 0) return '';
    let bestUrl = '';
    let bestPx = -1;
    for (const item of artArr) {
      if (!item || !item.src) continue;
      const m = String(item.sizes || '').match(/(\d+)\s*x\s*(\d+)/i);
      const px = m ? Math.max(parseInt(m[1], 10) || 0, parseInt(m[2], 10) || 0) : 0;
      if (px >= bestPx) {
        bestPx = px;
        bestUrl = item.src;
      }
    }
    return bestUrl || artArr[artArr.length - 1]?.src || '';
  }

  function upgradeArtworkUrl(url) {
    if (!url || url.startsWith('data:image/gif')) return '';
    // Upgrade Google/YouTube Music tiny 60x60 thumbnails to crisp 544x544 covers
    if (url.includes('googleusercontent.com') || url.includes('ggpht.com')) {
      return url.replace(/=w\d+-h\d+[^&]*/i, '=w544-h544-l90-rj');
    }
    // Upgrade Spotify tiny 64x64 / 300x300 covers to crisp 640x640 HD covers
    if (url.includes('i.scdn.co/image/ab67616d00004851')) {
      return url.replace('ab67616d00004851', 'ab67616d0000b273');
    }
    if (url.includes('i.scdn.co/image/ab67616d00001e02')) {
      return url.replace('ab67616d00001e02', 'ab67616d0000b273');
    }
    // Upgrade Yandex Music tiny covers to 600x600
    if (url.includes('avatars.yandex.net')) {
      return url.replace(/\/\d+x\d+$/, '/600x600');
    }
    return url;
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || typeof ev.data !== 'object') return;

    if (ev.data.type === '__PLASTINKA_MEDIA_CLOCK__') {
      const durMs = Number(ev.data.durationMs) || 0;
      if ((site === 'spotify' || site === 'yandex') && durMs < 12000) return;
      hookedClock = {
        positionMs: Number(ev.data.positionMs) || 0,
        durationMs: durMs,
        paused: Boolean(ev.data.paused),
        playbackRate: Number(ev.data.playbackRate) || 1.0,
        ts: Number(ev.data.ts) || Date.now()
      };
      // Drive live sync & incoming seek/play commands from unthrottled audio `timeupdate` even when Chrome is minimized!
      pushState(false);
    } else if (ev.data.type === '__PLASTINKA_SPOTIFY_STATE__') {
      if (ev.data.cleared || ev.data.isAd || !ev.data.trackId) {
        hookedSpotifyState = null;
      } else {
        hookedSpotifyState = {
          trackId: String(ev.data.trackId),
          title: String(ev.data.title || ''),
          artist: String(ev.data.artist || ''),
          album: String(ev.data.album || ''),
          imageUrl: upgradeArtworkUrl(String(ev.data.imageUrl || '')),
          imageHash: String(ev.data.imageHash || ''),
          durationMs: Number(ev.data.durationMs) || 0,
          isRemoteConnect: Boolean(ev.data.isRemoteConnect),
          ts: Number(ev.data.ts) || Date.now()
        };
      }
      pushState(true);
    } else if (ev.data.type === '__PLASTINKA_NATIVE_LYRICS__' && Array.isArray(ev.data.lines) && ev.data.lines.length >= 3) {
      const entry = {
        source: String(ev.data.source || 'Player (native)'),
        lines: ev.data.lines,
        trackId: String(ev.data.trackId || ''),
        imageHash: String(ev.data.imageHash || ''),
        ts: Number(ev.data.ts) || Date.now(),
        trackSig: lastTrackSigForNative
      };
      if (site === 'spotify' && entry.trackId) {
        spotifyLyricsByTrackId.set(entry.trackId, entry);
        if (spotifyLyricsByTrackId.size > 60) {
          const firstKey = spotifyLyricsByTrackId.keys().next().value;
          spotifyLyricsByTrackId.delete(firstKey);
        }
      }
      nativeLyrics = entry;
      pushState(true);
    }
  });

  // Edge-locked sub-second clock for integer-second DOM counters (Spotify/Yandex fallback when audio clock unavailable):
  // Never freezes or loops at 0:07 when Chromium suspends DOM updates in a minimized tab!
  let textClockTrackSig = '';
  let textClockRawSecMs = -1;
  let textClockAnchorMs = 0;
  let textClockAnchorPerf = 0;
  let observedTimeEl = null;
  let timeObserver = null;

  const PLACEHOLDER_TITLES = new Set([
    'youtube', 'youtube music', 'spotify', 'yandex music', 'яндекс музыка',
    'advertisement', 'реклама', 'ad', 'loading', 'loading...', 'untitled'
  ]);

  function isPlaceholderTitle(title) {
    const t = (title || '').trim().toLowerCase();
    return !t || PLACEHOLDER_TITLES.has(t);
  }

  function updateEdgeLockedTextClock(trackSig, rawSecMs, isPlaying, durationMs = 0) {
    const nowPerf = performance.now();
    if (trackSig !== textClockTrackSig || rawSecMs < 0) {
      const prevRaw = textClockRawSecMs;
      textClockTrackSig = trackSig;
      // Guard against Spotify/Yandex briefly showing previous track's frozen time on track switch!
      const staleCarryover = prevRaw > 3000 && rawSecMs === prevRaw;
      const safeStart = staleCarryover ? 0 : Math.max(0, rawSecMs);
      textClockRawSecMs = rawSecMs;
      textClockAnchorMs = safeStart;
      textClockAnchorPerf = nowPerf;
      return safeStart;
    }

    if (rawSecMs !== textClockRawSecMs) {
      // Exact moment the displayed second flipped (e.g. 1:23 -> 1:24) OR user seeked!
      textClockRawSecMs = rawSecMs;
      textClockAnchorMs = rawSecMs;
      textClockAnchorPerf = nowPerf;
      return Math.max(0, rawSecMs);
    }

    if (!isPlaying) {
      textClockAnchorPerf = nowPerf;
      return Math.max(0, textClockAnchorMs);
    }

    // Smooth monotonic glide even if minimized Chromium temporarily pauses DOM label repaints
    const elapsed = Math.max(0, nowPerf - textClockAnchorPerf);
    const est = Math.max(0, textClockAnchorMs + elapsed);
    return durationMs > 0 ? Math.min(durationMs, est) : est;
  }

  function observeTimeNode(el) {
    if (!el || el === observedTimeEl) return;
    if (timeObserver) {
      try { timeObserver.disconnect(); } catch { }
    }
    observedTimeEl = el;
    timeObserver = new MutationObserver(() => {
      pushState(true);
    });
    timeObserver.observe(el, { characterData: true, childList: true, subtree: true });
  }

  function parseTimeText(str) {
    if (!str) return 0;
    const cleaned = String(str).trim().replace(/^[−–-]\s*/, '');
    const parts = cleaned.split(':').map((p) => parseInt(p, 10));
    if (parts.some((n) => Number.isNaN(n) || n < 0)) return 0;
    if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
    if (parts.length === 3) return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
    return 0;
  }

  function isNegativeTimeText(str) {
    return /^[−–-]/.test(String(str || '').trim());
  }

  function isPauseAriaLabel(label) {
    const l = (label || '').toLowerCase();
    return (
      l.includes('pause') ||
      l.includes('пауза') ||
      l.includes('приостанов') ||
      l.includes('paus') ||
      l.includes('anhalt') ||
      l.includes('deten') ||
      l.includes('一時停止') ||
      l.includes('일시') ||
      l.includes('wstrzym') ||
      l.includes('duraklat') ||
      l.includes('призупин')
    );
  }

  function getMediaElement() {
    if (site === 'youtube') {
      return document.querySelector('video.html5-main-video') || document.querySelector('video');
    }
    if (site === 'spotify' || site === 'yandex') {
      // NEVER return muted/looping <video> Canvas clips on Spotify/Yandex!
      const auds = Array.from(document.querySelectorAll('audio'));
      return auds.find((el) => !el.paused && !el.muted && !el.loop && Number.isFinite(el.duration) && el.duration >= 12)
        || auds.find((el) => !el.muted && !el.loop && Number.isFinite(el.duration) && el.duration >= 12)
        || null;
    }
    const vids = Array.from(document.querySelectorAll('video, audio'));
    return vids.find((el) => !el.paused && !el.muted && Number.isFinite(el.duration) && el.duration > 0)
      || vids.find((el) => !el.muted && Number.isFinite(el.duration) && el.duration > 0)
      || vids[0] || null;
  }

  function extractYtMusic() {
    const video = getMediaElement();
    const bar = document.querySelector('ytmusic-player-bar');
    if (!bar && !video) return null;

    const titleEl = bar?.querySelector('.title.ytmusic-player-bar') || document.querySelector('ytmusic-player-bar yt-formatted-string.title');
    const title = cleanStr(titleEl?.textContent);
    if (!title) return null;

    let artist = '';
    const bylineLinks = bar?.querySelectorAll('.byline.ytmusic-player-bar a');
    if (bylineLinks && bylineLinks.length > 0) {
      artist = cleanStr(bylineLinks[0].textContent);
    } else {
      const bylineRaw = cleanStr(bar?.querySelector('.byline.ytmusic-player-bar')?.textContent);
      artist = cleanStr(bylineRaw.split('•')[0]);
    }
    if (!artist && bar) return null;

    const img = bar?.querySelector('img.image');
    const msMeta = navigator.mediaSession?.metadata;
    const msMatches = msMeta && normTitle(msMeta.title) === normTitle(title);
    const artworkUrl = upgradeArtworkUrl(
      (msMatches ? pickLargestArtwork(msMeta.artwork) : '') || img?.src || ''
    );

    let positionMs = 0;
    let durationMs = 0;
    let status = 'Paused';
    let playbackRate = 1.0;

    if (video && Number.isFinite(video.duration) && video.duration > 0) {
      positionMs = (video.currentTime || 0) * 1000;
      durationMs = video.duration * 1000;
      status = video.paused ? 'Paused' : 'Playing';
      playbackRate = video.playbackRate || 1.0;
    } else {
      const timeEl = bar?.querySelector('.time-info');
      observeTimeNode(timeEl);
      const timeInfo = timeEl?.textContent || '';
      const [curStr, durStr] = timeInfo.split('/');
      const rawSecMs = parseTimeText(curStr);
      durationMs = parseTimeText(durStr);
      const ppBtn = bar?.querySelector('#play-pause-button');
      const label = (ppBtn?.getAttribute('aria-label') || ppBtn?.getAttribute('title') || '').toLowerCase();
      status = label.includes('pause') || label.includes('пауза') || label.includes('приостанов') ? 'Playing' : 'Paused';
      positionMs = updateEdgeLockedTextClock(`${title}|${artist}`, rawSecMs, status === 'Playing', durationMs);
    }

    let pageLyrics = '';
    const lyricsEl =
      document.querySelector('ytmusic-description-shelf-renderer yt-formatted-string.non-expandable') ||
      document.querySelector('ytmusic-description-shelf-renderer .description');
    if (lyricsEl) {
      const txt = (lyricsEl.textContent || '').trim();
      if (txt.length > 35 && !txt.toLowerCase().includes('lyrics not available') && !txt.toLowerCase().includes('текст песни недоступен')) {
        pageLyrics = txt;
      }
    }

    const urlParams = new URLSearchParams(location.search);
    let videoId = urlParams.get('v') || '';
    if (!videoId) {
      const linkHref =
        document.querySelector('a.ytp-title-link')?.getAttribute('href') ||
        bar?.querySelector('a[href*="watch?v="]')?.getAttribute('href') || '';
      const mHref = linkHref.match(/[?&]v=([A-Za-z0-9_-]{8,16})/);
      if (mHref) {
        videoId = mHref[1];
      } else if (artworkUrl) {
        const mImg = artworkUrl.match(/ytimg\.com\/vi\/([A-Za-z0-9_-]{8,16})\//i);
        if (mImg) videoId = mImg[1];
      }
    }
    return {
      site,
      appName,
      videoId,
      title,
      artist,
      album: '',
      artworkUrl,
      status,
      positionMs,
      durationMs,
      playbackRate,
      pageLyrics,
    };
  }

  function extractYouTube() {
    if (!location.pathname.startsWith('/watch')) return null;
    const video = getMediaElement();
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) return null;
    if (document.querySelector('.ad-showing')) return null;

    const title = cleanStr(
      document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent ||
      document.querySelector('h1.title yt-formatted-string')?.textContent ||
      document.title.replace(/\s*-\s*YouTube\s*$/i, '')
    );
    if (!title) return null;

    const artist = cleanStr(
      document.querySelector('#owner #channel-name a')?.textContent ||
      document.querySelector('ytd-channel-name a')?.textContent ||
      ''
    );

    const videoId = new URLSearchParams(location.search).get('v') || '';
    const artworkUrl = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';

    return {
      site,
      appName,
      videoId,
      title,
      artist,
      album: '',
      artworkUrl,
      status: video.paused ? 'Paused' : 'Playing',
      positionMs: (video.currentTime || 0) * 1000,
      durationMs: video.duration * 1000,
      playbackRate: video.playbackRate || 1.0,
      pageLyrics: '',
    };
  }

  function extractYandexMusic() {
    const title = cleanStr(
      document.querySelector('[class*="Meta_title"]')?.textContent ||
      document.querySelector('.track__title')?.textContent ||
      navigator.mediaSession?.metadata?.title
    );
    if (!title) return null;

    const msMeta = navigator.mediaSession?.metadata;
    const msMatches = msMeta && normTitle(msMeta.title) === normTitle(title);
    const artist = cleanStr(
      document.querySelector('[class*="Meta_artists"]')?.textContent ||
      document.querySelector('.track__artists')?.textContent ||
      (msMatches ? msMeta.artist : '')
    );
    if (!artist && document.querySelector('[class*="Meta_title"], .track__title')) return null;

    const artworkUrl = upgradeArtworkUrl(
      (msMatches ? pickLargestArtwork(msMeta.artwork) : '') ||
      document.querySelector('[class*="PlayerBarDesktop"] img, .entity-cover__image')?.getAttribute('src') || ''
    );

    const media = getMediaElement();
    let positionMs = 0;
    let durationMs = 0;
    let status = navigator.mediaSession?.playbackState === 'playing' ? 'Playing' : 'Paused';
    let playbackRate = 1.0;

    if (media && Number.isFinite(media.duration) && media.duration >= 12) {
      positionMs = (media.currentTime || 0) * 1000;
      durationMs = media.duration * 1000;
      status = media.paused ? 'Paused' : 'Playing';
      playbackRate = media.playbackRate || 1.0;
    } else if (hookedClock && hookedClock.durationMs >= 12000 && Date.now() - hookedClock.ts < (hookedClock.paused ? 4000 : 12000)) {
      const elapsed = hookedClock.paused ? 0 : Math.max(0, Date.now() - hookedClock.ts) * hookedClock.playbackRate;
      positionMs = Math.min(hookedClock.durationMs, hookedClock.positionMs + elapsed);
      durationMs = hookedClock.durationMs;
      status = hookedClock.paused ? 'Paused' : 'Playing';
      playbackRate = hookedClock.playbackRate;
    } else {
      const curEl = document.querySelector('[class*="Timecode_root_start"], .progress__left');
      const durEl = document.querySelector('[class*="Timecode_root_end"], .progress__right');
      observeTimeNode(curEl);
      const rawSecMs = parseTimeText(curEl?.textContent);
      durationMs = parseTimeText(durEl?.textContent);
      positionMs = updateEdgeLockedTextClock(`${title}|${artist}`, rawSecMs, status === 'Playing', durationMs);
    }

    let pageLyrics = '';
    const lyricNodes = document.querySelectorAll('[class*="SyncLyricsLine"], [class*="LyricsLine"], .lyrics__text');
    if (lyricNodes.length > 0 && Date.now() - lastTrackSwitchedAt > 800) {
      pageLyrics = Array.from(lyricNodes).map((n) => (n.textContent || '').trim()).filter(Boolean).join('\n');
    }

    return {
      site,
      appName,
      videoId: '',
      title,
      artist,
      album: '',
      artworkUrl,
      status,
      positionMs,
      durationMs,
      playbackRate,
      pageLyrics,
    };
  }

  function extractSpotifyWeb() {
    // Filter Spotify Web Free audio ads cleanly
    if (
      document.querySelector('[data-testid="ad-slot-container"]') ||
      document.querySelector('[data-testid="context-item-info-ad-title"]')
    ) {
      return null;
    }

    const npWidget =
      document.querySelector('[data-testid="now-playing-widget"]') ||
      document.querySelector('footer[data-testid="now-playing-bar"]');

    const title = cleanStr(
      npWidget?.querySelector('[data-testid="context-item-info-title"]')?.textContent ||
      document.querySelector('[data-testid="context-item-info-title"]')?.textContent ||
      navigator.mediaSession?.metadata?.title
    );
    if (!title || isPlaceholderTitle(title)) return null;

    const hookedMatches = hookedSpotifyState && normTitle(hookedSpotifyState.title) === normTitle(title);
    const msMeta = navigator.mediaSession?.metadata;
    const msMatches = msMeta && normTitle(msMeta.title) === normTitle(title);

    // Prefer explicit artist links to avoid concatenating "E" (Explicit) badge text inside subtitles
    const artistLinks = npWidget ? Array.from(npWidget.querySelectorAll('a[data-testid="context-item-info-artist"]')) : [];
    const artistFromLinks = artistLinks.length > 0
      ? cleanStr(artistLinks.map((a) => cleanStr(a.textContent)).filter(Boolean).join(', '))
      : '';
    const artist = cleanStr(
      artistFromLinks ||
      (hookedMatches ? hookedSpotifyState.artist : '') ||
      (msMatches ? msMeta.artist : '') ||
      npWidget?.querySelector('[data-testid="context-item-info-subtitles"]')?.textContent ||
      document.querySelector('[data-testid="context-item-info-subtitles"]')?.textContent
    );
    if (!artist && npWidget) return null;
    if (isPlaceholderTitle(artist)) return null;

    // Detect Spotify Connect playing on another device (e.g. Spotify Desktop / phone) so Web tab never ping-pongs!
    const isRemoteConnect = Boolean(
      document.querySelector('[data-testid="remote-playback-bar"]') ||
      (hookedMatches && hookedSpotifyState.isRemoteConnect)
    );

    const npImg =
      npWidget?.querySelector('img[data-testid="cover-art-image"]')?.getAttribute('src') ||
      npWidget?.querySelector('img[src*="scdn.co"]')?.getAttribute('src') || '';

    const artworkUrl = upgradeArtworkUrl(
      (hookedMatches && hookedSpotifyState.imageUrl ? hookedSpotifyState.imageUrl : '') ||
      (msMatches ? pickLargestArtwork(msMeta.artwork) : '') ||
      npImg
    );

    let spotifyTrackId = hookedMatches ? hookedSpotifyState.trackId : '';
    if (!spotifyTrackId && npWidget) {
      const trackLink = npWidget.querySelector('a[href*="/track/"]')?.getAttribute('href') || '';
      const mId = trackLink.match(/\/track\/([A-Za-z0-9]{22})/);
      if (mId) spotifyTrackId = mId[1];
    }

    const posEl = document.querySelector('[data-testid="playback-position"]');
    const durEl = document.querySelector('[data-testid="playback-duration"]');
    observeTimeNode(posEl);

    const rawSecMs = parseTimeText(posEl?.textContent);
    // Read progressbar <input type="range" max="..."> first — immune to remaining-time toggle ("-1:42")!
    const rangeInput = document.querySelector('[data-testid="playback-progressbar"] input[type="range"]');
    const rangeMax = rangeInput ? parseFloat(rangeInput.max) : NaN;
    let domDurationMs = Number.isFinite(rangeMax) && rangeMax >= 1000 ? rangeMax : 0;
    if (domDurationMs <= 0 && durEl?.textContent) {
      const rawDurText = durEl.textContent.trim();
      const parsedDur = parseTimeText(rawDurText);
      domDurationMs = isNegativeTimeText(rawDurText) ? rawSecMs + parsedDur : parsedDur;
    }

    let durationMs = domDurationMs || (hookedMatches ? hookedSpotifyState.durationMs : 0);

    // Multi-locale reliable play/pause detection: hardware clock -> MediaSession -> aria-label
    const pp = document.querySelector('[data-testid="control-button-playpause"]');
    const label = pp?.getAttribute('aria-label') || '';
    const clockAge = hookedClock ? Date.now() - hookedClock.ts : Infinity;
    const clockDurMatches =
      Boolean(hookedClock) &&
      hookedClock.durationMs >= 15000 &&
      (durationMs < 15000 || Math.abs(hookedClock.durationMs - durationMs) < 3000);

    let status;
    if (!isRemoteConnect && hookedClock && clockDurMatches && clockAge < 3500) {
      status = hookedClock.paused ? 'Paused' : 'Playing';
    } else if (navigator.mediaSession?.playbackState === 'playing' || navigator.mediaSession?.playbackState === 'paused') {
      status = navigator.mediaSession.playbackState === 'playing' ? 'Playing' : 'Paused';
    } else {
      status = isPauseAriaLabel(label) ? 'Playing' : 'Paused';
    }

    let positionMs = updateEdgeLockedTextClock(`${title}|${artist}`, rawSecMs, status === 'Playing', durationMs);
    let playbackRate = 1.0;

    // Prefer exact 1ms hardware <audio> clock only when consistent with current song duration & DOM time (no crossfade jump!)
    const maxClockAge = status === 'Playing' ? 10000 : 4000;
    if (!isRemoteConnect && hookedClock && clockDurMatches && clockAge < maxClockAge) {
      const elapsed = hookedClock.paused ? 0 : Math.max(0, clockAge) * hookedClock.playbackRate;
      const candPos = Math.min(hookedClock.durationMs, hookedClock.positionMs + elapsed);
      const posConsistent = rawSecMs <= 0 || Math.abs(candPos - rawSecMs) < 4000;
      if (posConsistent) {
        positionMs = candPos;
        durationMs = hookedClock.durationMs;
        playbackRate = hookedClock.playbackRate;
      }
    }

    let pageLyrics = '';
    if (Date.now() - lastTrackSwitchedAt > 800) {
      const lines = document.querySelectorAll('[data-testid="lyrics-line"]');
      if (lines.length > 0) {
        pageLyrics = Array.from(lines).map((n) => (n.textContent || '').trim()).filter(Boolean).join('\n');
      }
    }

    return {
      site,
      appName,
      videoId: '',
      spotifyTrackId,
      coverHash: extractSpotifyImageHash(artworkUrl),
      isRemoteConnect,
      title,
      artist,
      album: hookedMatches ? hookedSpotifyState.album : (msMatches ? (msMeta.album || '') : ''),
      artworkUrl,
      status,
      positionMs,
      durationMs,
      playbackRate,
      pageLyrics,
    };
  }

  function extractCurrentState() {
    if (site === 'ytmusic') return extractYtMusic();
    if (site === 'youtube') return extractYouTube();
    if (site === 'yandex') return extractYandexMusic();
    if (site === 'spotify') return extractSpotifyWeb();
    return null;
  }

  function seekSpotifyProgressBarFallback(positionMs, durationMs) {
    if (!Number.isFinite(positionMs) || !Number.isFinite(durationMs) || durationMs <= 0) return;
    const ratio = Math.min(0.999, Math.max(0, positionMs / durationMs));
    const root = document.querySelector('[data-testid="playback-progressbar"]');
    if (!root) return;
    const bar = root.querySelector('[data-testid="progress-bar"]') || root;
    const rect = bar.getBoundingClientRect();
    if (rect.width > 10 && rect.height > 0) {
      const clientX = rect.left + rect.width * ratio;
      const clientY = rect.top + rect.height / 2;
      const common = { bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: 1 };
      bar.dispatchEvent(new PointerEvent('pointerdown', { ...common, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      bar.dispatchEvent(new MouseEvent('mousedown', common));
      bar.dispatchEvent(new PointerEvent('pointerup', { ...common, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
      bar.dispatchEvent(new MouseEvent('mouseup', { ...common, buttons: 0 }));
      bar.dispatchEvent(new MouseEvent('click', { ...common, buttons: 0 }));
    }
  }

  function clickFirstMatching(selectors) {
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const innerBtn = el.tagName === 'BUTTON' ? el : (el.querySelector('button') || el);
        if (innerBtn.disabled || innerBtn.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-disabled') === 'true') {
          continue;
        }
        try {
          innerBtn.click();
          return true;
        } catch {
          try { el.click(); return true; } catch { }
        }
      }
    }
    return false;
  }

  function executeCommand(cmd) {
    if (!cmd || !cmd.action) return;
    const video = getMediaElement();
    const cur = extractCurrentState();
    const currentlyPlaying = cur ? cur.status === 'Playing' : Boolean(video && !video.paused);

    switch (cmd.action) {
      case 'toggle': {
        let clicked = false;
        if (site === 'ytmusic') {
          clicked = clickFirstMatching([
            'ytmusic-player-bar #play-pause-button button',
            'ytmusic-player-bar #play-pause-button',
            '#play-pause-button button',
            '#play-pause-button',
          ]);
        } else if (site === 'youtube') {
          clicked = clickFirstMatching(['.ytp-play-button']);
        } else if (site === 'spotify') {
          clicked = clickFirstMatching(['[data-testid="control-button-playpause"]']);
        } else if (site === 'yandex') {
          clicked = clickFirstMatching([
            '[data-test-id="PAUSE_BUTTON"]',
            '[data-test-id="PLAY_BUTTON"]',
            'button[aria-label*="Пауза"]',
            'button[aria-label*="Воспроизвести"]',
            'button[aria-label*="Pause"]',
            'button[aria-label*="Play"]',
            '.player-controls__btn_play',
          ]);
        }
        if (!clicked) {
          window.postMessage({ type: '__PLASTINKA_CMD__', action: currentlyPlaying ? 'pause' : 'play' }, '*');
          if (video) {
            if (video.paused) video.play().catch(() => {});
            else video.pause();
          }
        }
        break;
      }
      case 'play': {
        if (!currentlyPlaying) {
          let clicked = false;
          if (site === 'ytmusic') clicked = clickFirstMatching(['ytmusic-player-bar #play-pause-button button', 'ytmusic-player-bar #play-pause-button']);
          else if (site === 'spotify') clicked = clickFirstMatching(['[data-testid="control-button-playpause"]']);
          else if (site === 'yandex') clicked = clickFirstMatching(['[data-test-id="PLAY_BUTTON"]', 'button[aria-label*="Воспроизвести"]', '.player-controls__btn_play']);
          if (!clicked) {
            window.postMessage({ type: '__PLASTINKA_CMD__', action: 'play' }, '*');
            if (video && video.paused) video.play().catch(() => {});
          }
        }
        break;
      }
      case 'pause':
      case 'stop': {
        if (currentlyPlaying) {
          let clicked = false;
          if (site === 'ytmusic') clicked = clickFirstMatching(['ytmusic-player-bar #play-pause-button button', 'ytmusic-player-bar #play-pause-button']);
          else if (site === 'spotify') clicked = clickFirstMatching(['[data-testid="control-button-playpause"]']);
          else if (site === 'yandex') clicked = clickFirstMatching(['[data-test-id="PAUSE_BUTTON"]', 'button[aria-label*="Пауза"]', '.player-controls__btn_play']);
          if (!clicked) {
            window.postMessage({ type: '__PLASTINKA_CMD__', action: 'pause' }, '*');
            if (video && !video.paused) video.pause();
          }
        }
        break;
      }
      case 'next': {
        nativeLyrics = null;
        hookedClock = null;
        hookedSpotifyState = null;
        prevTrackPosMs = 0;
        prevTrackDurMs = 0;
        const sels =
          site === 'ytmusic' ? ['ytmusic-player-bar .next-button button', 'ytmusic-player-bar .next-button', 'tp-yt-paper-icon-button.next-button'] :
          site === 'youtube' ? ['.ytp-next-button'] :
          site === 'spotify' ? ['[data-testid="control-button-skip-forward"]'] :
          ['[data-test-id="NEXT_TRACK_BUTTON"]', 'button[aria-label*="Следующ"]', 'button[aria-label*="Next"]', '.player-controls__btn_next'];
        if (!clickFirstMatching(sels)) {
          window.postMessage({ type: '__PLASTINKA_CMD__', action: 'next' }, '*');
        }
        break;
      }
      case 'prev': {
        nativeLyrics = null;
        hookedClock = null;
        hookedSpotifyState = null;
        prevTrackPosMs = 0;
        prevTrackDurMs = 0;
        const sels =
          site === 'ytmusic' ? ['ytmusic-player-bar .previous-button button', 'ytmusic-player-bar .previous-button', 'tp-yt-paper-icon-button.previous-button'] :
          site === 'youtube' ? ['.ytp-prev-button'] :
          site === 'spotify' ? ['[data-testid="control-button-skip-back"]'] :
          ['[data-test-id="PREVIOUS_TRACK_BUTTON"]', 'button[aria-label*="Предыдущ"]', 'button[aria-label*="Previous"]', '.player-controls__btn_prev'];
        if (!clickFirstMatching(sels)) {
          window.postMessage({ type: '__PLASTINKA_CMD__', action: 'prev' }, '*');
        }
        break;
      }
      case 'seek':
        if (typeof cmd.positionMs === 'number' && Number.isFinite(cmd.positionMs)) {
          const curState = extractCurrentState();
          const durMs = curState?.durationMs || (hookedClock ? hookedClock.durationMs : 0) || (video ? video.duration * 1000 : 0);
          // Immediately update local text clock anchor so we don't briefly bounce back before the next tick
          if (curState) {
            textClockAnchorMs = Math.max(0, cmd.positionMs);
            textClockAnchorPerf = performance.now();
          }
          // 1. Always dispatch to MAIN-world page-hook.js (uses native MediaSession `seekto` + Spotify progressbar + detached <audio>)
          window.postMessage({ type: '__PLASTINKA_CMD__', action: 'seek', positionMs: cmd.positionMs, durationMs: durMs }, '*');
          // 2. Direct fallback if DOM video exists (YT Music / YouTube)
          if (video && (site === 'ytmusic' || site === 'youtube')) {
            try { video.currentTime = Math.max(0, cmd.positionMs / 1000); } catch { }
          } else if (site === 'spotify' && !hookedClock) {
            // Fallback if tab was never reloaded after extension install so page-hook.js isn't active yet
            seekSpotifyProgressBarFallback(cmd.positionMs, durMs);
          }
        }
        break;
      case 'shuffle': {
        const sel =
          site === 'ytmusic' ? 'ytmusic-player-bar .shuffle' :
          site === 'spotify' ? '[data-testid="control-button-shuffle"]' : '';
        if (sel) document.querySelector(sel)?.click();
        break;
      }
      case 'repeat': {
        const sel =
          site === 'ytmusic' ? 'ytmusic-player-bar .repeat' :
          site === 'spotify' ? '[data-testid="control-button-repeat"]' : '';
        if (sel) document.querySelector(sel)?.click();
        break;
      }
    }
  }

  function bindVideoListeners() {
    const media = getMediaElement();
    if (!media || media === boundMedia) return;
    boundMedia = media;
    for (const ev of ['play', 'pause', 'seeked', 'ratechange', 'loadedmetadata']) {
      media.addEventListener(ev, () => pushState(true), { passive: true });
    }
  }

  function resolveVerifiedNativeLyrics(state, curTrackSig) {
    if (site === 'spotify') {
      const tid = state.spotifyTrackId || '';
      // 1. Exact Spotify 22-char trackId match (100% guaranteed same track — zero possibility of wrong lyrics!)
      if (tid && spotifyLyricsByTrackId.has(tid)) {
        return spotifyLyricsByTrackId.get(tid);
      }
      // 2. If we don't know trackId yet, ONLY accept lyrics fetched AFTER this track switched AND matching cover hash!
      if (!tid && nativeLyrics && nativeLyrics.lines.length >= 3) {
        const sameSig = nativeLyrics.trackSig === curTrackSig;
        const arrivedAfterSwitch = nativeLyrics.ts >= lastTrackSwitchedAt - 150;
        const hashOk = Boolean(nativeLyrics.imageHash && state.coverHash && nativeLyrics.imageHash === state.coverHash);
        if (sameSig && arrivedAfterSwitch && hashOk) {
          return nativeLyrics;
        }
      }
      return null;
    }

    // Yandex Music / YouTube: strict current-track match ONLY (never carry over previous track!)
    if (nativeLyrics && nativeLyrics.lines.length >= 3) {
      if (nativeLyrics.trackSig === curTrackSig && nativeLyrics.ts >= lastTrackSwitchedAt - 150) {
        return nativeLyrics;
      }
    }
    return null;
  }

  let observedTrackRoot = null;
  let trackRootObserver = null;
  let trackChangeDebounce = 0;

  function observeTrackWidget() {
    const root =
      site === 'spotify' ? (document.querySelector('[data-testid="now-playing-widget"]') || document.querySelector('footer[data-testid="now-playing-bar"]')) :
      site === 'ytmusic' ? document.querySelector('ytmusic-player-bar') :
      site === 'yandex' ? document.querySelector('[class*="PlayerBarDesktop"], .bar') :
      null;
    if (!root || root === observedTrackRoot) return;
    if (trackRootObserver) {
      try { trackRootObserver.disconnect(); } catch { }
    }
    observedTrackRoot = root;
    trackRootObserver = new MutationObserver(() => {
      if (trackChangeDebounce) clearTimeout(trackChangeDebounce);
      trackChangeDebounce = setTimeout(() => pushState(true), 25);
    });
    trackRootObserver.observe(root, { characterData: true, childList: true, subtree: true });
  }

  let pushSeq = 0;

  function pushState(force = false) {
    if (inFlight && !force) return;
    bindVideoListeners();
    observeTrackWidget();

    const state = extractCurrentState();
    if (!state || !state.title || isPlaceholderTitle(state.title)) return;

    const now = Date.now();
    const curTrackSig = `${state.title}|${state.artist}`;
    const isTrackChange = curTrackSig !== lastTrackSigForNative;
    if (isTrackChange) {
      // Clear stale hardware clock on auto-advance so Track A's end position NEVER jumps onto Track B on frame 2!
      if (site === 'spotify' || site === 'yandex') {
        hookedClock = null;
      }
      const staleDur = prevTrackDurMs > 10000 && Math.abs(state.durationMs - prevTrackDurMs) < 90 && state.positionMs > 10000;
      const staleCarryPos = prevTrackPosMs > 10000 && state.positionMs > 10000 && Math.abs(state.positionMs - prevTrackPosMs) < 3500;
      if (staleDur || staleCarryPos) {
        state.positionMs = 0;
        textClockAnchorMs = 0;
        textClockAnchorPerf = performance.now();
      }
      if (state.durationMs > 10000) prevTrackDurMs = state.durationMs;
      lastTrackSigForNative = curTrackSig;
      lastTrackSwitchedAt = now;
      nativeLyrics = null;
      force = true;
    }
    prevTrackPosMs = state.positionMs;

    const verifiedNative = resolveVerifiedNativeLyrics(state, curTrackSig);
    if (verifiedNative && verifiedNative.lines.length >= 3) {
      state.syncedLines = verifiedNative.lines;
      state.syncedSource = verifiedNative.source;
    }

    delete state.spotifyTrackId;
    delete state.coverHash;

    const minInterval = state.status === 'Playing' ? 220 : 520;
    const syncedCount = state.syncedLines ? state.syncedLines.length : 0;
    const firstLineText = syncedCount > 0 ? state.syncedLines[0].text : '';
    const key = `${state.title}|${state.artist}|${state.status}|${Math.round((state.durationMs || 0) / 1000)}|${state.playbackRate}|${state.artworkUrl}|${state.isRemoteConnect ? 1 : 0}|${state.pageLyrics.length}|${syncedCount}|${firstLineText}`;
    if (!force && key === lastSentKey && now - lastSentAt < minInterval) return;

    lastSentKey = key;
    lastSentAt = now;
    state.sentAtUnixMs = now;
    state.seq = ++pushSeq;
    const mySeq = state.seq;
    inFlight = true;

    try {
      chrome.runtime.sendMessage({ type: 'MEDIA_STATE', payload: state }, (resp) => {
        if (mySeq === pushSeq) inFlight = false;
        if (chrome.runtime.lastError) return;
        if (resp && resp.command) {
          executeCommand(resp.command);
          setTimeout(() => pushState(true), 110);
          setTimeout(() => pushState(true), 360);
        }
      });
    } catch {
      if (mySeq === pushSeq) inFlight = false;
    }
  }

  setInterval(() => pushState(false), 240);
  setTimeout(() => pushState(true), 400);
})();
