const PORTS = [47821, 47822, 47823, 47824, 47825];
let activePort = 47821;
let connected = false;
let lastPingAt = 0;

// Dynamic multi-tab arbiter:
// Tracks EVERY open music tab and ALWAYS routes whichever tab is actually playing & audible!
// Never lets a paused background tab hijack another tab or native player (Spotify, VK, Telegram, etc.).
const tabsMap = new Map(); // tabId -> { tabId, payload, isPlaying, audible, active, startedPlayingAt, lastTrackSig, updatedAt }
let lastChosenTabId = null;
let lastTrack = null;

async function findHostPort() {
  for (const port of PORTS) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 500);
      const resp = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: ctrl.signal });
      clearTimeout(t);
      if (resp.ok) {
        const data = await resp.json();
        if (data && data.ok) {
          activePort = port;
          connected = true;
          lastPingAt = Date.now();
          return port;
        }
      }
    } catch { }
  }
  connected = false;
  return null;
}

async function postMediaState(payload) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 600);
    const resp = await fetch(`http://127.0.0.1:${activePort}/api/browser/state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    clearTimeout(t);
    if (resp.ok) {
      connected = true;
      lastPingAt = Date.now();
      return await resp.json();
    }
  } catch {
    connected = false;
    if (Date.now() - lastPingAt > 3000) {
      lastPingAt = Date.now();
      await findHostPort();
    }
  }
  return { ok: false };
}

function pruneStaleTabs(now) {
  for (const [id, entry] of tabsMap.entries()) {
    if (now - entry.updatedAt > 5000) {
      tabsMap.delete(id);
      if (lastChosenTabId === id) lastChosenTabId = null;
    }
  }
}

function pickBestTab(now) {
  pruneStaleTabs(now);
  let best = null;

  for (const entry of tabsMap.values()) {
    if (!best) {
      best = entry;
      continue;
    }
    // Tier 1: Playing + audible ALWAYS wins
    const aTier = entry.isPlaying ? (entry.audible ? 3 : 2) : 1;
    const bTier = best.isPlaying ? (best.audible ? 3 : 2) : 1;
    if (aTier !== bTier) {
      if (aTier > bTier) best = entry;
      continue;
    }
    // Within same playing tier: most recently started playback wins (no ping-pong between 2 tabs!)
    if (entry.isPlaying) {
      if (entry.startedPlayingAt > best.startedPlayingAt) {
        best = entry;
      } else if (entry.startedPlayingAt === best.startedPlayingAt && entry.active && !best.active) {
        best = entry;
      }
      continue;
    }
    // Both paused: keep previously chosen tab if still alive, else most recently updated
    if (entry.tabId === lastChosenTabId) {
      best = entry;
    } else if (best.tabId !== lastChosenTabId && entry.updatedAt > best.updatedAt) {
      best = entry;
    }
  }

  return best;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return false;

  if (msg.type === 'MEDIA_STATE') {
    const tabId = sender.tab ? sender.tab.id : -1;
    const now = Date.now();
    const payload = msg.payload || {};
    const isPlaying = payload.status === 'Playing';
    const audible = Boolean(sender.tab && sender.tab.audible);
    const active = Boolean(sender.tab && sender.tab.active);

    const prev = tabsMap.get(tabId);
    const trackSig = `${payload.title || ''}|${payload.artist || ''}|${payload.status || ''}`;
    const justStartedPlaying = isPlaying && (!prev || !prev.isPlaying || prev.lastTrackSig !== trackSig);

    const entry = {
      tabId,
      payload,
      isPlaying,
      audible,
      active,
      startedPlayingAt: justStartedPlaying
        ? now
        : (prev ? prev.startedPlayingAt : (isPlaying ? now : 0)),
      lastTrackSig: trackSig,
      updatedAt: now,
    };
    tabsMap.set(tabId, entry);

    const best = pickBestTab(now);
    if (!best || best.tabId !== tabId) {
      // Another tab is currently playing (or has higher priority) — ignore this background tab cleanly!
      sendResponse({ ok: true, ignored: true });
      return false;
    }

    lastChosenTabId = tabId;
    lastTrack = {
      title: payload.title || '',
      artist: payload.artist || '',
      appName: payload.appName || '',
      status: payload.status || 'Paused',
      positionMs: payload.positionMs || 0,
      durationMs: payload.durationMs || 0,
      hasLyrics: Boolean(payload.pageLyrics || (payload.syncedLines && payload.syncedLines.length > 0)),
      updatedAt: now,
    };

    postMediaState({ ...payload, audible, tabId }).then((res) => sendResponse(res));
    return true;
  }

  if (msg.type === 'GET_POPUP_STATUS') {
    (async () => {
      if (!connected || Date.now() - lastPingAt > 2500) {
        await findHostPort();
      }
      sendResponse({
        connected,
        port: activePort,
        lastTrack: lastTrack && Date.now() - lastTrack.updatedAt < 10000 ? lastTrack : null,
      });
    })();
    return true;
  }

  return false;
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabsMap.delete(tabId);
  if (tabId === lastChosenTabId) {
    lastChosenTabId = null;
  }
});
