(() => {
  if (window.__plastinkaPageHookInstalled) return;
  window.__plastinkaPageHookInstalled = true;

  const host = location.hostname;
  const site =
    host.includes('music.youtube.com') ? 'ytmusic' :
    host.includes('youtube.com') ? 'youtube' :
    host.includes('music.yandex') ? 'yandex' :
    host.includes('open.spotify.com') ? 'spotify' : 'browser';

  // =========================================================================
  // 1. Hardware <audio>/<video> clock hook (100% immune to Spotify 7s Canvas!)
  // =========================================================================
  let activeMedia = null;
  let lastClockEmit = 0;
  const trackedPool = [];

  function isValidMusicElement(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toUpperCase();
    // Allow volume === 0 (user turned slider down without muting Canvas loops)
    if (el.muted === true || el.loop === true) return false;

    const dur = el.duration;
    if (!Number.isFinite(dur) || dur <= 1) return false;
    // Reject short looping Canvas clips (<15s) while allowing Spotify Premium Music Videos (>=15s, unmuted, non-looping)
    if (site === 'spotify' || site === 'yandex') {
      if (tag !== 'AUDIO' && tag !== 'VIDEO') return false;
      if (dur < 15) return false;
      return true;
    }
    if ((site === 'ytmusic' || site === 'youtube') && dur < 12 && !el.closest('#movie_player, ytmusic-player')) {
      return false;
    }
    return true;
  }

  function pickBestActiveMedia() {
    // During Spotify crossfade/gapless transition, prefer the most-recently-started playing element!
    let best = null;
    for (let i = trackedPool.length - 1; i >= 0; i--) {
      const el = trackedPool[i];
      if (el && !el.paused && isValidMusicElement(el)) {
        if (!best || (el.__plastinkaStartedAt || 0) > (best.__plastinkaStartedAt || 0)) {
          best = el;
        }
      }
    }
    if (best) {
      activeMedia = best;
      return best;
    }
    const els = document.querySelectorAll('audio, video');
    for (const el of els) {
      trackElement(el);
      if (!el.paused && isValidMusicElement(el)) {
        activeMedia = el;
        return el;
      }
    }
    if (activeMedia && isValidMusicElement(activeMedia)) return activeMedia;
    return null;
  }

  function emitClock(force = false) {
    const el = pickBestActiveMedia();
    if (!el || !isValidMusicElement(el)) return;
    const now = performance.now();
    if (!force && now - lastClockEmit < 160) return;
    lastClockEmit = now;
    try {
      window.postMessage({
        type: '__PLASTINKA_MEDIA_CLOCK__',
        positionMs: (el.currentTime || 0) * 1000,
        durationMs: el.duration * 1000,
        paused: Boolean(el.paused),
        playbackRate: el.playbackRate || 1.0,
        ts: Date.now()
      }, '*');
    } catch { }
  }

  function trackElement(el) {
    if (!el || el.__plastinkaTracked) return;
    const tag = (el.tagName || '').toUpperCase();
    if (tag !== 'AUDIO' && tag !== 'VIDEO') return;
    if ((site === 'spotify' || site === 'yandex') && tag === 'VIDEO' && (el.muted || el.loop)) return;

    el.__plastinkaTracked = true;
    trackedPool.push(el);
    if (trackedPool.length > 16) trackedPool.shift();

    const onActive = () => {
      if (isValidMusicElement(el)) {
        el.__plastinkaStartedAt = performance.now();
        activeMedia = el;
        emitClock(true);
      }
    };
    el.addEventListener('play', onActive, { passive: true });
    el.addEventListener('playing', onActive, { passive: true });
    el.addEventListener('pause', () => { if (activeMedia === el) emitClock(true); }, { passive: true });
    el.addEventListener('seeked', () => { if (activeMedia === el || isValidMusicElement(el)) { activeMedia = el; emitClock(true); } }, { passive: true });
    el.addEventListener('loadedmetadata', () => { if (isValidMusicElement(el) && (!activeMedia || activeMedia.paused)) { activeMedia = el; emitClock(true); } }, { passive: true });
    // `timeupdate` keeps firing ~4Hz even when the browser is minimized (immune to setInterval throttling!)
    el.addEventListener('timeupdate', () => {
      if (!el.paused && isValidMusicElement(el)) {
        activeMedia = el;
        emitClock(false);
      }
    }, { passive: true });
  }

  try {
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      trackElement(this);
      if (isValidMusicElement(this)) {
        activeMedia = this;
        emitClock(true);
      }
      return origPlay.apply(this, arguments);
    };
  } catch { }

  try {
    const OrigAudio = window.Audio;
    if (typeof OrigAudio === 'function') {
      window.Audio = function (...args) {
        const inst = new OrigAudio(...args);
        trackElement(inst);
        return inst;
      };
      window.Audio.prototype = OrigAudio.prototype;
    }
  } catch { }

  setInterval(() => {
    const el = pickBestActiveMedia();
    if (el && !el.paused) emitClock(false);
  }, 190);

  // =========================================================================
  // 2. Capture native MediaSession action handlers (100% reliable Seek/Control!)
  // =========================================================================
  const mediaHandlers = {};
  try {
    if (typeof MediaSession !== 'undefined' && MediaSession.prototype?.setActionHandler) {
      const origSetHandler = MediaSession.prototype.setActionHandler;
      MediaSession.prototype.setActionHandler = function (action, handler) {
        try {
          if (action) mediaHandlers[action] = handler || null;
        } catch { }
        return origSetHandler.apply(this, arguments);
      };
    }
  } catch { }

  function seekSpotifyProgressBarDom(positionMs, durationMs) {
    if (!Number.isFinite(positionMs) || !Number.isFinite(durationMs) || durationMs <= 0) return false;
    const ratio = Math.min(0.999, Math.max(0, positionMs / durationMs));
    const root = document.querySelector('[data-testid="playback-progressbar"]');
    if (!root) return false;

    // Use <input type="range"> alone if present (avoids double-seeking with pointer events!)
    const rangeInput = root.querySelector('input[type="range"]');
    if (rangeInput) {
      try {
        const min = parseFloat(rangeInput.min) || 0;
        const max = parseFloat(rangeInput.max) || durationMs;
        const targetVal = Math.round(min + (max - min) * ratio);
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(rangeInput, String(targetVal));
        else rangeInput.value = String(targetVal);
        rangeInput.dispatchEvent(new Event('input', { bubbles: true }));
        rangeInput.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      } catch { }
    }

    const bar = root.querySelector('[data-testid="progress-bar"]') || root;
    const rect = bar.getBoundingClientRect();
    if (rect.width > 10 && rect.height > 0) {
      const clientX = rect.left + rect.width * ratio;
      const clientY = rect.top + rect.height / 2;
      const common = { bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: 1 };
      try {
        bar.dispatchEvent(new PointerEvent('pointerdown', { ...common, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
        bar.dispatchEvent(new MouseEvent('mousedown', common));
        bar.dispatchEvent(new PointerEvent('pointerup', { ...common, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
        bar.dispatchEvent(new MouseEvent('mouseup', { ...common, buttons: 0 }));
        bar.dispatchEvent(new MouseEvent('click', { ...common, buttons: 0 }));
        return true;
      } catch { }
    }
    return false;
  }

  window.addEventListener('message', (ev) => {
    if (ev.source !== window || !ev.data || ev.data.type !== '__PLASTINKA_CMD__') return;
    const { action, positionMs, durationMs } = ev.data;
    const el = pickBestActiveMedia();

    if (action === 'seek' && typeof positionMs === 'number' && Number.isFinite(positionMs)) {
      const targetSec = Math.max(0, positionMs / 1000);
      let handled = false;
      if (typeof mediaHandlers.seekto === 'function') {
        try {
          mediaHandlers.seekto({ action: 'seekto', seekTime: targetSec, fastSeek: false });
          handled = true;
        } catch { }
      }
      if (!handled && site === 'spotify') {
        handled = seekSpotifyProgressBarDom(positionMs, durationMs || (el ? el.duration * 1000 : 0));
      }
      if (!handled && el && Number.isFinite(el.duration) && el.duration > 1) {
        try {
          el.currentTime = Math.min(el.duration, targetSec);
          handled = true;
        } catch { }
      }
      setTimeout(() => emitClock(true), 90);
      return;
    }

    if (action === 'play') {
      if (typeof mediaHandlers.play === 'function') {
        try { mediaHandlers.play({ action: 'play' }); setTimeout(() => emitClock(true), 80); return; } catch { }
      }
      if (el && el.paused) {
        try { el.play().catch(() => {}); setTimeout(() => emitClock(true), 80); } catch { }
      }
      return;
    }
    if (action === 'pause') {
      if (typeof mediaHandlers.pause === 'function') {
        try { mediaHandlers.pause({ action: 'pause' }); setTimeout(() => emitClock(true), 80); return; } catch { }
      }
      if (el && !el.paused) {
        try { el.pause(); setTimeout(() => emitClock(true), 80); } catch { }
      }
      return;
    }
    if (action === 'next' && typeof mediaHandlers.nexttrack === 'function') {
      try { mediaHandlers.nexttrack({ action: 'nexttrack' }); return; } catch { }
    }
    if (action === 'prev' && typeof mediaHandlers.previoustrack === 'function') {
      try { mediaHandlers.previoustrack({ action: 'previoustrack' }); return; } catch { }
    }
  });

  // =========================================================================
  // 3. Spotify exact Track ID + HD Cover + Auto-Fetched Native Lyrics
  // =========================================================================
  let spotifyAuthHeader = '';
  let spotifyClientToken = '';
  let currentSpotifyTrack = null;
  const spotifyLyricsCache = new Map(); // trackId -> { lines, imageHash, ts }
  const spotifyTriedIds = new Map(); // trackId -> expiresAtMs (allows retry after transient 401/429/network error!)
  let localSpotifyDeviceId = '';

  function normalizeSpotifyImageUrl(raw) {
    if (!raw || typeof raw !== 'string') return '';
    let url = raw.trim();
    if (url.startsWith('spotify:image:')) {
      url = 'https://i.scdn.co/image/' + url.slice('spotify:image:'.length);
    }
    if (url.includes('i.scdn.co/image/ab67616d00004851')) {
      url = url.replace('ab67616d00004851', 'ab67616d0000b273');
    } else if (url.includes('i.scdn.co/image/ab67616d00001e02')) {
      url = url.replace('ab67616d00001e02', 'ab67616d0000b273');
    }
    return url;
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

  function emitNativeLyrics(source, lines, meta = {}) {
    if (!Array.isArray(lines) || lines.length < 3) return;
    try {
      window.postMessage({
        type: '__PLASTINKA_NATIVE_LYRICS__',
        source,
        lines,
        trackId: meta.trackId || '',
        imageHash: meta.imageHash || '',
        ts: Date.now()
      }, '*');
    } catch { }
  }

  function parseSpotifyColorLyrics(data) {
    const raw = data?.lyrics?.lines;
    if (!Array.isArray(raw) || raw.length < 3) return [];
    const syncType = String(data?.lyrics?.syncType || '').toUpperCase();
    if (syncType && syncType !== 'LINE_SYNCED' && syncType !== 'SYLLABLE_SYNCED') return [];
    const out = [];
    for (const item of raw) {
      const startMs = parseInt(item?.startTimeMs, 10);
      const text = String(item?.words || '').trim();
      if (!Number.isFinite(startMs) || !text || text === '♪') continue;
      const endMs = parseInt(item?.endTimeMs, 10);
      const words = [];
      if (Array.isArray(item?.syllables) && item.syllables.length > 1) {
        // Merge sub-word syllables (no trailing/leading space in Spotify syllable chars) into whole words
        let curWord = null;
        for (const syl of item.syllables) {
          const sStart = parseInt(syl?.startTimeMs, 10);
          const sEnd = parseInt(syl?.endTimeMs, 10);
          const rawChars = String(syl?.chars || '');
          const trimmed = rawChars.trim();
          if (!Number.isFinite(sStart) || !trimmed) continue;
          const safeEnd = Number.isFinite(sEnd) && sEnd > sStart ? sEnd : Math.max(0, sStart + 180);
          const startsNew = !curWord || /^\s/.test(rawChars) || curWord.endsWithSpace;
          if (startsNew) {
            curWord = { timeMs: Math.max(0, sStart), endMs: safeEnd, text: trimmed, endsWithSpace: /\s$/.test(rawChars) };
            words.push(curWord);
          } else {
            curWord.text += trimmed;
            curWord.endMs = Math.max(curWord.endMs, safeEnd);
            curWord.endsWithSpace = /\s$/.test(rawChars);
          }
        }
        for (const w of words) delete w.endsWithSpace;
      }
      out.push({
        timeMs: Math.max(0, startMs),
        endMs: Number.isFinite(endMs) && endMs > startMs ? endMs : 0,
        text,
        words: words.length > 1 ? words : []
      });
    }
    return out;
  }

  function autoFetchSpotifyLyrics(origFetch, trackId, imageUrl, imageHash) {
    if (!trackId || !spotifyAuthHeader) return;
    const cached = spotifyLyricsCache.get(trackId);
    if (cached && cached.lines.length >= 3) {
      emitNativeLyrics('Spotify (native)', cached.lines, { trackId, imageHash: cached.imageHash || imageHash });
      return;
    }
    const now = Date.now();
    const prevExpiry = spotifyTriedIds.get(trackId) || 0;
    if (prevExpiry > now) return;
    spotifyTriedIds.set(trackId, now + 10 * 60 * 1000);
    if (spotifyTriedIds.size > 120) {
      const first = spotifyTriedIds.keys().next().value;
      spotifyTriedIds.delete(first);
    }

    const imgSeg = imageUrl ? `/image/${encodeURIComponent(imageUrl)}` : '';
    const endpoint = `https://spclient.wg.spotify.com/color-lyrics/v2/track/${trackId}${imgSeg}?format=json&vocalRemoval=false&market=from_token`;
    const headers = {
      'Accept': 'application/json',
      'Authorization': spotifyAuthHeader,
      'app-platform': 'WebPlayer'
    };
    if (spotifyClientToken) headers['client-token'] = spotifyClientToken;

    origFetch(endpoint, { headers, credentials: 'omit' })
      .then((resp) => {
        if (!resp) return null;
        if (resp.status === 401 || resp.status === 429 || resp.status >= 500) {
          // Transient error: allow retry after 12s instead of blacklisting track permanently
          spotifyTriedIds.set(trackId, Date.now() + 12000);
          return null;
        }
        return resp.ok ? resp.json() : null;
      })
      .then((json) => {
        if (!json) return;
        const lines = parseSpotifyColorLyrics(json);
        if (lines.length >= 3) {
          spotifyLyricsCache.set(trackId, { lines, imageHash, ts: Date.now() });
          if (spotifyLyricsCache.size > 60) {
            const firstKey = spotifyLyricsCache.keys().next().value;
            spotifyLyricsCache.delete(firstKey);
          }
          emitNativeLyrics('Spotify (native)', lines, { trackId, imageHash });
        }
      })
      .catch(() => {
        spotifyTriedIds.set(trackId, Date.now() + 12000);
      });
  }

  function handleSpotifyPlayerState(ps, origFetch, isRemoteConnect = false) {
    if (!ps || typeof ps !== 'object') return;
    const track = ps.track || ps.item;
    if (!track || typeof track !== 'object') return;
    const uri = String(track.uri || '');
    const meta = track.metadata || {};
    if (uri.startsWith('spotify:ad:') || String(meta.is_advertisement || '') === 'true') {
      currentSpotifyTrack = null;
      try { window.postMessage({ type: '__PLASTINKA_SPOTIFY_STATE__', cleared: true, isAd: true }, '*'); } catch { }
      return;
    }
    const m = uri.match(/spotify:track:([A-Za-z0-9]{22})/);
    if (!m) return;

    const trackId = m[1];
    const title = String(meta.title || track.name || '').trim();
    const artist = String(meta.artist_name || (Array.isArray(track.artists) ? track.artists.map((a) => a.name).join(', ') : '') || '').trim();
    const album = String(meta.album_title || track.album?.name || '').trim();
    const rawImg = meta.image_xlarge_url || meta.image_large_url || meta.image_url || meta.image_small_url || '';
    const imageUrl = normalizeSpotifyImageUrl(rawImg);
    const imageHash = extractSpotifyImageHash(imageUrl);
    const durationMs = parseInt(ps.duration || meta.duration || track.duration_ms || '0', 10) || 0;

    if (!title) return;

    const prevId = currentSpotifyTrack?.trackId;
    currentSpotifyTrack = { trackId, title, artist, album, imageUrl, imageHash, durationMs, isRemoteConnect, ts: Date.now() };

    try {
      window.postMessage({
        type: '__PLASTINKA_SPOTIFY_STATE__',
        ...currentSpotifyTrack
      }, '*');
    } catch { }

    if (trackId !== prevId || (spotifyTriedIds.get(trackId) || 0) <= Date.now()) {
      if (spotifyLyricsCache.has(trackId)) {
        const cached = spotifyLyricsCache.get(trackId);
        emitNativeLyrics('Spotify (native)', cached.lines, { trackId, imageHash: cached.imageHash || imageHash });
      } else if (origFetch) {
        autoFetchSpotifyLyrics(origFetch, trackId, imageUrl, imageHash);
      }
    }
  }

  function detectRemoteConnect(cluster) {
    if (!cluster || typeof cluster !== 'object') return false;
    const activeDevId = String(cluster.active_device_id || '');
    if (!activeDevId) return false;
    if (localSpotifyDeviceId && activeDevId !== localSpotifyDeviceId) return true;
    const devs = cluster.devices;
    if (devs && typeof devs === 'object') {
      const act = devs[activeDevId];
      if (act && act.device_type && String(act.device_type).toUpperCase() === 'COMPUTER' && act.name && !String(act.name).toLowerCase().includes('web player')) {
        return true;
      }
    }
    return false;
  }

  function scanSpotifyClusterJson(json, origFetch) {
    if (!json || typeof json !== 'object') return;
    if (json.player_state) handleSpotifyPlayerState(json.player_state, origFetch, detectRemoteConnect(json));
    if (json.cluster?.player_state) handleSpotifyPlayerState(json.cluster.player_state, origFetch, detectRemoteConnect(json.cluster));
    if (Array.isArray(json.payloads)) {
      for (const p of json.payloads) {
        if (p && typeof p === 'object') {
          if (p.cluster?.player_state) handleSpotifyPlayerState(p.cluster.player_state, origFetch, detectRemoteConnect(p.cluster));
          if (p.player_state) handleSpotifyPlayerState(p.player_state, origFetch, detectRemoteConnect(p));
        }
      }
    }
  }

  // =========================================================================
  // 4. Native player synced lyrics fetch + dealer WebSocket interceptor
  // =========================================================================
  function parseLrcText(raw) {
    if (!raw || typeof raw !== 'string') return [];
    const lines = [];
    const rx = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    for (const row of raw.replace(/\r\n/g, '\n').split('\n')) {
      const matches = Array.from(row.matchAll(rx));
      if (matches.length === 0) continue;
      const text = row.replace(rx, '').trim();
      if (!text || /^\[?(verse|chorus|bridge|intro|outro|куплет|припев)/i.test(text)) continue;
      for (const m of matches) {
        const min = parseInt(m[1], 10) || 0;
        const sec = parseInt(m[2], 10) || 0;
        const fracRaw = m[3] || '0';
        const frac = parseInt(fracRaw.padEnd(3, '0').slice(0, 3), 10) || 0;
        const timeMs = (min * 60 + sec) * 1000 + frac;
        lines.push({ timeMs, endMs: 0, text, words: [] });
      }
    }
    lines.sort((a, b) => a.timeMs - b.timeMs);
    return lines;
  }

  function parseYouTubeTimedText(data) {
    const events = data?.events;
    if (!Array.isArray(events) || events.length < 3) return [];
    const out = [];
    for (const ev of events) {
      if (typeof ev?.tStartMs !== 'number' || !Array.isArray(ev?.segs)) continue;
      const lineStart = ev.tStartMs;
      const lineDur = typeof ev.dDurationMs === 'number' ? ev.dDurationMs : 3000;
      const words = [];
      let full = '';
      for (const seg of ev.segs) {
        const raw = String(seg?.utf8 || '');
        if (!raw || raw === '\n') continue;
        const wOff = typeof seg?.tOffsetMs === 'number' ? seg.tOffsetMs : 0;
        const trimmed = raw.trim();
        full += raw;
        if (trimmed) {
          words.push({
            timeMs: Math.max(0, lineStart + wOff),
            endMs: Math.max(0, lineStart + wOff + 260),
            text: trimmed
          });
        }
      }
      const clean = full.replace(/\s+/g, ' ').trim();
      if (!clean || clean === '♪') continue;
      const lineEnd = Math.max(lineStart + 400, lineStart + lineDur);
      for (let wi = 0; wi < words.length; wi++) {
        const nextStart = wi + 1 < words.length ? words[wi + 1].timeMs : lineEnd;
        words[wi].endMs = Math.max(words[wi].timeMs + 80, Math.min(nextStart, words[wi].timeMs + 1200));
      }
      out.push({
        timeMs: Math.max(0, lineStart),
        endMs: lineEnd,
        text: clean,
        words: words.length > 1 ? words : []
      });
    }
    return out;
  }

  function extractHeader(headers, name) {
    if (!headers) return '';
    try {
      if (typeof headers.get === 'function') return headers.get(name) || '';
      const lower = name.toLowerCase();
      if (Array.isArray(headers)) {
        for (const pair of headers) {
          if (pair && String(pair[0]).toLowerCase() === lower) return String(pair[1] || '');
        }
      } else if (typeof headers === 'object') {
        for (const k of Object.keys(headers)) {
          if (k.toLowerCase() === lower) return String(headers[k] || '');
        }
      }
    } catch { }
    return '';
  }

  let savedOrigFetch = null;

  try {
    const origFetch = window.fetch;
    savedOrigFetch = origFetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';

      if (site === 'spotify' && (url.includes('spotify.com') || url.includes('spclient'))) {
        try {
          const auth = extractHeader(init?.headers, 'authorization') || extractHeader(input?.headers, 'authorization');
          if (auth && auth.startsWith('Bearer ')) spotifyAuthHeader = auth;
          const ct = extractHeader(init?.headers, 'client-token') || extractHeader(input?.headers, 'client-token');
          if (ct) spotifyClientToken = ct;
        } catch { }
      }

      const p = origFetch.apply(this, arguments);

      if (site === 'spotify') {
        if (url.includes('color-lyrics/v2/track/')) {
          const idMatch = url.match(/color-lyrics\/v2\/track\/([A-Za-z0-9]{22})/i);
          const trackId = idMatch ? idMatch[1] : '';
          const imageHash = extractSpotifyImageHash(url);
          p.then((resp) => {
            if (!resp || !resp.ok) return;
            resp.clone().json().then((json) => {
              const lines = parseSpotifyColorLyrics(json);
              if (lines.length >= 3) {
                if (trackId) {
                  spotifyLyricsCache.set(trackId, { lines, imageHash, ts: Date.now() });
                }
                emitNativeLyrics('Spotify (native)', lines, { trackId, imageHash });
              }
            }).catch(() => { });
          }).catch(() => { });
        } else if (url.includes('connect-state/v1/')) {
          const devMatch = url.match(/\/devices\/hobs_([A-Za-z0-9]+)/);
          if (devMatch) localSpotifyDeviceId = devMatch[1];
          p.then((resp) => {
            if (!resp || !resp.ok) return;
            resp.clone().json().then((json) => scanSpotifyClusterJson(json, origFetch)).catch(() => { });
          }).catch(() => { });
        }
      } else if (site === 'yandex' && (url.includes('/lyrics') || url.includes('lyrics') || url.includes('.lrc'))) {
        p.then((resp) => {
          if (!resp || !resp.ok) return;
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          resp.clone().text().then((body) => {
            if (!body) return;
            if (body.includes('[00:') || body.includes('[01:') || ct.includes('text/plain')) {
              const lrcLines = parseLrcText(body);
              if (lrcLines.length >= 3) emitNativeLyrics('Yandex Music (native)', lrcLines);
              return;
            }
            try {
              const json = JSON.parse(body);
              const lrcStr = json?.lyrics?.text || json?.result?.lyrics || json?.lyric || '';
              if (typeof lrcStr === 'string' && lrcStr.includes('[')) {
                const lrcLines = parseLrcText(lrcStr);
                if (lrcLines.length >= 3) emitNativeLyrics('Yandex Music (native)', lrcLines);
              }
              const dlUrl = json?.result?.downloadUrl || json?.downloadUrl || '';
              if (typeof dlUrl === 'string' && dlUrl.startsWith('http')) {
                origFetch(dlUrl).then((r2) => r2.ok ? r2.text() : '').then((lrcBody) => {
                  const lrcLines = parseLrcText(lrcBody);
                  if (lrcLines.length >= 3) emitNativeLyrics('Yandex Music (native)', lrcLines);
                }).catch(() => { });
              }
            } catch { }
          }).catch(() => { });
        }).catch(() => { });
      } else if ((site === 'ytmusic' || site === 'youtube') && url.includes('timedtext') && url.includes('json3')) {
        p.then((resp) => {
          if (!resp || !resp.ok) return;
          resp.clone().json().then((json) => {
            const lines = parseYouTubeTimedText(json);
            if (lines.length >= 4) emitNativeLyrics('YouTube (captions)', lines);
          }).catch(() => { });
        }).catch(() => { });
      }

      return p;
    };
  } catch { }

  // Passively read Spotify dealer WebSocket track-state pushes (instant exact trackId + HD cover!)
  if (site === 'spotify') {
    try {
      const OrigWS = window.WebSocket;
      if (typeof OrigWS === 'function') {
        const WrappedWS = function (url, protocols) {
          const ws = protocols !== undefined ? new OrigWS(url, protocols) : new OrigWS(url);
          try {
            if (String(url || '').includes('dealer.spotify.com')) {
              ws.addEventListener('message', (ev) => {
                try {
                  if (typeof ev.data === 'string' && (ev.data.includes('spotify:track:') || ev.data.includes('spotify:ad:'))) {
                    const parsed = JSON.parse(ev.data);
                    scanSpotifyClusterJson(parsed, savedOrigFetch);
                  }
                } catch { }
              });
            }
          } catch { }
          return ws;
        };
        WrappedWS.prototype = OrigWS.prototype;
        WrappedWS.CONNECTING = OrigWS.CONNECTING;
        WrappedWS.OPEN = OrigWS.OPEN;
        WrappedWS.CLOSING = OrigWS.CLOSING;
        WrappedWS.CLOSED = OrigWS.CLOSED;
        window.WebSocket = WrappedWS;
      }
    } catch { }
  }
})();
