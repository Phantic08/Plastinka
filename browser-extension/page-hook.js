(() => {
  if (window.__plastinkaPageHookInstalled) return;
  window.__plastinkaPageHookInstalled = true;

  const host = location.hostname;
  const site =
    host.includes('music.youtube.com') ? 'ytmusic' :
    host.includes('youtube.com') ? 'youtube' :
    host.includes('music.yandex') ? 'yandex' :
    host.includes('open.spotify.com') ? 'spotify' : 'browser';

  // 1. Hardware <audio>/<video> clock hook (catches detached `new Audio()` elements on Spotify Web & Yandex Music!)
  let activeMedia = null;
  let lastClockEmit = 0;

  function emitClock(force = false) {
    if (!activeMedia) return;
    const dur = activeMedia.duration;
    if (!Number.isFinite(dur) || dur <= 1) return;
    const now = performance.now();
    if (!force && now - lastClockEmit < 160) return;
    lastClockEmit = now;
    try {
      window.postMessage({
        type: '__PLASTINKA_MEDIA_CLOCK__',
        positionMs: (activeMedia.currentTime || 0) * 1000,
        durationMs: dur * 1000,
        paused: Boolean(activeMedia.paused),
        playbackRate: activeMedia.playbackRate || 1.0,
        ts: Date.now()
      }, '*');
    } catch { }
  }

  function trackElement(el) {
    if (!el || el.__plastinkaTracked) return;
    el.__plastinkaTracked = true;
    const onActive = () => {
      activeMedia = el;
      emitClock(true);
    };
    el.addEventListener('play', onActive, { passive: true });
    el.addEventListener('playing', onActive, { passive: true });
    el.addEventListener('pause', () => { if (activeMedia === el) emitClock(true); }, { passive: true });
    el.addEventListener('seeked', () => { if (activeMedia === el) emitClock(true); }, { passive: true });
    el.addEventListener('loadedmetadata', () => { if (activeMedia === el || !activeMedia) { activeMedia = el; emitClock(true); } }, { passive: true });
  }

  try {
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      trackElement(this);
      activeMedia = this;
      emitClock(true);
      return origPlay.apply(this, arguments);
    };
  } catch { }

  // Also hook `new Audio(...)` used by Yandex Music / Web players so detached elements never escape tracking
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
    if (!activeMedia || activeMedia.paused) {
      const els = document.querySelectorAll('audio, video');
      for (const el of els) {
        trackElement(el);
        if (!el.paused && Number.isFinite(el.duration) && el.duration > 1) {
          activeMedia = el;
          break;
        }
      }
    }
    if (activeMedia && !activeMedia.paused) emitClock(false);
  }, 180);

  // 2. Native player synced lyrics fetch interceptor (0% CPU, 100% locked to the exact playing master!)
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

  function emitNativeLyrics(source, lines) {
    if (!Array.isArray(lines) || lines.length < 3) return;
    try {
      window.postMessage({
        type: '__PLASTINKA_NATIVE_LYRICS__',
        source,
        lines,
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
      out.push({
        timeMs: Math.max(0, startMs),
        endMs: Number.isFinite(endMs) && endMs > startMs ? endMs : 0,
        text,
        words: []
      });
    }
    return out;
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
      out.push({
        timeMs: Math.max(0, lineStart),
        endMs: Math.max(lineStart + 400, lineStart + lineDur),
        text: clean,
        words: words.length > 1 ? words : []
      });
    }
    return out;
  }

  try {
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const p = origFetch.apply(this, arguments);

      if (site === 'spotify' && url.includes('color-lyrics')) {
        p.then((resp) => {
          if (!resp || !resp.ok) return;
          resp.clone().json().then((json) => {
            const lines = parseSpotifyColorLyrics(json);
            if (lines.length >= 3) emitNativeLyrics('Spotify (родные)', lines);
          }).catch(() => { });
        }).catch(() => { });
      } else if (site === 'yandex' && (url.includes('/lyrics') || url.includes('lyrics') || url.includes('.lrc'))) {
        p.then((resp) => {
          if (!resp || !resp.ok) return;
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          resp.clone().text().then((body) => {
            if (!body) return;
            if (body.includes('[00:') || body.includes('[01:') || ct.includes('text/plain')) {
              const lrcLines = parseLrcText(body);
              if (lrcLines.length >= 3) emitNativeLyrics('Яндекс Музыка (родные)', lrcLines);
              return;
            }
            try {
              const json = JSON.parse(body);
              const lrcStr = json?.lyrics?.text || json?.result?.lyrics || json?.lyric || '';
              if (typeof lrcStr === 'string' && lrcStr.includes('[')) {
                const lrcLines = parseLrcText(lrcStr);
                if (lrcLines.length >= 3) emitNativeLyrics('Яндекс Музыка (родные)', lrcLines);
              }
              const dlUrl = json?.result?.downloadUrl || json?.downloadUrl || '';
              if (typeof dlUrl === 'string' && dlUrl.startsWith('http')) {
                origFetch(dlUrl).then((r2) => r2.ok ? r2.text() : '').then((lrcBody) => {
                  const lrcLines = parseLrcText(lrcBody);
                  if (lrcLines.length >= 3) emitNativeLyrics('Яндекс Музыка (родные)', lrcLines);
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
            if (lines.length >= 4) emitNativeLyrics('YouTube (субтитры)', lines);
          }).catch(() => { });
        }).catch(() => { });
      }

      return p;
    };
  } catch { }
})();
