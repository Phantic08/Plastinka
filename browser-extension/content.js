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
    site === 'yandex' ? 'Яндекс Музыка' :
    site === 'spotify' ? 'Spotify' : 'Браузер';

  let lastSentKey = '';
  let lastSentAt = 0;
  let boundMedia = null;
  let inFlight = false;

  // Live hardware audio clock & native synced lyrics forwarded from MAIN-world page-hook.js!
  let hookedClock = null;
  let nativeLyrics = null;
  let lastTrackSigForNative = '';
  let lastTrackSwitchedAt = 0;
  let prevTrackDurMs = 0;
  let prevTrackPosMs = 0;

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || typeof ev.data !== 'object') return;
    if (ev.data.type === '__PLASTINKA_MEDIA_CLOCK__') {
      hookedClock = {
        positionMs: Number(ev.data.positionMs) || 0,
        durationMs: Number(ev.data.durationMs) || 0,
        paused: Boolean(ev.data.paused),
        playbackRate: Number(ev.data.playbackRate) || 1.0,
        ts: Number(ev.data.ts) || Date.now()
      };
    } else if (ev.data.type === '__PLASTINKA_NATIVE_LYRICS__' && Array.isArray(ev.data.lines) && ev.data.lines.length >= 3) {
      nativeLyrics = {
        source: String(ev.data.source || 'Плеер (родные)'),
        lines: ev.data.lines,
        ts: Number(ev.data.ts) || Date.now(),
        trackSig: lastTrackSigForNative
      };
      pushState(true);
    }
  });

  // Edge-locked sub-second clock for integer-second DOM counters (Spotify Web, Yandex Music, YT fallback):
  // Captures the EXACT millisecond when "1:23" flips to "1:24" so position glides smoothly at 1ms precision!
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

  function updateEdgeLockedTextClock(trackSig, rawSecMs, isPlaying) {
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
      // Exact moment the second flipped (e.g. 1:23 -> 1:24) OR user seeked!
      textClockRawSecMs = rawSecMs;
      textClockAnchorMs = rawSecMs;
      textClockAnchorPerf = nowPerf;
      return Math.max(0, rawSecMs);
    }

    if (!isPlaying) {
      textClockAnchorPerf = nowPerf;
      return Math.max(0, textClockAnchorMs);
    }

    // Smooth monotonic glide inside the current second (never snaps backwards!)
    const elapsed = Math.min(1080, Math.max(0, nowPerf - textClockAnchorPerf));
    return Math.max(0, textClockAnchorMs + elapsed);
  }

  function observeTimeNode(el) {
    if (!el || el === observedTimeEl) return;
    if (timeObserver) {
      try { timeObserver.disconnect(); } catch { }
    }
    observedTimeEl = el;
    timeObserver = new MutationObserver(() => {
      // Trigger an immediate edge-locked update the EXACT millisecond the displayed second flips!
      pushState(true);
    });
    timeObserver.observe(el, { characterData: true, childList: true, subtree: true });
  }

  function parseTimeText(str) {
    if (!str) return 0;
    const parts = str.trim().split(':').map((p) => parseInt(p, 10));
    if (parts.some((n) => Number.isNaN(n))) return 0;
    if (parts.length === 2) return (parts[0] * 60 + parts[1]) * 1000;
    if (parts.length === 3) return (parts[0] * 3600 + parts[1] * 60 + parts[2]) * 1000;
    return 0;
  }

  function upgradeArtworkUrl(url) {
    if (!url) return '';
    // Upgrade Google/YouTube Music tiny 60x60 thumbnails to crisp 544x544 covers
    if (url.includes('googleusercontent.com') || url.includes('ggpht.com')) {
      return url.replace(/=w\d+-h\d+[^&]*/i, '=w544-h544-l90-rj');
    }
    return url;
  }

  function getMediaElement() {
    if (site === 'youtube') {
      return document.querySelector('video.html5-main-video') || document.querySelector('video');
    }
    const vids = Array.from(document.querySelectorAll('video, audio'));
    return vids.find((el) => !el.paused && el.duration > 0) || vids.find((el) => el.duration > 0) || vids[0] || null;
  }

  function extractYtMusic() {
    const video = getMediaElement();
    const bar = document.querySelector('ytmusic-player-bar');
    if (!bar && !video) return null;

    const titleEl = bar?.querySelector('.title.ytmusic-player-bar') || document.querySelector('ytmusic-player-bar yt-formatted-string.title');
    const title = titleEl?.textContent?.trim() || '';
    if (!title) return null;

    let artist = '';
    const bylineLinks = bar?.querySelectorAll('.byline.ytmusic-player-bar a');
    if (bylineLinks && bylineLinks.length > 0) {
      artist = bylineLinks[0].textContent?.trim() || '';
    } else {
      const bylineRaw = bar?.querySelector('.byline.ytmusic-player-bar')?.textContent?.trim() || '';
      artist = bylineRaw.split('•')[0]?.trim() || '';
    }
    // Skip transient half-updated YT Music DOM frame right during a song switch (when title updated but artist is still empty!)
    if (!artist && bar) return null;

    const img = bar?.querySelector('img.image');
    const artworkUrl = upgradeArtworkUrl(img?.src || '');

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
      positionMs = updateEdgeLockedTextClock(`${title}|${artist}`, rawSecMs, status === 'Playing');
    }

    // Grab official lyrics from YT Music's Lyrics tab if rendered in DOM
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
      // YT Music often plays from home/playlists without ?v= in location.search — extract exact videoId from player DOM!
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

    // Skip YouTube ads so ad titles don't hijack lyrics
    if (document.querySelector('.ad-showing')) return null;

    const title =
      document.querySelector('h1.ytd-watch-metadata yt-formatted-string')?.textContent?.trim() ||
      document.querySelector('h1.title yt-formatted-string')?.textContent?.trim() ||
      document.title.replace(/\s*-\s*YouTube\s*$/i, '').trim();
    if (!title) return null;

    const artist =
      document.querySelector('#owner #channel-name a')?.textContent?.trim() ||
      document.querySelector('ytd-channel-name a')?.textContent?.trim() ||
      '';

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
    const title =
      document.querySelector('[class*="Meta_title"]')?.textContent?.trim() ||
      document.querySelector('.track__title')?.textContent?.trim() ||
      navigator.mediaSession?.metadata?.title || '';
    if (!title) return null;

    const artist =
      document.querySelector('[class*="Meta_artists"]')?.textContent?.trim() ||
      document.querySelector('.track__artists')?.textContent?.trim() ||
      navigator.mediaSession?.metadata?.artist || '';

    const artArr = navigator.mediaSession?.metadata?.artwork || [];
    const artworkUrl =
      (artArr.length > 0 ? artArr[artArr.length - 1].src : '') ||
      document.querySelector('[class*="PlayerBarDesktop"] img, .entity-cover__image')?.getAttribute('src') || '';

    const media = getMediaElement();
    let positionMs = 0;
    let durationMs = 0;
    let status = navigator.mediaSession?.playbackState === 'playing' ? 'Playing' : 'Paused';
    let playbackRate = 1.0;

    if (media && Number.isFinite(media.duration) && media.duration > 0) {
      positionMs = (media.currentTime || 0) * 1000;
      durationMs = media.duration * 1000;
      status = media.paused ? 'Paused' : 'Playing';
      playbackRate = media.playbackRate || 1.0;
    } else if (hookedClock && hookedClock.durationMs > 1000 && Date.now() - hookedClock.ts < 3500) {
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
      positionMs = updateEdgeLockedTextClock(`${title}|${artist}`, rawSecMs, status === 'Playing');
    }

    let pageLyrics = '';
    const lyricNodes = document.querySelectorAll('[class*="SyncLyricsLine"], [class*="LyricsLine"], .lyrics__text');
    if (lyricNodes.length > 0) {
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
    const title =
      document.querySelector('[data-testid="context-item-info-title"]')?.textContent?.trim() ||
      navigator.mediaSession?.metadata?.title || '';
    if (!title) return null;

    const artist =
      document.querySelector('[data-testid="context-item-info-subtitles"]')?.textContent?.trim() ||
      navigator.mediaSession?.metadata?.artist || '';

    const artworkUrl =
      document.querySelector('[data-testid="cover-art-image"]')?.getAttribute('src') || '';

    const posEl = document.querySelector('[data-testid="playback-position"]');
    const durEl = document.querySelector('[data-testid="playback-duration"]');
    observeTimeNode(posEl);

    const pp = document.querySelector('[data-testid="control-button-playpause"]');
    const label = (pp?.getAttribute('aria-label') || '').toLowerCase();
    const status = label.includes('pause') || label.includes('пауза') ? 'Playing' : 'Paused';

    const rawSecMs = parseTimeText(posEl?.textContent);
    let durationMs = parseTimeText(durEl?.textContent);
    let positionMs = updateEdgeLockedTextClock(`${title}|${artist}`, rawSecMs, status === 'Playing');
    let playbackRate = 1.0;

    // Prefer exact 1ms hardware <audio> clock captured by page-hook.js over laggy integer-second DOM label!
    if (hookedClock && hookedClock.durationMs > 1000 && Date.now() - hookedClock.ts < 3500) {
      const elapsed = hookedClock.paused ? 0 : Math.max(0, Date.now() - hookedClock.ts) * hookedClock.playbackRate;
      positionMs = Math.min(hookedClock.durationMs, hookedClock.positionMs + elapsed);
      durationMs = hookedClock.durationMs;
      playbackRate = hookedClock.playbackRate;
    } else if (status === 'Playing') {
      // Spotify Web integer DOM label systematically lags real audio output by ~280ms
      positionMs += 280;
    }

    let pageLyrics = '';
    const lines = document.querySelectorAll('[data-testid="lyrics-line"]');
    if (lines.length > 0) {
      pageLyrics = Array.from(lines).map((n) => (n.textContent || '').trim()).filter(Boolean).join('\n');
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

  function extractCurrentState() {
    if (site === 'ytmusic') return extractYtMusic();
    if (site === 'youtube') return extractYouTube();
    if (site === 'yandex') return extractYandexMusic();
    if (site === 'spotify') return extractSpotifyWeb();
    return null;
  }

  function executeCommand(cmd) {
    if (!cmd || !cmd.action) return;
    const video = getMediaElement();

    switch (cmd.action) {
      case 'toggle': {
        if (site === 'ytmusic') {
          const btn = document.querySelector('ytmusic-player-bar #play-pause-button');
          if (btn) { btn.click(); return; }
        } else if (site === 'spotify') {
          const btn = document.querySelector('[data-testid="control-button-playpause"]');
          if (btn) { btn.click(); return; }
        }
        if (video) {
          if (video.paused) video.play().catch(() => {});
          else video.pause();
        }
        break;
      }
      case 'play':
        if (video) video.play().catch(() => {});
        break;
      case 'pause':
      case 'stop':
        if (video) video.pause();
        break;
      case 'next': {
        nativeLyrics = null;
        hookedClock = null;
        const sel =
          site === 'ytmusic' ? 'ytmusic-player-bar .next-button' :
          site === 'youtube' ? '.ytp-next-button' :
          site === 'spotify' ? '[data-testid="control-button-skip-forward"]' :
          '[data-test-id="NEXT_TRACK_BUTTON"], button[aria-label*="Следующ"], button[aria-label*="Next"], [class*="BaseSonataControlsDesktop_sonataButton"]:last-of-type, .player-controls__btn_next';
        document.querySelector(sel)?.click();
        break;
      }
      case 'prev': {
        nativeLyrics = null;
        hookedClock = null;
        const sel =
          site === 'ytmusic' ? 'ytmusic-player-bar .previous-button' :
          site === 'youtube' ? '.ytp-prev-button' :
          site === 'spotify' ? '[data-testid="control-button-skip-back"]' :
          '[data-test-id="PREVIOUS_TRACK_BUTTON"], button[aria-label*="Предыдущ"], button[aria-label*="Previous"], .player-controls__btn_prev';
        document.querySelector(sel)?.click();
        break;
      }
      case 'seek':
        if (video && typeof cmd.positionMs === 'number' && Number.isFinite(cmd.positionMs)) {
          video.currentTime = Math.max(0, cmd.positionMs / 1000);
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

  function pushState(force = false) {
    if (inFlight && !force) return;
    bindVideoListeners();

    const state = extractCurrentState();
    if (!state || !state.title || isPlaceholderTitle(state.title)) return;

    const now = Date.now();
    const curTrackSig = `${state.title}|${state.artist}`;
    if (curTrackSig !== lastTrackSigForNative) {
      // Guard against stale previous-track duration OR leftover 2:30 position on the first tick after Next/Prev!
      const staleDur = prevTrackDurMs > 10000 && Math.abs(state.durationMs - prevTrackDurMs) < 90 && state.positionMs > 10000;
      const staleCarryPos = prevTrackPosMs > 10000 && state.positionMs > 10000 && Math.abs(state.positionMs - prevTrackPosMs) < 2500;
      if (staleDur || staleCarryPos) {
        return;
      }
      if (state.durationMs > 10000) prevTrackDurMs = state.durationMs;
      lastTrackSigForNative = curTrackSig;
      lastTrackSwitchedAt = now;
      // Only keep native lyrics if they were fetched right as this new track loaded (<2.5s ago)
      if (nativeLyrics && now - nativeLyrics.ts > 2500) {
        nativeLyrics = null;
      }
    }
    prevTrackPosMs = state.positionMs;

    if (nativeLyrics && nativeLyrics.lines.length >= 3) {
      const freshForCurrentTrack =
        nativeLyrics.trackSig === curTrackSig ||
        Math.abs(nativeLyrics.ts - lastTrackSwitchedAt) < 4000;
      if (freshForCurrentTrack) {
        state.syncedLines = nativeLyrics.lines;
        state.syncedSource = nativeLyrics.source;
      }
    }

    const minInterval = state.status === 'Playing' ? 220 : 800;
    const syncedCount = state.syncedLines ? state.syncedLines.length : 0;
    const key = `${state.title}|${state.artist}|${state.status}|${state.playbackRate}|${state.pageLyrics.length}|${syncedCount}`;
    if (!force && key === lastSentKey && now - lastSentAt < minInterval) return;

    lastSentKey = key;
    lastSentAt = now;
    state.sentAtUnixMs = now;
    inFlight = true;

    try {
      chrome.runtime.sendMessage({ type: 'MEDIA_STATE', payload: state }, (resp) => {
        inFlight = false;
        if (chrome.runtime.lastError) return;
        if (resp && resp.command) {
          executeCommand(resp.command);
          setTimeout(() => pushState(true), 90);
        }
      });
    } catch {
      inFlight = false;
    }
  }

  setInterval(() => pushState(false), 240);
  setTimeout(() => pushState(true), 400);
})();
