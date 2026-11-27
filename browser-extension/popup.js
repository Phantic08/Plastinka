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
      status.textContent = 'Подключено к живым обоям';
      port.textContent = `Локальный мост · порт ${res.port}`;
    } else {
      dot.classList.remove('ok');
      status.textContent = 'Живые обои не запущены';
      port.textContent = 'Запусти Plastinka.exe';
    }

    if (res.lastTrack && res.lastTrack.title) {
      track.textContent = res.lastTrack.title;
      artist.textContent = res.lastTrack.artist || res.lastTrack.appName;
      meta.textContent = `${res.lastTrack.appName} · ${fmt(res.lastTrack.positionMs)} / ${fmt(res.lastTrack.durationMs)}${res.lastTrack.hasLyrics ? ' · текст со страницы' : ''}`;
    } else {
      track.textContent = 'Открой вкладку с музыкой';
      artist.textContent = 'Трек подхватится автоматически';
      meta.textContent = '';
    }
  });
}

refresh();
setInterval(refresh, 1000);
