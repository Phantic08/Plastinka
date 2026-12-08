const isRu = ((chrome.i18n && chrome.i18n.getUILanguage ? chrome.i18n.getUILanguage() : navigator.language) || '')
  .toLowerCase()
  .startsWith('ru');

const L = isRu
  ? {
      docTitle: 'Plastinka — Мост для музыки',
      checking: 'Проверка подключения...',
      connected: 'Подключено к живым обоям',
      bridgePort: (p) => `Локальный мост · порт ${p}`,
      disconnected: 'Живые обои не запущены',
      runHint: 'Запусти Plastinka.exe',
      idleTitle: 'Открой вкладку с музыкой',
      idleSub: 'Трек подхватится автоматически',
      pageLyrics: ' · текст со страницы',
      sites: 'Работает на: YouTube Music, YouTube, Яндекс Музыка, Spotify Web.',
    }
  : {
      docTitle: 'Plastinka — Music Bridge',
      checking: 'Checking connection...',
      connected: 'Connected to Plastinka',
      bridgePort: (p) => `Local bridge · port ${p}`,
      disconnected: 'Plastinka is not running',
      runHint: 'Launch Plastinka.exe',
      idleTitle: 'Open a music tab',
      idleSub: 'Playback is detected automatically',
      pageLyrics: ' · page lyrics',
      sites: 'Works on: YouTube Music, YouTube, Yandex Music, Spotify Web.',
    };

document.documentElement.lang = isRu ? 'ru' : 'en';
document.title = L.docTitle;
document.getElementById('status').textContent = L.checking;
document.getElementById('track').textContent = L.idleTitle;
document.getElementById('artist').textContent = L.idleSub;
document.getElementById('sites').textContent = L.sites;

function fmtApp(name) {
  if (!name) return '';
  if (isRu) return name.replace(/\bYandex Music\b/g, 'Яндекс Музыка').replace(/\bBrowser\b/g, 'Браузер');
  return name.replace(/Яндекс Музыка/g, 'Yandex Music').replace(/Браузер/g, 'Browser');
}

function fmt(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

function refresh() {
  chrome.runtime.sendMessage({ type: 'GET_POPUP_STATUS' }, (res) => {
    if (chrome.runtime.lastError || !res) return;
    const dot = document.getElementById('dot');
    const status = document.getElementById('status');
    const port = document.getElementById('port');
    const track = document.getElementById('track');
    const artist = document.getElementById('artist');
    const meta = document.getElementById('meta');

    if (res.connected) {
      dot.classList.add('ok');
      status.textContent = L.connected;
      port.textContent = L.bridgePort(res.port);
    } else {
      dot.classList.remove('ok');
      status.textContent = L.disconnected;
      port.textContent = L.runHint;
    }

    if (res.lastTrack && res.lastTrack.title) {
      const app = fmtApp(res.lastTrack.appName);
      track.textContent = res.lastTrack.title;
      artist.textContent = res.lastTrack.artist || app;
      meta.textContent = `${app} · ${fmt(res.lastTrack.positionMs)} / ${fmt(res.lastTrack.durationMs)}${res.lastTrack.hasLyrics ? L.pageLyrics : ''}`;
    } else {
      track.textContent = L.idleTitle;
      artist.textContent = L.idleSub;
      meta.textContent = '';
    }
  });
}

refresh();
setInterval(refresh, 1000);
