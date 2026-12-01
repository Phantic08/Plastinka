using System.Diagnostics;
using System.Text.Json;
using Plastinka.Host.Models;
using Plastinka.Host.Native;
using Plastinka.Host.Services;
using Microsoft.Web.WebView2.Core;
using Microsoft.Win32;

namespace Plastinka.Host.UI;

/// <summary>
/// Central multi-monitor coordinator, compact hide-to-tray settings window owner,
/// Windows accent color watcher, Virtual Desktop resilience manager, and IPC hub.
/// </summary>
public sealed class TrayApplicationContext : ApplicationContext
{
    private const string AutoStartRegKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string AutoStartValueName = "Plastinka";

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly Control _uiMarshal;
    private readonly ConfigService _configService;
    private readonly LocalAudioProxyServer _proxy;
    private readonly SmtcMediaService _smtc;
    private readonly WasapiAudioService _audio;
    private readonly TrackLauncherService _launcher;
    private readonly LyricsService _lyrics;
    private readonly AiLyricsAlignerService _aligner;
    private readonly WindowsThemeService _winTheme;
    private readonly VirtualDesktopWatcher _vdWatcher;
    private readonly SystemMonitorService _sysMon;
    private readonly DesktopMouseHook _mouseHook;
    private readonly GlobalHotkeyWindow _hotkeys;
    private readonly TaskbarAutoHideManager _taskbarAutoHide;
    private readonly NotifyIcon _trayIcon;

    private readonly string _uiDistPath;
    private readonly string? _devUrl;
    private CoreWebView2Environment? _webViewEnv;

    private readonly List<DesktopSurfaceForm> _surfaces = new();
    private SettingsWindowForm? _settingsWindow;

    private bool _editMode;
    private bool _restoreSettingsAfterEdit;
    private bool _manualPaused;
    private bool _fullscreenPaused;
    private bool _builtinActive;
    private string _lastLyricsTrackKey = "";
    private LyricsPayloadDto? _lastLyrics;
    private WeatherDto? _lastWeather;
    private SystemStatsDto? _lastStats;
    private MediaStateDto _lastBroadcastMedia = new();

    private long _browserPlayingUntilMonoMs;
    private long _browserConnectedUntilMonoMs;
    private string _browserPlayingTrackKey = "";
    private string _browserLastSig = "";
    private double _browserLastEmitPosMs = -9999;
    private double _browserLastRawPosMs = -9999;
    private long _browserLastEmitMonoMs;
    private string _browserLyricsTrackKey = "";
    private string _browserPageLyrics = "";
    private List<LyricsLineDto>? _browserSyncedLines;
    private string _browserSyncedSource = "";
    private string _browserVideoId = "";
    private string _browserVideoTrackKey = "";
    private CancellationTokenSource? _aiAlignCts;
    private long _lyricsFetchSeq;
    private long _skipGraceUntilMonoMs;
    private double _lastLyricsFetchedDurSec;

    private readonly System.Threading.Timer _weatherTimer;
    private readonly System.Windows.Forms.Timer _bootTimer;
    private readonly System.Windows.Forms.Timer _healthTimer;

    public TrayApplicationContext(string uiDistPath, string? devUrl)
    {
        _uiDistPath = uiDistPath;
        _devUrl = devUrl;

        _uiMarshal = new Control();
        _ = _uiMarshal.Handle;

        _configService = new ConfigService();
        _proxy = new LocalAudioProxyServer();
        _smtc = new SmtcMediaService(_proxy);
        _audio = new WasapiAudioService();
        _launcher = new TrackLauncherService(_proxy);
        _lyrics = new LyricsService(_configService.DataDirectory, _launcher.YtDlpPath);
        _aligner = new AiLyricsAlignerService(_configService.DataDirectory);
        _winTheme = new WindowsThemeService();
        _vdWatcher = new VirtualDesktopWatcher();
        _sysMon = new SystemMonitorService();
        _mouseHook = new DesktopMouseHook();
        _hotkeys = new GlobalHotkeyWindow();
        _taskbarAutoHide = new TaskbarAutoHideManager();

        _trayIcon = new NotifyIcon
        {
            Icon = Program.LoadEmbeddedIcon(),
            Text = "Plastinka — ЛКМ: настройки, ПКМ: меню",
            Visible = true
        };
        _trayIcon.MouseClick += (_, e) =>
        {
            if (e.Button == MouseButtons.Left) ToggleSettingsWindow();
        };
        _trayIcon.DoubleClick += (_, _) => ShowSettingsWindow();
        RebuildTrayMenu();

        WireEvents();

        _weatherTimer = new System.Threading.Timer(_ =>
        {
            try { _ = RefreshWeatherAsync(); } catch { }
        }, null, 2000, 15 * 60 * 1000);

        SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;

        _bootTimer = new System.Windows.Forms.Timer { Interval = 30 };
        _bootTimer.Tick += async (_, _) =>
        {
            _bootTimer.Stop();
            await StartAsync();
        };
        _bootTimer.Start();

        // Watchdog protects surfaces from Win+D / 3-finger touchpad Show Desktop swipe minimization!
        _healthTimer = new System.Windows.Forms.Timer { Interval = 450 };
        _healthTimer.Tick += (_, _) =>
        {
            if (_editMode) return;
            foreach (var s in _surfaces.ToArray())
            {
                s.EnsureDesktopHealth(forceReattach: false);
            }
        };
        _healthTimer.Start();
    }

    private void RunOnUi(Action action)
    {
        if (_uiMarshal.IsDisposed || !_uiMarshal.IsHandleCreated) return;
        if (_uiMarshal.InvokeRequired)
        {
            try { _uiMarshal.BeginInvoke(action); } catch { }
        }
        else
        {
            try { action(); } catch (Exception ex) { Program.LogError("RunOnUi", ex); }
        }
    }

    private void WireEvents()
    {
        _smtc.MediaChanged += OnSmtcMediaChanged;
        _proxy.BrowserMediaUpdated += OnBrowserMediaUpdated;

        _audio.CompactSpectrumUpdated += rawSpec =>
        {
            if (_manualPaused || _fullscreenPaused) return;
            foreach (var s in _surfaces.ToArray())
                s.SendRawString(rawSpec);
        };

        _winTheme.AccentColorChanged += hex =>
        {
            BroadcastAll("windowsAccentColor", new { hex });
        };

        // Recover wallpaper surfaces cleanly whenever the user switches Virtual Desktops (Win+Ctrl+Left/Right)
        _vdWatcher.VirtualDesktopOrShellChanged += () =>
        {
            Task.Delay(180).ContinueWith(_ =>
            {
                RunOnUi(() =>
                {
                    if (_editMode) return;
                    foreach (var s in _surfaces.ToArray())
                    {
                        s.EnsureDesktopHealth(forceReattach: true);
                    }
                    _mouseHook.Enabled = _configService.Current.DesktopMode == "wallpaper";
                });
            });
        };

        _sysMon.StatsUpdated += stats =>
        {
            _lastStats = stats;
            BroadcastAll("systemStats", stats);
        };

        _sysMon.FullscreenPauseChanged += isFull =>
        {
            _fullscreenPaused = isFull;
            UpdateAudioPauseState();
            BroadcastAll("pauseState", new { paused = _manualPaused || _fullscreenPaused, manualPaused = _manualPaused, reason = isFull ? "fullscreen" : "" });
            // Suspend WebView2 renderer ONLY when fullscreen game/app is running (~0% CPU/GPU!)
            foreach (var s in _surfaces.ToArray())
                s.SetWebViewSuspended(_fullscreenPaused);
        };

        _mouseHook.MouseEvent += evt =>
        {
            if (_editMode) return;
            foreach (var s in _surfaces.ToArray())
            {
                s.ForwardDesktopMouse(evt);
            }
        };

        _hotkeys.HotkeyPressed += id =>
        {
            RunOnUi(() =>
            {
                switch (id)
                {
                    case GlobalHotkeyWindow.HOTKEY_EDIT_MODE:
                        ToggleSettingsWindow();
                        break;
                    case GlobalHotkeyWindow.HOTKEY_SPOTLIGHT:
                        OpenSpotlightFromHotkey();
                        break;
                    case GlobalHotkeyWindow.HOTKEY_NEXT_PRESET:
                        CyclePreset();
                        break;
                }
            });
        };
    }

    private async Task StartAsync()
    {
        try
        {
            _proxy.Start();

            var userDataDir = AppPaths.WebViewProfileDir;
            Directory.CreateDirectory(userDataDir);
            var envOpts = new CoreWebView2EnvironmentOptions(
                "--autoplay-policy=no-user-gesture-required " +
                "--disable-extensions --disable-component-update " +
                "--disable-features=Translate,OptimizationHints,MediaRouter " +
                "--js-flags=--max-old-space-size=96");
            _webViewEnv = await CoreWebView2Environment.CreateAsync(null, userDataDir, envOpts);

            _sysMon.SetAutoPauseEnabled(_configService.Current.AutoPauseFullscreen);
            _smtc.SetPreferredSession(_configService.Current.SelectedSessionId);

            EnsureSettingsWindow();
            _settingsWindow?.ShowAndFocus();

            SyncSurfacesToMonitors();

            _mouseHook.Start();
            _mouseHook.Enabled = _configService.Current.DesktopMode == "wallpaper" && !_editMode;
            _taskbarAutoHide.SetEnabled(_configService.Current.AutoHideTaskbar);

            _audio.Start();
            _ = _smtc.InitializeAsync();
        }
        catch (Exception ex)
        {
            Program.LogError("TrayApplicationContext.StartAsync", ex);
            RunOnUi(() =>
            {
                MessageBox.Show($"Ошибка запуска:\n{ex.Message}", "Живые обои", MessageBoxButtons.OK, MessageBoxIcon.Error);
            });
        }
    }

    private void EnsureSettingsWindow()
    {
        if (_webViewEnv is null) return;
        if (_settingsWindow is not null && !_settingsWindow.IsDisposed) return;

        _settingsWindow = new SettingsWindowForm(_webViewEnv, _uiDistPath, _devUrl);
        _settingsWindow.CommandReceived += (_, cmd) => HandleCommand(null, cmd);
        _settingsWindow.Ready += w => SendSettingsInit(w);
        _settingsWindow.MinimizedToTaskbar += () =>
        {
            // Release focus & hide taskbar immediately instead of lingering when panel is minimized
            Task.Delay(60).ContinueWith(_ => RunOnUi(() => _taskbarAutoHide.TriggerImmediateHide()));
        };
        _settingsWindow.HiddenToTray += () =>
        {
            // Dispose hidden Settings WebView2 immediately to reclaim ~120-180 MB RAM!
            var win = _settingsWindow;
            _settingsWindow = null;
            if (win is not null)
            {
                try { win.ForceClose(); win.Dispose(); } catch { }
            }

            // Never fire ShowBalloonTip (it pins Windows Taskbar open for 5-10 seconds!);
            // release taskbar focus & immediately hide taskbar when AutoHideTaskbar is active!
            Task.Delay(60).ContinueWith(_ => RunOnUi(() => _taskbarAutoHide.TriggerImmediateHide()));
        };
    }

    private void ShowSettingsWindow()
    {
        RunOnUi(() =>
        {
            EnsureSettingsWindow();
            _settingsWindow?.ShowAndFocus();
            if (_settingsWindow is not null)
                SendSettingsInit(_settingsWindow);
        });
    }

    private void ToggleSettingsWindow()
    {
        RunOnUi(() =>
        {
            if (_settingsWindow is not null && !_settingsWindow.IsDisposed && _settingsWindow.Visible && _settingsWindow.WindowState != FormWindowState.Minimized)
            {
                _settingsWindow.HideToTray();
                return;
            }
            EnsureSettingsWindow();
            _settingsWindow?.ShowAndFocus();
            if (_settingsWindow is not null)
                SendSettingsInit(_settingsWindow);
        });
    }

    private void OnDisplaySettingsChanged(object? sender, EventArgs e)
    {
        RunOnUi(() =>
        {
            SyncSurfacesToMonitors();
            RebuildTrayMenu();
            BroadcastAll("monitors", BuildMonitorList());
        });
    }

    private List<Screen> ResolveTargetScreens()
    {
        var all = Screen.AllScreens;
        if (all.Length == 0) return new List<Screen>();

        var cfg = _configService.Current;
        if (cfg.MonitorMode == "all")
            return all.ToList();

        if (cfg.MonitorMode == "single" && !string.IsNullOrWhiteSpace(cfg.SelectedMonitorId))
        {
            var found = all.FirstOrDefault(s =>
                string.Equals(GetMonitorId(s), cfg.SelectedMonitorId, StringComparison.OrdinalIgnoreCase));
            if (found is not null) return new List<Screen> { found };
        }

        var primary = Screen.PrimaryScreen ?? all[0];
        return new List<Screen> { primary };
    }

    private void SyncSurfacesToMonitors()
    {
        if (_webViewEnv is null) return;

        foreach (var existing in _surfaces)
        {
            try { existing.Close(); existing.Dispose(); } catch { }
        }
        _surfaces.Clear();

        var targets = ResolveTargetScreens();
        var all = Screen.AllScreens;
        var mode = _editMode ? "edit" : _configService.Current.DesktopMode;

        for (int i = 0; i < targets.Count; i++)
        {
            var screen = targets[i];
            int globalIndex = Array.IndexOf(all, screen);
            if (globalIndex < 0) globalIndex = i;
            var monId = GetMonitorId(screen);

            var form = new DesktopSurfaceForm(
                screen,
                globalIndex,
                monId,
                isPrimaryAudioHost: i == 0,
                _webViewEnv,
                _uiDistPath,
                _devUrl);

            form.CommandReceived += (src, cmd) => HandleCommand(src, cmd);
            form.SurfaceReady += f => SendSurfaceInit(f);
            form.Show();
            form.ApplySurfaceMode(mode);
            _surfaces.Add(form);
        }

        _mouseHook.Enabled = mode == "wallpaper";
        RebuildTrayMenu();
    }

    private object BuildInitObject(string monId, int monIdx, bool isPrimaryAudio, object? safeArea = null)
    {
        var cfg = _configService.Current;
        return new
        {
            config = cfg,
            monitors = BuildMonitorList(),
            currentMonitorId = monId,
            currentMonitorIndex = monIdx,
            isPrimaryAudioHost = isPrimaryAudio,
            safeArea = safeArea ?? new { top = 0, right = 0, bottom = 48, left = 0 },
            media = _lastBroadcastMedia,
            lyrics = _lastLyrics,
            weather = _lastWeather,
            systemStats = _lastStats,
            editMode = _editMode,
            wallpaperPaused = _manualPaused,
            hasYtDlp = _launcher.HasYtDlp,
            proxyPort = _proxy.Port,
            browserBridgeConnected = Environment.TickCount64 < _browserConnectedUntilMonoMs,
            autoStart = IsAutoStartEnabled(),
            windowsAccentColor = _winTheme.CurrentAccentHex,
            customBackgroundUrl = !string.IsNullOrWhiteSpace(cfg.CustomBackgroundPath) && File.Exists(cfg.CustomBackgroundPath)
                ? _proxy.GetLocalFileUrl(cfg.CustomBackgroundPath)
                : ""
        };
    }

    private void SendSurfaceInit(DesktopSurfaceForm surface) =>
        surface.SendEnvelope("init", BuildInitObject(surface.MonitorId, surface.MonitorIndex, surface.IsPrimaryAudioHost, surface.GetSafeAreaLogicalPixels()));

    private void SendSettingsInit(SettingsWindowForm win) =>
        win.SendEnvelope("init", BuildInitObject("", 0, false));

    private void OnSmtcMediaChanged(MediaStateDto media)
    {
        if (_builtinActive)
        {
            if (media.Status == "Playing" && media.HasMedia)
            {
                _builtinActive = false;
                BroadcastToSurfaces("stopBuiltinAudio", new { });
            }
            else
            {
                return;
            }
        }

        // While a browser-extension tab is ACTIVELY PLAYING, ignore coarser SMTC duplicates of that same track —
        // but NEVER block another player (Spotify Desktop, Telegram, VLC) or a DIFFERENT playing browser tab (VK, SoundCloud, etc.)!
        if (Environment.TickCount64 < _browserPlayingUntilMonoMs)
        {
            var sid = (media.SessionId ?? "").ToLowerInvariant();
            bool isBrowserSmtc = sid.Contains("chrome") || sid.Contains("edge") || sid.Contains("yandex")
                || sid.Contains("firefox") || sid.Contains("opera") || sid.Contains("brave") || sid.Contains("youtube");
            bool isSameBrowserTrack = isBrowserSmtc &&
                (string.IsNullOrEmpty(_browserPlayingTrackKey) || media.TrackKey == _browserPlayingTrackKey);
            if (isSameBrowserTrack || media.Status != "Playing")
                return;

            // Another player or another non-extension browser tab started playing — hand over immediately!
            _browserPlayingUntilMonoMs = 0;
            _browserPlayingTrackKey = "";
        }

        _lastBroadcastMedia = media;
        BroadcastAll("media", media);

        if (media.HasMedia && !string.IsNullOrWhiteSpace(media.TrackKey))
        {
            double durSec = media.DurationMs / 1000.0;
            bool isNewTrack = media.TrackKey != _lastLyricsTrackKey;
            bool recoveredRealDuration = !isNewTrack
                && (_lastLyrics is null || !_lastLyrics.Found || !_lastLyrics.Synced)
                && (_lastLyricsFetchedDurSec <= 10 || _lastLyricsFetchedDurSec > 1200)
                && durSec is >= 15 and <= 900;

            if (isNewTrack)
            {
                _lastLyricsTrackKey = media.TrackKey;
                _lastLyricsFetchedDurSec = durSec;
                _configService.RecordRecentTrack(
                    media.Title,
                    media.Artist,
                    "",
                    durSec,
                    media.AppName);
                BroadcastAll("config", _configService.Current);
                _ = FetchAndBroadcastLyricsAsync(media.TrackKey, media.Title, media.Artist, media.Album, durSec, bypassCache: false, originalRawTitle: media.RawTitle);
            }
            else if (recoveredRealDuration)
            {
                // Track initially fired with stale/zero duration on Next/Prev -> re-fetch now that real duration arrived!
                _lastLyricsFetchedDurSec = durSec;
                _ = FetchAndBroadcastLyricsAsync(media.TrackKey, media.Title, media.Artist, media.Album, durSec, bypassCache: false, originalRawTitle: media.RawTitle);
            }
            else if (_lastLyrics is { Found: true } && _lastLyrics.TrackKey == media.TrackKey)
            {
                // Keep UI guaranteed in sync when switching back/forth between SMTC and browser sources
                BroadcastAll("lyrics", _lastLyrics);
            }
        }
    }

    private void OnBrowserMediaUpdated(BrowserMediaUpdateDto b)
    {
        var (cleanTitle, cleanArtist) = SmtcMediaService.CleanMetadata(b.Title ?? "", b.Artist ?? "", b.Site ?? "browser");
        if (string.IsNullOrWhiteSpace(cleanTitle)) return;

        if (_builtinActive)
        {
            if (b.Status == "Playing")
            {
                _builtinActive = false;
                BroadcastToSurfaces("stopBuiltinAudio", new { });
            }
            else
            {
                return;
            }
        }

        long nowMono = Environment.TickCount64;
        long nowUnix = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        bool isPlaying = b.Status == "Playing";
        _browserConnectedUntilMonoMs = nowMono + 4000;

        // If this browser tab is PAUSED, NEVER let it hijack another actively playing app/tab —
        // EXCEPT during the brief 1.8s Next/Prev buffering grace window right after skipping a track!
        if (!isPlaying)
        {
            if (nowMono > _skipGraceUntilMonoMs)
            {
                _browserPlayingUntilMonoMs = 0;
                _browserPlayingTrackKey = "";
            }
            if (_smtc.CurrentState.HasMedia && _smtc.CurrentState.Status == "Playing" && nowMono > _skipGraceUntilMonoMs)
                return;
        }

        double rate = b.PlaybackRate is >= 0.25 and <= 3.0 ? b.PlaybackRate : 1.0;
        double posMs = Math.Max(0, b.PositionMs);
        if (isPlaying && b.SentAtUnixMs > 0)
        {
            double lag = Math.Clamp(nowUnix - b.SentAtUnixMs, 0, 300);
            posMs += lag * rate;
        }
        if (b.DurationMs > 0) posMs = Math.Min(b.DurationMs, posMs);

        var trackKey = $"{cleanArtist.ToLowerInvariant()}|{cleanTitle.ToLowerInvariant()}";
        if (!string.IsNullOrWhiteSpace(b.VideoId))
        {
            _browserVideoId = b.VideoId.Trim();
            _browserVideoTrackKey = trackKey;
        }
        else if (trackKey != _browserVideoTrackKey)
        {
            _browserVideoId = "";
            _browserVideoTrackKey = trackKey;
        }
        if (isPlaying)
        {
            _browserPlayingUntilMonoMs = nowMono + 2600;
            _browserPlayingTrackKey = trackKey;
        }
        var coverUrl = !string.IsNullOrWhiteSpace(b.ArtworkUrl)
            ? b.ArtworkUrl
            : (_smtc.CurrentState.TrackKey == trackKey ? _smtc.CurrentState.ThumbnailDataUrl : "");

        var media = new MediaStateDto
        {
            HasMedia = true,
            Source = "browser",
            SessionId = "browser-" + (b.Site ?? "web"),
            AppName = string.IsNullOrWhiteSpace(b.AppName) ? "Браузер (мост)" : $"{b.AppName} · мост",
            RawTitle = b.Title ?? cleanTitle,
            Title = cleanTitle,
            Artist = cleanArtist,
            Album = b.Album ?? "",
            TrackKey = trackKey,
            Status = b.Status == "Playing" ? "Playing" : "Paused",
            PositionMs = posMs,
            DurationMs = Math.Max(0, b.DurationMs),
            PlaybackRate = rate,
            LastUpdatedUnixMs = nowUnix,
            ThumbnailDataUrl = coverUrl,
            CanSeek = true,
            IsShuffle = false,
            RepeatMode = "None",
            Sessions = _smtc.CurrentState.Sessions
        };

        // Capture any official lyrics sent from the browser page (e.g. Spotify / Yandex / YouTube Music native sync!)
        bool gotFreshPageLyrics = false;
        if (!string.IsNullOrWhiteSpace(b.PageLyrics) || (b.SyncedLines is { Count: >= 3 }))
        {
            if (trackKey != _browserLyricsTrackKey ||
                (b.SyncedLines is { Count: >= 3 } && (_browserSyncedLines is null || _browserSyncedLines.Count < 3)) ||
                (!string.IsNullOrWhiteSpace(b.PageLyrics) && string.IsNullOrWhiteSpace(_browserPageLyrics)))
            {
                _browserLyricsTrackKey = trackKey;
                _browserPageLyrics = b.PageLyrics ?? "";
                _browserSyncedLines = b.SyncedLines;
                _browserSyncedSource = b.SyncedSource ?? "";
                gotFreshPageLyrics = true;
            }
        }
        else if (trackKey != _browserLyricsTrackKey)
        {
            _browserLyricsTrackKey = trackKey;
            _browserPageLyrics = "";
            _browserSyncedLines = null;
            _browserSyncedSource = "";
        }

        // Guard against frozen/integer-second browser counters snapping the smooth JS clock backwards!
        bool rawPosUnchanged = Math.Abs(b.PositionMs - _browserLastRawPosMs) < 1.0 && media.TrackKey == _lastLyricsTrackKey;
        _browserLastRawPosMs = b.PositionMs;

        var sig = $"{media.TrackKey}|{media.Status}|{media.PlaybackRate:0.00}|{media.ThumbnailDataUrl}";
        double estPos = _browserLastEmitPosMs;
        if (media.Status == "Playing" && _browserLastEmitMonoMs > 0)
            estPos += Math.Max(0, nowMono - _browserLastEmitMonoMs) * rate;

        double drift = posMs - estPos;
        // Tight 75ms drift lock when real <video>/timeline position updates so lyrics stay razor-synced!
        bool genuineDrift = (!rawPosUnchanged && Math.Abs(drift) > 75)
            || (Math.Abs(drift) > 190 && !(rawPosUnchanged && media.Status == "Playing" && Math.Abs(drift) < 1300));

        // Only emit on track/status/rate/cover change OR genuine drift — and never let an unchanged paused browser tab steal focus from SMTC!
        bool changedFromBrowser = sig != _browserLastSig || genuineDrift;
        bool shouldEmit = isPlaying
            ? (changedFromBrowser || _lastBroadcastMedia.Source != "browser")
            : (_lastBroadcastMedia.Source == "browser" && changedFromBrowser);

        if (!shouldEmit && !isPlaying && _lastBroadcastMedia.Source != "browser")
            return;

        bool isNewTrack = trackKey != _lastLyricsTrackKey;
        if (isNewTrack) shouldEmit = true;

        _lastBroadcastMedia = media;
        if (shouldEmit)
        {
            _browserLastSig = sig;
            _browserLastEmitPosMs = posMs;
            _browserLastEmitMonoMs = nowMono;
            BroadcastAll("media", media);
        }

        double durSec = media.DurationMs / 1000.0;
        bool recoveredRealDuration = !isNewTrack
            && (_lastLyrics is null || !_lastLyrics.Found || !_lastLyrics.Synced)
            && (_lastLyricsFetchedDurSec <= 10 || _lastLyricsFetchedDurSec > 1200)
            && durSec is >= 15 and <= 900;

        if (isNewTrack)
        {
            _lastLyricsTrackKey = trackKey;
            _lastLyricsFetchedDurSec = durSec;
            _configService.RecordRecentTrack(
                media.Title,
                media.Artist,
                "",
                durSec,
                b.AppName ?? "YouTube Music");
            BroadcastAll("config", _configService.Current);
            _ = FetchAndBroadcastLyricsAsync(media.TrackKey, media.Title, media.Artist, media.Album, durSec, bypassCache: false, originalRawTitle: media.RawTitle);
        }
        else if (recoveredRealDuration)
        {
            _lastLyricsFetchedDurSec = durSec;
            _ = FetchAndBroadcastLyricsAsync(media.TrackKey, media.Title, media.Artist, media.Album, durSec, bypassCache: false, originalRawTitle: media.RawTitle);
        }
        else if (gotFreshPageLyrics)
        {
            // Native master-locked synced lyrics from Spotify Web / Yandex Music / YouTube just arrived!
            // Upgrade missing/line-only lyrics immediately, OR lock word-level karaoke (Apple/QQ) to the native master offset (0% CPU)!
            var pageFallback = BuildBrowserLyricsFallback(trackKey, media.DurationMs);
            if (pageFallback is not null)
            {
                var reconciled = ReconcileWithNativeBrowserSync(_lastLyrics, pageFallback);
                if (reconciled is not null)
                {
                    _lastLyrics = reconciled;
                    BroadcastAll("lyrics", reconciled);
                }
            }
        }
    }

    private static string CompactNormLine(string s)
    {
        var sb = new System.Text.StringBuilder(24);
        foreach (var ch in s)
        {
            if (char.IsLetterOrDigit(ch))
            {
                sb.Append(char.ToLowerInvariant(ch));
                if (sb.Length >= 20) break;
            }
        }
        return sb.ToString();
    }

    /// <summary>
    /// Zero-CPU Master Lock:
    /// - If native player synced lyrics (Spotify/Yandex) exist and current track only has line-synced or plain text,
    ///   prefer the player's own exact master timestamps!
    /// - If current track has word-by-word karaoke (Apple/QQ/Kugou), measure the median offset vs native player lines
    ///   and auto-shift the word-by-word timestamps onto the exact playing master!
    /// </summary>
    private static LyricsPayloadDto? ReconcileWithNativeBrowserSync(LyricsPayloadDto? current, LyricsPayloadDto nativeBrowser)
    {
        if (current is null || !current.Found)
            return nativeBrowser;

        if (!nativeBrowser.Synced || nativeBrowser.Lines.Count < 3)
            return !current.Synced && !string.IsNullOrWhiteSpace(nativeBrowser.PlainLyrics) ? nativeBrowser : null;

        bool isNativeMaster = nativeBrowser.Source.Contains("родные", StringComparison.OrdinalIgnoreCase);

        if (!current.Synced)
            return nativeBrowser;

        if (!current.HasWordTiming)
            return isNativeMaster ? nativeBrowser : null;

        // Current HAS word-by-word timing (Apple/QQ/Kugou/AI) -> check if it needs a constant master intro-shift!
        if (!isNativeMaster || current.Lines.Count < 4)
            return null;

        var nativeByKey = new Dictionary<string, double>(StringComparer.Ordinal);
        foreach (var nl in nativeBrowser.Lines)
        {
            var k = CompactNormLine(nl.Text);
            if (k.Length >= 6 && !nativeByKey.ContainsKey(k))
                nativeByKey[k] = nl.TimeMs;
        }

        var deltas = new List<double>();
        foreach (var cl in current.Lines)
        {
            var k = CompactNormLine(cl.Text);
            if (k.Length >= 6 && nativeByKey.TryGetValue(k, out var nativeMs))
            {
                double d = nativeMs - cl.TimeMs;
                if (Math.Abs(d) <= 15_000)
                    deltas.Add(d);
            }
        }

        if (deltas.Count < 3)
            return null;

        deltas.Sort();
        double median = deltas[deltas.Count / 2];
        var absDev = deltas.Select(d => Math.Abs(d - median)).OrderBy(v => v).ToList();
        double mad = absDev[absDev.Count / 2];

        // Consistent constant master shift (MAD <= 450ms) and significant enough (>= 160ms) -> shift word karaoke onto master!
        if (mad <= 450.0 && Math.Abs(median) >= 160.0)
        {
            var shiftedLines = new List<LyricsLineDto>(current.Lines.Count);
            foreach (var ln in current.Lines)
            {
                var sw = ln.Words.Select(w => new LyricsWordDto
                {
                    TimeMs = Math.Max(0, w.TimeMs + median),
                    EndMs = Math.Max(0, w.EndMs + median),
                    Text = w.Text
                }).ToList();
                shiftedLines.Add(new LyricsLineDto
                {
                    TimeMs = Math.Max(0, ln.TimeMs + median),
                    EndMs = Math.Max(0, ln.EndMs + median),
                    Text = ln.Text,
                    Words = sw
                });
            }
            return new LyricsPayloadDto
            {
                TrackKey = current.TrackKey,
                Found = true,
                Synced = true,
                HasWordTiming = true,
                Source = $"{current.Source} · авто-сдвиг {(median >= 0 ? "+" : "")}{Math.Round(median / 1000.0, 1)}с",
                Lines = shiftedLines,
                PlainLyrics = current.PlainLyrics
            };
        }

        return null;
    }

    private LyricsPayloadDto? BuildBrowserLyricsFallback(string trackKey, double durationMs)
    {
        if (trackKey != _browserLyricsTrackKey) return null;

        if (_browserSyncedLines is { Count: >= 3 })
        {
            var lines = new List<LyricsLineDto>(_browserSyncedLines.Count);
            for (int i = 0; i < _browserSyncedLines.Count; i++)
            {
                var cur = _browserSyncedLines[i];
                double startMs = Math.Max(0, cur.TimeMs);
                double nextTime = i + 1 < _browserSyncedLines.Count
                    ? Math.Max(startMs + 400, _browserSyncedLines[i + 1].TimeMs)
                    : Math.Max(startMs + 4000, durationMs);
                double gap = Math.Max(450, nextTime - startMs);
                double maxCleanEnd = startMs + Math.Max(300, gap - 20.0);
                double endMs = cur.EndMs > cur.TimeMs
                    ? Math.Min(maxCleanEnd, Math.Max(startMs + 300, cur.EndMs))
                    : Math.Min(maxCleanEnd, startMs + Math.Min(gap * 0.92, 6000));
                var words = cur.Words is { Count: > 0 }
                    ? cur.Words
                    : LyricsService.InterpolateWordsForLine(cur.Text, startMs, endMs);

                lines.Add(new LyricsLineDto
                {
                    TimeMs = startMs,
                    EndMs = endMs,
                    Text = cur.Text,
                    Words = words
                });
            }
            bool hasWords = _browserSyncedLines.Count(l => l.Words is { Count: > 1 }) >= _browserSyncedLines.Count / 2;
            var payload = new LyricsPayloadDto
            {
                TrackKey = trackKey,
                Found = true,
                Synced = true,
                HasWordTiming = hasWords,
                Source = string.IsNullOrWhiteSpace(_browserSyncedSource) ? "Браузер (родные)" : _browserSyncedSource,
                Lines = lines,
                PlainLyrics = string.Join("\n", lines.Select(l => l.Text))
            };
            LyricsService.EnsureCleanTailFinish(payload.Lines);
            return payload;
        }

        if (!string.IsNullOrWhiteSpace(_browserPageLyrics) && _browserPageLyrics.Trim().Length >= 25)
        {
            return new LyricsPayloadDto
            {
                TrackKey = trackKey,
                Found = true,
                Synced = false,
                Source = "Браузер (без таймкодов)",
                PlainLyrics = _browserPageLyrics.Trim()
            };
        }

        return null;
    }

    private async Task FetchAndBroadcastLyricsAsync(string trackKey, string title, string artist, string album, double durationSec, bool bypassCache = false, string originalRawTitle = "")
    {
        // Monotonic request generation guarantees rapid Next/Prev skips NEVER let an older fetch overwrite or blank out the new track!
        long mySeq = Interlocked.Increment(ref _lyricsFetchSeq);

        // Cancel any in-flight background AI alignment for a previous track immediately!
        try { _aiAlignCts?.Cancel(); _aiAlignCts?.Dispose(); } catch { }
        _aiAlignCts = new CancellationTokenSource();
        var ct = _aiAlignCts.Token;

        // Immediately clear previous track's lyrics so old lyrics NEVER linger or play on the new song!
        _lastLyrics = null;
        BroadcastAll("lyricsLoading", new { trackKey });

        var curVideoId = trackKey == _browserVideoTrackKey ? _browserVideoId : "";
        if (bypassCache)
            _aligner.InvalidateCache(trackKey, curVideoId);

        // 0. Instant 0ms return if this exact track (+ videoId) was already AI-aligned on a previous listen!
        if (_configService.Current.AiLyricsAlign && !bypassCache)
        {
            var aiCached = _aligner.TryGetCachedAligned(trackKey, curVideoId);
            if (aiCached is not null && mySeq == Interlocked.Read(ref _lyricsFetchSeq) && trackKey == _lastLyricsTrackKey)
            {
                LyricsService.EnsureCleanTailFinish(aiCached.Lines);
                _lastLyrics = aiCached;
                BroadcastAll("lyrics", aiCached);
                return;
            }
        }

        // Guard against bogus >20-minute non-music carryover duration poisoning duration matching!
        double safeDurationSec = durationSec is >= 15 and <= 1080 ? durationSec : 0;

        var lyrics = await _lyrics.GetLyricsAsync(
            trackKey,
            title,
            artist,
            album,
            safeDurationSec,
            bypassCache,
            originalRawTitle,
            onEarlyResult: early =>
            {
                if (mySeq == Interlocked.Read(ref _lyricsFetchSeq) && trackKey == _lastLyricsTrackKey && early.Found && (_lastLyrics is null || !_lastLyrics.Found || (!_lastLyrics.HasWordTiming && early.HasWordTiming)))
                {
                    _lastLyrics = early;
                    BroadcastAll("lyrics", early);
                }
            });

        if (mySeq == Interlocked.Read(ref _lyricsFetchSeq) && trackKey == _lastLyricsTrackKey)
        {
            // Reconcile against official browser-page synced lyrics (Spotify/Yandex native master lock, 0% CPU!)
            var browserFallback = BuildBrowserLyricsFallback(trackKey, safeDurationSec * 1000.0);
            if (browserFallback is not null)
            {
                var reconciled = ReconcileWithNativeBrowserSync(lyrics, browserFallback);
                if (reconciled is not null)
                    lyrics = reconciled;
            }

            LyricsService.EnsureCleanTailFinish(lyrics.Lines);
            _lastLyrics = lyrics;
            BroadcastAll("lyrics", lyrics);

            // Upgrade line-only OR plain-only tracks to millisecond word-by-word timing via local ONNX Forced Alignment
            // ONLY when AI is enabled AND we don't already have exact native master-locked player lyrics!
            bool isNativeMaster = lyrics.Source.Contains("родные", StringComparison.OrdinalIgnoreCase);
            bool needsAiAlign = lyrics.Found && !lyrics.HasWordTiming && !isNativeMaster &&
                                (lyrics.Lines.Count >= 3 || !string.IsNullOrWhiteSpace(lyrics.PlainLyrics));
            if (needsAiAlign && !_fullscreenPaused && _configService.Current.AiLyricsAlign && _aligner.IsAvailable)
            {
                var videoId = trackKey == _browserVideoTrackKey ? _browserVideoId : "";
                _ = RunBackgroundAiAlignAsync(trackKey, title, artist, videoId, safeDurationSec, lyrics, ct);
            }
        }
    }

    private async Task RunBackgroundAiAlignAsync(
        string trackKey,
        string title,
        string artist,
        string videoId,
        double durationSec,
        LyricsPayloadDto baseLyrics,
        CancellationToken ct)
    {
        string? tempWav = null;
        try
        {
            // 1.8-second skip debounce: quickly zapping through a playlist uses ZERO AI CPU & bandwidth,
            // while real listening locks in almost 2 seconds faster!
            await Task.Delay(1800, ct);
            if (ct.IsCancellationRequested || trackKey != _lastLyricsTrackKey || _fullscreenPaused)
                return;

            // For Spotify/Yandex/SMTC (no YouTube videoId), wait briefly for a clean 4-5s WASAPI audio sample
            // so the aligner can Shazam-lock the exact ±20ms intro offset automatically!
            double clipStartPosMs = 0;
            if (string.IsNullOrWhiteSpace(videoId))
            {
                for (int i = 0; i < 6; i++)
                {
                    ct.ThrowIfCancellationRequested();
                    if (trackKey != _lastLyricsTrackKey) return;
                    if (_lastBroadcastMedia.Status == "Playing" && i >= 2) break;
                    await Task.Delay(500, ct);
                }

                if (_lastBroadcastMedia.Status == "Playing" && _lastBroadcastMedia.TrackKey == trackKey)
                {
                    var tmpDir = Path.Combine(_configService.DataDirectory, "aligner", "tmp");
                    Directory.CreateDirectory(tmpDir);
                    var candidateWav = Path.Combine(tmpDir, $"wasapi_{Guid.NewGuid():N}.wav");
                    if (_audio.TryWriteRecentWav(candidateWav, 5.0, out long clipEndUnixMs, out double actualSec))
                    {
                        tempWav = candidateWav;
                        double rate = _lastBroadcastMedia.PlaybackRate is >= 0.25 and <= 3.0 ? _lastBroadcastMedia.PlaybackRate : 1.0;
                        double posAtClipEnd = _lastBroadcastMedia.PositionMs +
                            Math.Max(0, clipEndUnixMs - _lastBroadcastMedia.LastUpdatedUnixMs) * rate;
                        clipStartPosMs = Math.Max(0, posAtClipEnd - actualSec * 1000.0 * rate);
                    }
                }
            }

            if (ct.IsCancellationRequested || trackKey != _lastLyricsTrackKey) return;

            double currentPosMs = 0;
            if (_lastBroadcastMedia.TrackKey == trackKey)
            {
                double rate = _lastBroadcastMedia.PlaybackRate is >= 0.25 and <= 3.0 ? _lastBroadcastMedia.PlaybackRate : 1.0;
                double elapsedSincePoll = _lastBroadcastMedia.Status == "Playing"
                    ? Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - _lastBroadcastMedia.LastUpdatedUnixMs) * rate
                    : 0;
                currentPosMs = Math.Max(0, _lastBroadcastMedia.PositionMs + elapsedSincePoll);
            }

            BroadcastAll("lyricsAligning", new { trackKey, aligning = true });
            var aligned = await _aligner.AlignAsync(
                trackKey,
                title,
                artist,
                videoId,
                durationSec,
                currentPosMs,
                baseLyrics,
                tempWav,
                clipStartPosMs,
                _configService.Current.AiLyricsDevice,
                onPartialResult: partial =>
                {
                    if (!ct.IsCancellationRequested && trackKey == _lastLyricsTrackKey)
                    {
                        LyricsService.EnsureCleanTailFinish(partial.Lines);
                        _lastLyrics = partial;
                        BroadcastAll("lyrics", partial);
                    }
                },
                ct);

            if (aligned is not null && !ct.IsCancellationRequested && trackKey == _lastLyricsTrackKey)
            {
                LyricsService.EnsureCleanTailFinish(aligned.Lines);
                _lastLyrics = aligned;
                BroadcastAll("lyrics", aligned);
            }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex)
        {
            Program.LogError("TrayApplicationContext.RunBackgroundAiAlignAsync", ex);
        }
        finally
        {
            if (trackKey == _lastLyricsTrackKey)
                BroadcastAll("lyricsAligning", new { trackKey, aligning = false });
            if (!string.IsNullOrEmpty(tempWav))
            {
                try { File.Delete(tempWav); } catch { }
            }
        }
    }

    private void HandleCommand(DesktopSurfaceForm? surfaceSender, ClientCommand cmd)
    {
        switch (cmd.Type)
        {
            case "ready":
                if (surfaceSender is not null) SendSurfaceInit(surfaceSender);
                else if (_settingsWindow is not null) SendSettingsInit(_settingsWindow);
                break;

            case "hideSettingsWindow":
                _settingsWindow?.HideToTray();
                break;

            case "showSettingsWindow":
                ShowSettingsWindow();
                break;

            case "refreshMedia":
                _ = _smtc.RefreshAsync();
                break;

            case "retryLyrics":
                if (_lastBroadcastMedia.HasMedia)
                {
                    var customQ = cmd.Payload.TryGetProperty("query", out var qp) ? qp.GetString() : null;
                    var t = !string.IsNullOrWhiteSpace(customQ) ? customQ : _lastBroadcastMedia.Title;
                    var a = !string.IsNullOrWhiteSpace(customQ) ? "" : _lastBroadcastMedia.Artist;
                    _ = FetchAndBroadcastLyricsAsync(
                        _lastBroadcastMedia.TrackKey,
                        t,
                        a,
                        _lastBroadcastMedia.Album,
                        _lastBroadcastMedia.DurationMs / 1000.0,
                        bypassCache: true);
                }
                break;

            case "updateConfig":
                HandleUpdateConfig(cmd.Payload);
                break;

            case "mediaControl":
                HandleMediaControl(cmd.Payload);
                break;

            case "selectSession":
                if (cmd.Payload.TryGetProperty("sessionId", out var sidProp))
                {
                    var sid = sidProp.GetString() ?? "auto";
                    _configService.Current.SelectedSessionId = sid;
                    _configService.Save();
                    _smtc.SetPreferredSession(sid);
                    BroadcastAll("config", _configService.Current);
                }
                break;

            case "searchTracks":
                _ = HandleSearchTracksAsync(surfaceSender, cmd.Payload);
                break;

            case "playTrack":
                _ = HandlePlayTrackAsync(cmd.Payload);
                break;

            case "builtinMediaUpdate":
                HandleBuiltinMediaUpdate(cmd.Payload);
                break;

            case "pinTrack":
                HandlePinTrack(cmd.Payload);
                break;

            case "unpinTrack":
                HandleUnpinTrack(cmd.Payload);
                break;

            case "setEditMode":
                if (cmd.Payload.TryGetProperty("enabled", out var enProp))
                    SetEditMode(enProp.GetBoolean());
                break;

            case "setMonitorConfig":
                HandleMonitorConfig(cmd.Payload);
                break;

            case "setDesktopMode":
                if (cmd.Payload.TryGetProperty("mode", out var dmProp))
                {
                    var dm = dmProp.GetString() ?? "wallpaper";
                    _configService.Current.DesktopMode = dm;
                    // In overlay mode auto-hide taskbar by default (hover bottom edge to reveal);
                    // restore taskbar automatically when returning to behind-icons wallpaper mode!
                    _configService.Current.AutoHideTaskbar = dm == "overlay";
                    _configService.Save();
                    RunOnUi(() =>
                    {
                        ApplyAllSurfaceModes();
                        _taskbarAutoHide.SetEnabled(_configService.Current.AutoHideTaskbar);
                        RebuildTrayMenu();
                    });
                    BroadcastAll("config", _configService.Current);
                }
                break;

            case "setAutoStart":
                if (cmd.Payload.TryGetProperty("enabled", out var asProp))
                {
                    SetAutoStartEnabled(asProp.GetBoolean());
                    RunOnUi(RebuildTrayMenu);
                    BroadcastAll("autoStart", new { enabled = IsAutoStartEnabled() });
                }
                break;

            case "pickBackgroundFile":
                RunOnUi(PickCustomBackground);
                break;

            case "pickLocalAudioFile":
                RunOnUi(PickLocalAudioTrack);
                break;

            case "openExtensionFolder":
                RunOnUi(OpenBrowserExtensionFolder);
                break;

            case "refreshWeather":
                _ = RefreshWeatherAsync();
                break;

            case "openSpotlight":
                RunOnUi(OpenSpotlightFromHotkey);
                break;

            case "setWallpaperPaused":
                if (cmd.Payload.TryGetProperty("paused", out var wpProp))
                    SetManualWallpaperPaused(wpProp.GetBoolean());
                break;

            case "exitApp":
                RunOnUi(ExitApplication);
                break;
        }
    }

    private void HandleUpdateConfig(JsonElement payload)
    {
        try
        {
            var updated = JsonSerializer.Deserialize<AppConfig>(payload.GetRawText(), JsonOpts);
            if (updated is null) return;

            bool monitorChanged = updated.MonitorMode != _configService.Current.MonitorMode ||
                                  updated.SelectedMonitorId != _configService.Current.SelectedMonitorId;
            bool desktopModeChanged = updated.DesktopMode != _configService.Current.DesktopMode;
            bool autoHideTaskbarChanged = updated.AutoHideTaskbar != _configService.Current.AutoHideTaskbar;
            bool weatherCityChanged = updated.WeatherCity != _configService.Current.WeatherCity;
            bool aiAlignTurnedOff = _configService.Current.AiLyricsAlign && !updated.AiLyricsAlign;
            bool aiDeviceChanged = !string.Equals(updated.AiLyricsDevice, _configService.Current.AiLyricsDevice, StringComparison.OrdinalIgnoreCase);

            _configService.Save(updated);
            _sysMon.SetAutoPauseEnabled(updated.AutoPauseFullscreen);

            if (aiAlignTurnedOff || aiDeviceChanged)
            {
                if (aiAlignTurnedOff)
                {
                    try { _aiAlignCts?.Cancel(); } catch { }
                }
                _ = _aligner.UnloadModelAsync();
            }

            if (monitorChanged)
                RunOnUi(SyncSurfacesToMonitors);
            else if (desktopModeChanged)
                RunOnUi(ApplyAllSurfaceModes);

            if (autoHideTaskbarChanged)
                RunOnUi(() => _taskbarAutoHide.SetEnabled(updated.AutoHideTaskbar));

            if (weatherCityChanged)
                _ = RefreshWeatherAsync();

            RunOnUi(RebuildTrayMenu);
            BroadcastAll("config", updated);
        }
        catch { }
    }

    private void HandleMediaControl(JsonElement payload)
    {
        var action = payload.TryGetProperty("action", out var a) ? a.GetString() ?? "" : "";
        double? seekMs = payload.TryGetProperty("positionMs", out var p) && p.ValueKind == JsonValueKind.Number
            ? p.GetDouble()
            : null;

        if (_builtinActive)
        {
            var host = _surfaces.FirstOrDefault(s => s.IsPrimaryAudioHost) ?? _surfaces.FirstOrDefault();
            host?.SendEnvelope("builtinControl", new { action, positionMs = seekMs });
            if (action == "stop")
            {
                _builtinActive = false;
                _ = _smtc.RefreshAsync();
            }
            return;
        }

        if (action is "next" or "prev")
        {
            // Prevent background SMTC tabs from hijacking the session during the 1.8s Next/Prev buffering pause!
            _skipGraceUntilMonoMs = Environment.TickCount64 + 1800;
            _browserSyncedLines = null;
            _browserPageLyrics = "";
            _browserSyncedSource = "";
        }

        // Route controls to whichever source is currently shown on the wallpaper (browser tab or active SMTC player)!
        if (_lastBroadcastMedia.Source == "browser" && Environment.TickCount64 < _browserConnectedUntilMonoMs)
        {
            _proxy.EnqueueBrowserCommand(action, seekMs);
            if (action is "next" or "prev")
                _ = Task.Delay(450).ContinueWith(_ => { try { _smtc.TriggerRefresh(); } catch { } });
            return;
        }

        _ = _smtc.SendControlAsync(action, seekMs);
    }

    private async Task HandleSearchTracksAsync(DesktopSurfaceForm? surfaceSender, JsonElement payload)
    {
        var query = payload.TryGetProperty("query", out var q) ? q.GetString() ?? "" : "";
        var requestId = payload.TryGetProperty("requestId", out var r) ? r.GetString() ?? "" : "";

        var items = await _launcher.SearchTracksAsync(query);
        var resPayload = new { requestId, query, items };
        if (surfaceSender is not null)
            surfaceSender.SendEnvelope("searchResults", resPayload);
        else
            _settingsWindow?.SendEnvelope("searchResults", resPayload);
    }

    private async Task HandlePlayTrackAsync(JsonElement payload)
    {
        try
        {
            var track = JsonSerializer.Deserialize<QuickTrackItem>(
                payload.GetProperty("track").GetRawText(), JsonOpts);
            if (track is null) return;

            var launchMode = payload.TryGetProperty("mode", out var m)
                ? m.GetString() ?? _configService.Current.PreferredLauncher
                : _configService.Current.PreferredLauncher;

            if (launchMode == "builtin" && (_launcher.HasYtDlp || track.Source == "local"))
            {
                BroadcastAll("trackLoading", new { trackId = track.Id, title = track.Title });
                var stream = await _launcher.ResolveBuiltinStreamAsync(track);
                if (stream is not null)
                {
                    if (_smtc.CurrentState.Status == "Playing")
                        _ = _smtc.SendControlAsync("pause");

                    _builtinActive = true;
                    var host = _surfaces.FirstOrDefault(s => s.IsPrimaryAudioHost) ?? _surfaces.FirstOrDefault();
                    host?.SendEnvelope("playBuiltinStream", stream);
                    return;
                }
            }

            _builtinActive = false;
            BroadcastToSurfaces("stopBuiltinAudio", new { });
            _launcher.OpenInExternalPlayer(track, launchMode);
        }
        catch { }
    }

    private void HandleBuiltinMediaUpdate(JsonElement payload)
    {
        try
        {
            var media = JsonSerializer.Deserialize<MediaStateDto>(payload.GetRawText(), JsonOpts);
            if (media is null) return;

            media.Source = "builtin";
            media.Sessions = _smtc.CurrentState.Sessions;
            _lastBroadcastMedia = media;

            BroadcastAll("media", media);

            if (media.HasMedia && !string.IsNullOrWhiteSpace(media.TrackKey) && media.TrackKey != _lastLyricsTrackKey)
            {
                _lastLyricsTrackKey = media.TrackKey;
                _configService.RecordRecentTrack(
                    media.Title,
                    media.Artist,
                    "",
                    media.DurationMs / 1000.0,
                    "Встроенный плеер");
                BroadcastAll("config", _configService.Current);
                _ = FetchAndBroadcastLyricsAsync(media.TrackKey, media.Title, media.Artist, media.Album, media.DurationMs / 1000.0);
            }
        }
        catch { }
    }

    private void HandlePinTrack(JsonElement payload)
    {
        try
        {
            var item = JsonSerializer.Deserialize<QuickTrackItem>(payload.GetRawText(), JsonOpts);
            if (item is null || string.IsNullOrWhiteSpace(item.Title)) return;

            if (item.ArtworkUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                item.ArtworkUrl = "";

            var list = _configService.Current.PinnedTracks;
            list.RemoveAll(t => t.Id == item.Id ||
                (t.Title.Equals(item.Title, StringComparison.OrdinalIgnoreCase) &&
                 t.Artist.Equals(item.Artist, StringComparison.OrdinalIgnoreCase)));
            list.Insert(0, item);
            if (list.Count > 24) list.RemoveRange(24, list.Count - 24);
            _configService.Save();
            BroadcastAll("config", _configService.Current);
        }
        catch { }
    }

    private void HandleUnpinTrack(JsonElement payload)
    {
        if (!payload.TryGetProperty("id", out var idP)) return;
        var id = idP.GetString() ?? "";
        _configService.Current.PinnedTracks.RemoveAll(t => t.Id == id);
        _configService.Save();
        BroadcastAll("config", _configService.Current);
    }

    private void HandleMonitorConfig(JsonElement payload)
    {
        var mode = payload.TryGetProperty("monitorMode", out var m) ? m.GetString() ?? "all" : "all";
        var monId = payload.TryGetProperty("selectedMonitorId", out var s) ? s.GetString() ?? "" : "";

        _configService.Current.MonitorMode = mode;
        _configService.Current.SelectedMonitorId = monId;
        _configService.Save();

        RunOnUi(() =>
        {
            SyncSurfacesToMonitors();
            BroadcastAll("monitors", BuildMonitorList());
            BroadcastAll("config", _configService.Current);
        });
    }

    private void PickCustomBackground()
    {
        using var dlg = new OpenFileDialog
        {
            Title = "Выберите обои (Изображение или Видео)",
            Filter = "Медиа обои|*.mp4;*.webm;*.jpg;*.jpeg;*.png;*.webp;*.gif|Все файлы|*.*"
        };

        if (dlg.ShowDialog() == DialogResult.OK && File.Exists(dlg.FileName))
        {
            _configService.Current.CustomBackgroundPath = dlg.FileName;
            _configService.Current.BackgroundStyle = "custom";
            _configService.Save();
            BroadcastAll("customBackground", new { url = _proxy.GetLocalFileUrl(dlg.FileName), path = dlg.FileName });
            BroadcastAll("config", _configService.Current);
        }
    }

    private void OpenBrowserExtensionFolder()
    {
        try
        {
            var baseDir = AppContext.BaseDirectory;
            var candidates = new[]
            {
                Path.Combine(baseDir, "browser-extension"),
                Path.Combine(Directory.GetCurrentDirectory(), "browser-extension"),
                Path.GetFullPath(Path.Combine(baseDir, "..", "browser-extension")),
            };
            var dir = candidates.FirstOrDefault(Directory.Exists);
            if (!string.IsNullOrEmpty(dir))
            {
                Process.Start(new ProcessStartInfo("explorer.exe", $"\"{dir}\"") { UseShellExecute = true });
            }
            else
            {
                Process.Start(new ProcessStartInfo("https://github.com/Phantic08/Plastinka/releases/latest") { UseShellExecute = true });
            }
        }
        catch { }
    }

    private void PickLocalAudioTrack()
    {
        using var dlg = new OpenFileDialog
        {
            Title = "Добавить локальный трек",
            Filter = "Аудиофайлы|*.mp3;*.flac;*.wav;*.m4a;*.ogg|Все файлы|*.*",
            Multiselect = true
        };

        if (dlg.ShowDialog() == DialogResult.OK)
        {
            foreach (var file in dlg.FileNames)
            {
                if (!File.Exists(file)) continue;
                var name = Path.GetFileNameWithoutExtension(file);
                var (title, artist) = SmtcMediaService.CleanMetadata(name, "", "local");
                _configService.Current.PinnedTracks.Insert(0, new QuickTrackItem
                {
                    Id = "local-" + Guid.NewGuid().ToString("N")[..8],
                    Title = string.IsNullOrWhiteSpace(title) ? name : title,
                    Artist = string.IsNullOrWhiteSpace(artist) ? "Локальный файл" : artist,
                    Url = file,
                    Query = name,
                    Source = "local"
                });
            }
            _configService.Save();
            BroadcastAll("config", _configService.Current);
        }
    }

    private async Task RefreshWeatherAsync()
    {
        var w = await _launcher.FetchWeatherAsync(_configService.Current.WeatherCity);
        if (w is not null)
        {
            _lastWeather = w;
            BroadcastAll("weather", w);
        }
    }

    private void SetEditMode(bool enabled)
    {
        RunOnUi(() =>
        {
            bool wasEditing = _editMode;
            _editMode = enabled;

            if (enabled)
            {
                // Keep Settings window warm & intact (do NOT destroy or collapse to tray!),
                // just hide it out of the way while dragging widgets and restore right after Done/Esc!
                if (_settingsWindow is not null && !_settingsWindow.IsDisposed && _settingsWindow.Visible)
                {
                    _restoreSettingsAfterEdit = true;
                    _settingsWindow.TemporaryHide();
                }
            }

            // Instant in-place surface mode switch (~15ms, ZERO WebView2 destruction or wallpaper reload!)
            ApplyAllSurfaceModes();

            BroadcastAll("editMode", new { enabled = _editMode });
            RebuildTrayMenu();

            if (wasEditing && !enabled && _restoreSettingsAfterEdit)
            {
                _restoreSettingsAfterEdit = false;
                ShowSettingsWindow();
            }
        });
    }

    private void OpenSpotlightFromHotkey()
    {
        if (!_editMode) SetEditMode(true);
        BroadcastToSurfaces("openSpotlight", new { });
    }

    private void CyclePreset()
    {
        string[] order = ["vinyl-studio", "kinetic-stage", "neon-pulse", "karaoke-deck"];
        int idx = Array.IndexOf(order, _configService.Current.ActivePresetId);
        ApplyQuickPreset(order[(idx + 1) % order.Length]);
    }

    private void ApplyQuickPreset(string presetId)
    {
        _configService.Current.ActivePresetId = presetId;
        switch (presetId)
        {
            case "kinetic-stage":
                _configService.Current.BackgroundStyle = "carbon";
                _configService.Current.LyricsStyle = "kinetic";
                _configService.Current.VisualizerStyle = "vinyl";
                _configService.Current.EdgeGlowEnabled = true;
                _configService.Current.EdgeGlowStyle = "horizon";
                _configService.Current.ShowFloatingPlayer = false;
                _configService.Current.ShowTrackDock = true;
                break;
            case "neon-pulse":
                _configService.Current.BackgroundStyle = "obsidian";
                _configService.Current.LyricsStyle = "editorial";
                _configService.Current.VisualizerStyle = "bars";
                _configService.Current.EdgeGlowEnabled = true;
                _configService.Current.EdgeGlowStyle = "corners";
                _configService.Current.ShowFloatingPlayer = true;
                _configService.Current.ShowTrackDock = false;
                break;
            case "karaoke-deck":
                _configService.Current.BackgroundStyle = "aura";
                _configService.Current.LyricsStyle = "karaoke";
                _configService.Current.VisualizerStyle = "vinyl";
                _configService.Current.EdgeGlowEnabled = true;
                _configService.Current.EdgeGlowStyle = "ambilight";
                _configService.Current.ShowFloatingPlayer = true;
                _configService.Current.ShowTrackDock = false;
                break;
            default: // "vinyl-studio"
                _configService.Current.BackgroundStyle = "carbon";
                _configService.Current.LyricsStyle = "editorial";
                _configService.Current.VisualizerStyle = "vinyl";
                _configService.Current.EdgeGlowEnabled = true;
                _configService.Current.EdgeGlowStyle = "ambilight";
                _configService.Current.ShowFloatingPlayer = true;
                _configService.Current.ShowTrackDock = true;
                break;
        }
        _configService.Save();
        BroadcastAll("applyPreset", new { presetId, config = _configService.Current });
        RunOnUi(RebuildTrayMenu);
    }

    private void ApplyAllSurfaceModes()
    {
        var mode = _editMode ? "edit" : _configService.Current.DesktopMode;
        _mouseHook.Enabled = mode == "wallpaper";
        foreach (var s in _surfaces.ToArray())
        {
            s.ApplySurfaceMode(mode);
        }
    }

    private void UpdateAudioPauseState() => _audio.SetPaused(_manualPaused || _fullscreenPaused);

    private void SetManualWallpaperPaused(bool paused)
    {
        RunOnUi(() =>
        {
            _manualPaused = paused;
            UpdateAudioPauseState();
            BroadcastAll("pauseState", new { paused = _manualPaused || _fullscreenPaused, manualPaused = _manualPaused, reason = _manualPaused ? "manual" : "" });
            RebuildTrayMenu();
        });
    }

    private List<MonitorInfoDto> BuildMonitorList()
    {
        var all = Screen.AllScreens;
        var activeIds = _surfaces.Select(s => s.MonitorId).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var list = new List<MonitorInfoDto>(all.Length);

        for (int i = 0; i < all.Length; i++)
        {
            var sc = all[i];
            var id = GetMonitorId(sc);
            list.Add(new MonitorInfoDto
            {
                Id = id,
                Index = i,
                Name = $"Монитор {i + 1}" + (sc.Primary ? " (Основной)" : ""),
                IsPrimary = sc.Primary,
                Width = sc.Bounds.Width,
                Height = sc.Bounds.Height,
                X = sc.Bounds.X,
                Y = sc.Bounds.Y,
                IsActive = activeIds.Contains(id)
            });
        }
        return list;
    }

    private static string GetMonitorId(Screen s) => s.DeviceName.TrimEnd('\0');

    private void BroadcastToSurfaces(string type, object? payload)
    {
        foreach (var s in _surfaces.ToArray())
            s.SendEnvelope(type, payload);
    }

    private void BroadcastAll(string type, object? payload)
    {
        BroadcastToSurfaces(type, payload);
        _settingsWindow?.SendEnvelope(type, payload);
    }

    private void RebuildTrayMenu()
    {
        var menu = new ContextMenuStrip();

        var settingsItem = new ToolStripMenuItem("Настройки (Ctrl+Shift+A)");
        settingsItem.Font = new Font(settingsItem.Font, FontStyle.Bold);
        settingsItem.Click += (_, _) => ShowSettingsWindow();
        menu.Items.Add(settingsItem);

        var editItem = new ToolStripMenuItem(_editMode ? "Сохранить расположение" : "Настроить расположение виджетов");
        editItem.Click += (_, _) => SetEditMode(!_editMode);
        menu.Items.Add(editItem);

        var searchItem = new ToolStripMenuItem("Поиск трека (Ctrl+Shift+Space)");
        searchItem.Click += (_, _) => OpenSpotlightFromHotkey();
        menu.Items.Add(searchItem);

        menu.Items.Add(new ToolStripSeparator());

        var presetsMenu = new ToolStripMenuItem("Оформление");
        AddPresetMenuItem(presetsMenu, "Классика", "vinyl-studio");
        AddPresetMenuItem(presetsMenu, "Крупный текст", "kinetic-stage");
        AddPresetMenuItem(presetsMenu, "Минимал", "neon-pulse");
        AddPresetMenuItem(presetsMenu, "Караоке", "karaoke-deck");
        menu.Items.Add(presetsMenu);

        var monitorsMenu = new ToolStripMenuItem("Мониторы");
        var allMonItem = new ToolStripMenuItem("На всех мониторах") { Checked = _configService.Current.MonitorMode == "all" };
        allMonItem.Click += (_, _) =>
        {
            _configService.Current.MonitorMode = "all";
            _configService.Save();
            SyncSurfacesToMonitors();
            BroadcastAll("monitors", BuildMonitorList());
            BroadcastAll("config", _configService.Current);
        };
        monitorsMenu.DropDownItems.Add(allMonItem);

        var primaryMonItem = new ToolStripMenuItem("Основной монитор") { Checked = _configService.Current.MonitorMode == "primary" };
        primaryMonItem.Click += (_, _) =>
        {
            _configService.Current.MonitorMode = "primary";
            _configService.Save();
            SyncSurfacesToMonitors();
            BroadcastAll("monitors", BuildMonitorList());
            BroadcastAll("config", _configService.Current);
        };
        monitorsMenu.DropDownItems.Add(primaryMonItem);
        monitorsMenu.DropDownItems.Add(new ToolStripSeparator());

        var screens = Screen.AllScreens;
        for (int i = 0; i < screens.Length; i++)
        {
            var sc = screens[i];
            var id = GetMonitorId(sc);
            var label = $"Монитор {i + 1}: {sc.Bounds.Width}x{sc.Bounds.Height}" + (sc.Primary ? " (Основной)" : "");
            var item = new ToolStripMenuItem(label)
            {
                Checked = _configService.Current.MonitorMode == "single" &&
                          string.Equals(_configService.Current.SelectedMonitorId, id, StringComparison.OrdinalIgnoreCase)
            };
            item.Click += (_, _) =>
            {
                _configService.Current.MonitorMode = "single";
                _configService.Current.SelectedMonitorId = id;
                _configService.Save();
                SyncSurfacesToMonitors();
                BroadcastAll("monitors", BuildMonitorList());
                BroadcastAll("config", _configService.Current);
            };
            monitorsMenu.DropDownItems.Add(item);
        }
        menu.Items.Add(monitorsMenu);

        var layerMenu = new ToolStripMenuItem("Режим отображения");
        var wallItem = new ToolStripMenuItem("Живые обои (за иконками)") { Checked = _configService.Current.DesktopMode == "wallpaper" };
        wallItem.Click += (_, _) =>
        {
            _configService.Current.DesktopMode = "wallpaper";
            _configService.Current.AutoHideTaskbar = false;
            _configService.Save();
            ApplyAllSurfaceModes();
            _taskbarAutoHide.SetEnabled(false);
            RebuildTrayMenu();
            BroadcastAll("config", _configService.Current);
        };
        var overItem = new ToolStripMenuItem("Поверх обоев (позади окон)") { Checked = _configService.Current.DesktopMode == "overlay" };
        overItem.Click += (_, _) =>
        {
            _configService.Current.DesktopMode = "overlay";
            _configService.Current.AutoHideTaskbar = true;
            _configService.Save();
            ApplyAllSurfaceModes();
            _taskbarAutoHide.SetEnabled(true);
            RebuildTrayMenu();
            BroadcastAll("config", _configService.Current);
        };
        var hideTbItem = new ToolStripMenuItem("Скрывать панель задач (по наведению вниз)") { Checked = _configService.Current.AutoHideTaskbar };
        hideTbItem.Click += (_, _) =>
        {
            _configService.Current.AutoHideTaskbar = !_configService.Current.AutoHideTaskbar;
            _configService.Save();
            _taskbarAutoHide.SetEnabled(_configService.Current.AutoHideTaskbar);
            RebuildTrayMenu();
            BroadcastAll("config", _configService.Current);
        };
        layerMenu.DropDownItems.Add(wallItem);
        layerMenu.DropDownItems.Add(overItem);
        layerMenu.DropDownItems.Add(new ToolStripSeparator());
        layerMenu.DropDownItems.Add(hideTbItem);
        menu.Items.Add(layerMenu);

        menu.Items.Add(new ToolStripSeparator());

        var pauseItem = new ToolStripMenuItem("Пауза обоев") { Checked = _manualPaused };
        pauseItem.Click += (_, _) => SetManualWallpaperPaused(!_manualPaused);
        menu.Items.Add(pauseItem);

        var autoStartItem = new ToolStripMenuItem("Автозагрузка с Windows") { Checked = IsAutoStartEnabled() };
        autoStartItem.Click += (_, _) =>
        {
            SetAutoStartEnabled(!IsAutoStartEnabled());
            RebuildTrayMenu();
        };
        menu.Items.Add(autoStartItem);

        menu.Items.Add(new ToolStripSeparator());

        var exitItem = new ToolStripMenuItem("Выход");
        exitItem.Click += (_, _) => ExitApplication();
        menu.Items.Add(exitItem);

        _trayIcon.ContextMenuStrip?.Dispose();
        _trayIcon.ContextMenuStrip = menu;
    }

    private void AddPresetMenuItem(ToolStripMenuItem parent, string title, string presetId)
    {
        var item = new ToolStripMenuItem(title)
        {
            Checked = _configService.Current.ActivePresetId == presetId
        };
        item.Click += (_, _) => ApplyQuickPreset(presetId);
        parent.DropDownItems.Add(item);
    }

    private static bool IsAutoStartEnabled()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(AutoStartRegKey, false);
            return key?.GetValue(AutoStartValueName) is string s && !string.IsNullOrEmpty(s);
        }
        catch { return false; }
    }

    private static void SetAutoStartEnabled(bool enable)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(AutoStartRegKey, true);
            if (key is null) return;
            if (enable)
            {
                var exe = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(exe))
                    key.SetValue(AutoStartValueName, $"\"{exe}\"");
            }
            else
            {
                key.DeleteValue(AutoStartValueName, false);
            }
        }
        catch { }
    }

    private void ExitApplication()
    {
        SystemEvents.DisplaySettingsChanged -= OnDisplaySettingsChanged;
        _bootTimer.Dispose();
        _healthTimer.Dispose();
        _weatherTimer.Dispose();
        _vdWatcher.Dispose();
        _winTheme.Dispose();
        _mouseHook.Dispose();
        _hotkeys.Dispose();
        _taskbarAutoHide.Dispose();
        _audio.Dispose();
        _smtc.Dispose();
        _sysMon.Dispose();
        try { _aiAlignCts?.Cancel(); _aiAlignCts?.Dispose(); } catch { }
        _aligner.Dispose();
        _proxy.Dispose();

        _settingsWindow?.ForceClose();
        _settingsWindow?.Dispose();

        foreach (var s in _surfaces.ToArray())
        {
            try { s.Close(); s.Dispose(); } catch { }
        }
        _surfaces.Clear();

        Win32Interop.SystemParametersInfo(Win32Interop.SPI_SETDESKWALLPAPER, 0, null, Win32Interop.SPIF_SENDCHANGE);

        _trayIcon.Visible = false;
        _trayIcon.Dispose();
        _uiMarshal.Dispose();
        ExitThread();
    }
}
