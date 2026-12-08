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
    public const string ShowSettingsEventName = "Plastinka_ShowSettings_Event_v1";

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
    private readonly EventWaitHandle? _showSettingsEvent;
    private readonly RegisteredWaitHandle? _showSettingsWaitHandle;
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, string> _resolvedCoverCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, byte> _coverLookupInFlight = new(StringComparer.OrdinalIgnoreCase);

    private readonly string _uiDistPath;
    private readonly string? _devUrl;
    private CoreWebView2Environment? _webViewEnv;

    private readonly List<DesktopSurfaceForm> _surfaces = new();
    private SettingsWindowForm? _settingsWindow;
    private Font? _trayBoldFont;
    private readonly object _mediaLock = new();

    private bool _editMode;
    private bool _restoreSettingsAfterEdit;
    private bool _manualPaused;
    private bool _fullscreenPaused;
    private HashSet<string> _occludedMonitors = new(StringComparer.OrdinalIgnoreCase);
    private bool _builtinActive;
    private string _lastLyricsTrackKey = "";
    private LyricsPayloadDto? _lastLyrics;
    private WeatherDto? _lastWeather;
    private SystemStatsDto? _lastStats;
    private MediaStateDto _lastBroadcastMedia = new();

    private long _browserPlayingUntilMonoMs;
    private long _browserConnectedUntilMonoMs;
    private long _lastBrowserPingMonoMs;
    private long _lastBrowserSeq;
    private string _lastBrowserSite = "";
    private int _lastBrowserTabId;
    private long _mediaControlSeq;
    private long _trackStartedMonoMs;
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
    private string _aiAlignTriggeredKey = "";
    private long _lyricsFetchSeq;
    private long _skipGraceUntilMonoMs;
    private long _browserSeekGraceUntilMonoMs;
    private long _browserSeekStartedMonoMs;
    private double _browserSeekTargetPosMs;
    private double _lastLyricsFetchedDurSec;
    private string? _pendingSpectrumPacket;
    private int _spectrumDrainScheduled;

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
            Text = Tr("Plastinka — ЛКМ: настройки, ПКМ: меню", "Plastinka — Left-click: settings, Right-click: menu"),
            Visible = true
        };
        _trayIcon.MouseClick += (_, e) =>
        {
            if (e.Button == MouseButtons.Left) ToggleSettingsWindow();
        };
        _trayIcon.DoubleClick += (_, _) => ShowSettingsWindow();
        RebuildTrayMenu();

        try
        {
            _showSettingsEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowSettingsEventName);
            _showSettingsWaitHandle = ThreadPool.RegisterWaitForSingleObject(
                _showSettingsEvent,
                (_, timedOut) => { if (!timedOut) ShowSettingsWindow(); },
                null,
                Timeout.Infinite,
                executeOnlyOnce: false);
        }
        catch { }

        WireEvents();

        _weatherTimer = new System.Threading.Timer(_ =>
        {
            if (!_configService.Current.ShowWeather) return;
            try { _ = RefreshWeatherAsync(); } catch { }
        }, null, 2500, 15 * 60 * 1000);

        SystemEvents.DisplaySettingsChanged += OnDisplaySettingsChanged;

        _bootTimer = new System.Windows.Forms.Timer { Interval = 30 };
        _bootTimer.Tick += async (_, _) =>
        {
            _bootTimer.Stop();
            await StartAsync();
        };
        _bootTimer.Start();

        // Watchdog protects surfaces from Win+D / 3-finger touchpad Show Desktop swipe minimization
        _healthTimer = new System.Windows.Forms.Timer { Interval = 1500 };
        _healthTimer.Tick += (_, _) =>
        {
            if (_editMode || _manualPaused || _fullscreenPaused) return;
            for (int i = 0; i < _surfaces.Count; i++)
            {
                if (!_surfaces[i].IsSuspended)
                    _surfaces[i].EnsureDesktopHealth(forceReattach: false);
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
        _proxy.ShowSettingsRequested += ShowSettingsWindow;

        _audio.CompactSpectrumUpdated += rawSpec =>
        {
            if (_manualPaused || _fullscreenPaused) return;
            // Coalesce latest spectrum frame into ONE UI-thread dispatch across all active surfaces (drops stale frames!)
            Interlocked.Exchange(ref _pendingSpectrumPacket, rawSpec);
            if (Interlocked.Exchange(ref _spectrumDrainScheduled, 1) == 0)
            {
                RunOnUi(DrainSpectrumOnUi);
            }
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
                    for (int i = 0; i < _surfaces.Count; i++)
                    {
                        _surfaces[i].EnsureDesktopHealth(forceReattach: true);
                    }
                    UpdateMouseHookEnabled();
                });
            });
        };

        _sysMon.StatsUpdated += stats =>
        {
            _lastStats = stats;
            // SettingsWindowApp ignores systemStats -> only send to live desktop surfaces!
            BroadcastToSurfaces("systemStats", stats, skipSuspended: true);
        };

        _sysMon.OccludedMonitorsChanged += occluded =>
        {
            RunOnUi(() =>
            {
                _occludedMonitors = new HashSet<string>(occluded, StringComparer.OrdinalIgnoreCase);
                ApplyPerMonitorPauseStatesOnUi();
            });
        };

        _mouseHook.MouseEvent += evt =>
        {
            if (_editMode || _manualPaused || _fullscreenPaused) return;
            for (int i = 0; i < _surfaces.Count; i++)
            {
                _surfaces[i].ForwardDesktopMouse(evt);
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
                "--js-flags=--max-old-space-size=192");
            _webViewEnv = await CoreWebView2Environment.CreateAsync(null, userDataDir, envOpts);

            var cfg = _configService.Current;
            _sysMon.SetAutoPauseEnabled(cfg.AutoPauseFullscreen);
            _sysMon.SetStatsEnabled(cfg.ShowSystemStats);
            _audio.SetEcoMode(cfg.EcoFpsMode);
            _audio.SetFingerprintEnabled(cfg.AiLyricsAlign && _aligner.IsAvailable);
            _smtc.SetPreferredSession(cfg.SelectedSessionId);

            EnsureSettingsWindow();
            _settingsWindow?.ShowAndFocus();

            SyncSurfacesToMonitors();

            _mouseHook.Start();
            UpdateMouseHookEnabled();
            _taskbarAutoHide.SetEnabled(cfg.AutoHideTaskbar);

            _audio.Start();
            _ = _smtc.InitializeAsync();
            // Lazy-start AI aligner only when a line-only track actually needs alignment (saves GPU VRAM/RAM at boot!)
        }
        catch (Exception ex)
        {
            Program.LogError("TrayApplicationContext.StartAsync", ex);
            RunOnUi(() =>
            {
                MessageBox.Show(
                    Tr($"Ошибка запуска:\n{ex.Message}", $"Startup error:\n{ex.Message}"),
                    "Plastinka",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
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

        var targets = ResolveTargetScreens();
        var all = Screen.AllScreens;
        var mode = _editMode ? "edit" : _configService.Current.DesktopMode;
        var targetIds = targets.Select(GetMonitorId).ToHashSet(StringComparer.OrdinalIgnoreCase);

        // Reuse existing WebView2 surfaces for monitors that remain active (zero reload flicker on display changes!)
        for (int i = _surfaces.Count - 1; i >= 0; i--)
        {
            if (!targetIds.Contains(_surfaces[i].MonitorId))
            {
                try { _surfaces[i].Close(); _surfaces[i].Dispose(); } catch { }
                _surfaces.RemoveAt(i);
            }
        }

        var existingById = _surfaces.ToDictionary(s => s.MonitorId, StringComparer.OrdinalIgnoreCase);
        var ordered = new List<DesktopSurfaceForm>(targets.Count);

        for (int i = 0; i < targets.Count; i++)
        {
            var screen = targets[i];
            int globalIndex = Array.IndexOf(all, screen);
            if (globalIndex < 0) globalIndex = i;
            var monId = GetMonitorId(screen);

            if (existingById.TryGetValue(monId, out var reuse) && !reuse.IsDisposed)
            {
                reuse.UpdateScreen(screen, globalIndex);
                ordered.Add(reuse);
                continue;
            }

            var form = new DesktopSurfaceForm(
                screen,
                globalIndex,
                monId,
                isPrimaryAudioHost: i == 0 && !ordered.Any(o => o.IsPrimaryAudioHost),
                _webViewEnv,
                _uiDistPath,
                _devUrl);

            form.CommandReceived += (src, cmd) => HandleCommand(src, cmd);
            form.SurfaceReady += f => SendSurfaceInit(f);
            form.Show();
            form.ApplySurfaceMode(mode);
            ordered.Add(form);
        }

        _surfaces.Clear();
        _surfaces.AddRange(ordered);

        ApplyPerMonitorPauseStatesOnUi();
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

    private static bool IsBrowserSessionId(string? sessionId)
    {
        var sid = (sessionId ?? "").ToLowerInvariant();
        if (sid.Contains("yandex") && sid.Contains("music")) return false; // Yandex Music Desktop is NOT a browser!
        return sid.Contains("chrome") || sid.Contains("edge") || sid.Contains("yandex")
            || sid.Contains("firefox") || sid.Contains("opera") || sid.Contains("brave")
            || sid.Contains("youtube") || sid.StartsWith("browser-");
    }

    private static bool IsDedicatedDesktopMusicSession(string? sessionId)
    {
        var sid = (sessionId ?? "").ToLowerInvariant();
        return sid.Contains("spotify")
            || sid.Contains("applemusic")
            || (sid.Contains("yandex") && sid.Contains("music"))
            || sid.Contains("foobar")
            || sid.Contains("aimp")
            || sid.Contains("musicbee")
            || sid.Contains("vlc");
    }

    private CancellationTokenSource ResetAiAlignCts()
    {
        var next = new CancellationTokenSource();
        var prev = Interlocked.Exchange(ref _aiAlignCts, next);
        if (prev is not null)
        {
            try { prev.Cancel(); } catch { }
            try { prev.Dispose(); } catch { }
        }
        return next;
    }

    private void OnSmtcMediaChanged(MediaStateDto media)
    {
        bool shouldFetch = false;
        bool isNewTrack = false;
        bool sourceSwitchedToSmtc = false;
        bool stoppedBuiltin = false;
        bool clearFp = false;
        double durSec = media.DurationMs / 1000.0;
        LyricsPayloadDto? lyricsToResend = null;

        lock (_mediaLock)
        {
            if (_builtinActive)
            {
                if (media.Status == "Playing" && media.HasMedia)
                {
                    _builtinActive = false;
                    stoppedBuiltin = true;
                }
                else
                {
                    return;
                }
            }

            if (Environment.TickCount64 < _browserPlayingUntilMonoMs)
            {
                bool isBrowserSmtc = IsBrowserSessionId(media.SessionId);
                if (isBrowserSmtc || media.Status != "Playing")
                    return;

                // Dedicated desktop player (Spotify Desktop, Yandex Music Desktop, VLC, etc.) started playing -> hand over in 0ms!
                _browserPlayingUntilMonoMs = 0;
            }

            if (media.HasMedia && !string.IsNullOrWhiteSpace(media.TrackKey))
            {
                if (!string.IsNullOrWhiteSpace(media.ThumbnailDataUrl))
                {
                    RememberResolvedCover(media.TrackKey, media.ThumbnailDataUrl);
                }
                else if (_resolvedCoverCache.TryGetValue(media.TrackKey, out var cachedCover))
                {
                    media.ThumbnailDataUrl = cachedCover;
                }
            }

            string prevSource = _lastBroadcastMedia.Source;
            string prevStatus = _lastBroadcastMedia.Status;
            sourceSwitchedToSmtc = prevSource != "smtc";
            _lastBroadcastMedia = media;

            if (media.HasMedia && !string.IsNullOrWhiteSpace(media.TrackKey))
            {
                isNewTrack = media.TrackKey != _lastLyricsTrackKey;
                bool recoveredRealDuration = !isNewTrack
                    && (_lastLyrics is null || !_lastLyrics.Found || !_lastLyrics.Synced)
                    && (_lastLyricsFetchedDurSec <= 10 || _lastLyricsFetchedDurSec > 1200)
                    && durSec is >= 15 and <= 900;

                if (isNewTrack)
                {
                    _lastLyricsTrackKey = media.TrackKey;
                    _lastLyricsFetchedDurSec = durSec;
                    _trackStartedMonoMs = Environment.TickCount64;
                    shouldFetch = true;
                    clearFp = true;
                }
                else if (recoveredRealDuration)
                {
                    _lastLyricsFetchedDurSec = durSec;
                    shouldFetch = true;
                }
                else if (sourceSwitchedToSmtc && _lastLyrics is { Found: true } && _lastLyrics.TrackKey == media.TrackKey)
                {
                    lyricsToResend = _lastLyrics;
                }

                if (prevStatus != media.Status) clearFp = true;
            }
        }

        if (clearFp) _audio.ClearFingerprintRing();
        if (stoppedBuiltin) BroadcastToSurfaces("stopBuiltinAudio", new { });
        BroadcastAll("media", media);

        if (isNewTrack)
        {
            _configService.RecordRecentTrack(media.Title, media.Artist, "", durSec, media.AppName);
            BroadcastAll("config", _configService.Current);
        }
        if (media.HasMedia && !string.IsNullOrWhiteSpace(media.TrackKey) && string.IsNullOrWhiteSpace(media.ThumbnailDataUrl))
        {
            _ = EnsureTrackCoverAsync(media.TrackKey, media.Title, media.Artist, media.Album, "", delayMs: 1650);
        }
        if (shouldFetch)
        {
            _ = FetchAndBroadcastLyricsAsync(media.TrackKey, media.Title, media.Artist, media.Album, durSec, bypassCache: false, originalRawTitle: media.RawTitle);
        }
        else if (lyricsToResend is not null)
        {
            BroadcastAll("lyrics", lyricsToResend);
        }
    }

    private void OnBrowserMediaUpdated(BrowserMediaUpdateDto b)
    {
        var (cleanTitle, cleanArtist) = SmtcMediaService.CleanMetadata(b.Title ?? "", b.Artist ?? "", b.Site ?? "browser");
        if (string.IsNullOrWhiteSpace(cleanTitle)) return;

        // Ignore generic browser tab placeholders like "(1) YouTube", "Spotify", "Advertisement"
        var normTitleLower = System.Text.RegularExpressions.Regex.Replace(cleanTitle.Trim().ToLowerInvariant(), @"^\(\d+\)\s*", "");
        if (string.IsNullOrWhiteSpace(cleanArtist) && normTitleLower is
            "youtube" or "youtube music" or "spotify" or "spotify – web player" or "yandex music" or "яндекс музыка" or "advertisement" or "реклама")
            return;

        long nowMono = Environment.TickCount64;
        long nowUnix = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        bool isPlaying = b.Status == "Playing";

        bool stoppedBuiltin = false;
        bool shouldEmit = false;
        bool isNewTrack = false;
        bool shouldFetch = false;
        bool gotFreshPageLyrics = false;
        bool clearFp = false;
        MediaStateDto? mediaToEmit = null;
        LyricsPayloadDto? lyricsSnapshot = null;
        string trackKey = "";
        double durSec = 0;

        lock (_mediaLock)
        {
            // Drop out-of-order HTTP extension updates when seq is provided
            if (b.Seq > 0 && b.TabId > 0 && b.TabId == _lastBrowserTabId && b.Seq < _lastBrowserSeq && (nowMono - _lastBrowserPingMonoMs) < 5000)
                return;
            if (b.Seq > 0) _lastBrowserSeq = b.Seq;

            _lastBrowserPingMonoMs = nowMono;
            _browserConnectedUntilMonoMs = nowMono + 8000;

            if (string.IsNullOrWhiteSpace(cleanArtist) &&
                !string.IsNullOrWhiteSpace(_lastBroadcastMedia.Artist) &&
                string.Equals(_lastBroadcastMedia.Title, cleanTitle, StringComparison.OrdinalIgnoreCase))
            {
                cleanArtist = _lastBroadcastMedia.Artist;
            }

            trackKey = $"{cleanArtist.ToLowerInvariant()}|{cleanTitle.ToLowerInvariant()}";

            // Always harvest official synced/page lyrics when matching current track (even if Spotify Desktop owns playback via Connect!)
            if (trackKey != _browserLyricsTrackKey)
            {
                if (isPlaying || trackKey == _lastLyricsTrackKey)
                {
                    _browserLyricsTrackKey = trackKey;
                    _browserPageLyrics = "";
                    _browserSyncedLines = null;
                    _browserSyncedSource = "";
                }
            }
            if (trackKey == _browserLyricsTrackKey)
            {
                bool incomingHasSynced = b.SyncedLines is { Count: >= 3 };
                bool syncedChanged = incomingHasSynced && (
                    _browserSyncedLines is null ||
                    _browserSyncedLines.Count != b.SyncedLines!.Count ||
                    !string.Equals(_browserSyncedSource, b.SyncedSource ?? "", StringComparison.Ordinal) ||
                    (_browserSyncedLines.Count > 0 && !string.Equals(_browserSyncedLines[0].Text, b.SyncedLines[0].Text, StringComparison.Ordinal)));
                var trimmedPage = (b.PageLyrics ?? "").Trim();
                bool pageLyricsChanged = trimmedPage.Length >= 25 && !string.Equals(trimmedPage, _browserPageLyrics, StringComparison.Ordinal);

                if (syncedChanged || pageLyricsChanged)
                {
                    if (syncedChanged)
                    {
                        _browserSyncedLines = b.SyncedLines;
                        _browserSyncedSource = b.SyncedSource ?? "";
                    }
                    if (pageLyricsChanged)
                    {
                        _browserPageLyrics = trimmedPage;
                    }
                    gotFreshPageLyrics = true;
                }
            }

            // 1. Honor explicit user session selection: if pinned to a non-browser app (e.g. Spotify.exe), never hijack playback!
            var selectedSid = _configService.Current.SelectedSessionId;
            bool pinnedNonBrowser = !string.IsNullOrWhiteSpace(selectedSid)
                && !string.Equals(selectedSid, "auto", StringComparison.OrdinalIgnoreCase)
                && !IsBrowserSessionId(selectedSid);
            if (pinnedNonBrowser)
            {
                // Still allow native lyrics reconciliation below if it matches the currently playing desktop track
                if (!gotFreshPageLyrics || trackKey != _lastLyricsTrackKey) return;
                lyricsSnapshot = _lastLyrics;
                durSec = _lastBroadcastMedia.DurationMs / 1000.0;
                mediaToEmit = _lastBroadcastMedia;
                goto HandleLyricsOnly;
            }

            // 2. STOP Spotify Connect / muted tab ping-pong against Spotify Desktop / Apple Music / Yandex Desktop!
            var smtcState = _smtc.CurrentState;
            bool desktopMusicPlaying = smtcState.HasMedia && smtcState.Status == "Playing" && IsDedicatedDesktopMusicSession(smtcState.SessionId);
            if (desktopMusicPlaying && (b.IsRemoteConnect || b.Audible == false))
            {
                if (!gotFreshPageLyrics || trackKey != _lastLyricsTrackKey) return;
                lyricsSnapshot = _lastLyrics;
                durSec = smtcState.DurationMs / 1000.0;
                mediaToEmit = _lastBroadcastMedia;
                goto HandleLyricsOnly;
            }

            if (_builtinActive)
            {
                if (isPlaying)
                {
                    _builtinActive = false;
                    stoppedBuiltin = true;
                }
                else
                {
                    return;
                }
            }

            if (!isPlaying)
            {
                if (nowMono > _skipGraceUntilMonoMs)
                    _browserPlayingUntilMonoMs = 0;
                if (smtcState.HasMedia && smtcState.Status == "Playing" && nowMono > _skipGraceUntilMonoMs)
                    return;
            }

            if (!string.IsNullOrWhiteSpace(b.Site)) _lastBrowserSite = b.Site.Trim();
            if (b.TabId > 0) _lastBrowserTabId = b.TabId;

            double rate = b.PlaybackRate is >= 0.25 and <= 3.0 ? b.PlaybackRate : 1.0;
            double posMs = Math.Max(0, b.PositionMs);
            if (isPlaying && b.SentAtUnixMs > 0)
            {
                double lag = Math.Clamp(nowUnix - b.SentAtUnixMs, 0, 350);
                posMs += lag * rate;
            }
            if (b.DurationMs > 0) posMs = Math.Min(b.DurationMs, posMs);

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
                _browserPlayingUntilMonoMs = nowMono + 3200;

            // Hold optimistic seek position cleanly using dedicated _browserSeekStartedMonoMs (never drifts back on intermediate emits!)
            if (nowMono < _browserSeekGraceUntilMonoMs && trackKey == _lastLyricsTrackKey)
            {
                if (Math.Abs(posMs - _browserSeekTargetPosMs) <= 3500)
                {
                    _browserSeekGraceUntilMonoMs = 0;
                }
                else
                {
                    double elapsedSinceSeek = isPlaying ? Math.Max(0, nowMono - _browserSeekStartedMonoMs) * rate : 0;
                    posMs = _browserSeekTargetPosMs + elapsedSinceSeek;
                    if (b.DurationMs > 0) posMs = Math.Min(b.DurationMs, posMs);
                }
            }

            bool isSpotifyWeb = string.Equals(b.Site, "spotify", StringComparison.OrdinalIgnoreCase)
                || (!string.IsNullOrWhiteSpace(b.ArtworkUrl) && b.ArtworkUrl.Contains("scdn.co", StringComparison.OrdinalIgnoreCase));
            string smtcCover = smtcState.TrackKey == trackKey ? (smtcState.ThumbnailDataUrl ?? "") : "";
            string coverUrl;
            if (_resolvedCoverCache.TryGetValue(trackKey, out var cachedLocalCover) &&
                cachedLocalCover.StartsWith($"http://127.0.0.1:{_proxy.Port}/", StringComparison.OrdinalIgnoreCase))
            {
                coverUrl = cachedLocalCover;
            }
            else if (isSpotifyWeb)
            {
                // On Spotify Web, prefer already-decoded local Chrome SMTC cover immediately (works even with browser-only VPN!)
                // while background-proxying i.scdn.co HD cover / iTunes 600x600 fallback into local /cover?v=...
                coverUrl = !string.IsNullOrWhiteSpace(smtcCover) ? smtcCover : (b.ArtworkUrl ?? "");
            }
            else
            {
                coverUrl = !string.IsNullOrWhiteSpace(b.ArtworkUrl) ? b.ArtworkUrl : smtcCover;
            }

            var media = new MediaStateDto
            {
                HasMedia = true,
                Source = "browser",
                SessionId = "browser-" + (b.Site ?? "web"),
                AppName = string.IsNullOrWhiteSpace(b.AppName) ? "Browser (bridge)" : $"{b.AppName} · bridge",
                RawTitle = b.Title ?? cleanTitle,
                Title = cleanTitle,
                Artist = cleanArtist,
                Album = b.Album ?? "",
                TrackKey = trackKey,
                Status = isPlaying ? "Playing" : "Paused",
                PositionMs = posMs,
                DurationMs = Math.Max(0, b.DurationMs),
                PlaybackRate = rate,
                LastUpdatedUnixMs = nowUnix,
                ThumbnailDataUrl = coverUrl,
                CanSeek = true,
                IsShuffle = false,
                RepeatMode = "None",
                Sessions = smtcState.Sessions
            };

            bool rawPosUnchanged = Math.Abs(b.PositionMs - _browserLastRawPosMs) < 1.0 && media.TrackKey == _lastLyricsTrackKey;
            _browserLastRawPosMs = b.PositionMs;

            var sig = $"{media.TrackKey}|{media.Status}|{Math.Round(media.DurationMs / 1000.0)}|{media.PlaybackRate:0.00}|{media.ThumbnailDataUrl}";
            double estPos = _browserLastEmitPosMs;
            if (media.Status == "Playing" && _browserLastEmitMonoMs > 0)
                estPos += Math.Max(0, nowMono - _browserLastEmitMonoMs) * rate;

            double drift = posMs - estPos;
            // Tight 45ms drift lock when real <video>/timeline position updates so lyrics never lag!
            bool genuineDrift = (!rawPosUnchanged && Math.Abs(drift) > 45)
                || (Math.Abs(drift) > 160 && !(rawPosUnchanged && media.Status == "Playing" && Math.Abs(drift) < 1300));

            bool changedFromBrowser = sig != _browserLastSig || genuineDrift;
            shouldEmit = isPlaying
                ? (changedFromBrowser || _lastBroadcastMedia.Source != "browser")
                : (_lastBroadcastMedia.Source == "browser" && changedFromBrowser);

            if (!shouldEmit && !isPlaying && _lastBroadcastMedia.Source != "browser")
                return;

            isNewTrack = trackKey != _lastLyricsTrackKey;
            if (isNewTrack) shouldEmit = true;

            if (_lastBroadcastMedia.Status != media.Status) clearFp = true;
            _lastBroadcastMedia = media;
            mediaToEmit = media;

            if (shouldEmit)
            {
                _browserLastSig = sig;
                _browserLastEmitPosMs = posMs;
                _browserLastEmitMonoMs = nowMono;
            }

            durSec = media.DurationMs / 1000.0;
            bool recoveredRealDuration = !isNewTrack
                && (_lastLyrics is null || !_lastLyrics.Found || !_lastLyrics.Synced)
                && (_lastLyricsFetchedDurSec <= 10 || _lastLyricsFetchedDurSec > 1200)
                && durSec is >= 15 and <= 900;

            if (isNewTrack)
            {
                _lastLyricsTrackKey = trackKey;
                _lastLyricsFetchedDurSec = durSec;
                _trackStartedMonoMs = nowMono;
                shouldFetch = true;
                clearFp = true;
            }
            else if (recoveredRealDuration)
            {
                _lastLyricsFetchedDurSec = durSec;
                shouldFetch = true;
            }
            else if (gotFreshPageLyrics)
            {
                lyricsSnapshot = _lastLyrics;
            }

        HandleLyricsOnly:;
        }

        if (clearFp) _audio.ClearFingerprintRing();
        if (stoppedBuiltin) BroadcastToSurfaces("stopBuiltinAudio", new { });
        if (shouldEmit && mediaToEmit is not null)
            BroadcastAll("media", mediaToEmit);

        if (isNewTrack && mediaToEmit is not null)
        {
            _configService.RecordRecentTrack(mediaToEmit.Title, mediaToEmit.Artist, "", durSec, b.AppName ?? "YouTube Music");
            BroadcastAll("config", _configService.Current);
        }

        if (mediaToEmit is not null && !string.IsNullOrWhiteSpace(mediaToEmit.TrackKey) &&
            (string.IsNullOrWhiteSpace(mediaToEmit.ThumbnailDataUrl) ||
             (string.Equals(b.Site, "spotify", StringComparison.OrdinalIgnoreCase) &&
              !mediaToEmit.ThumbnailDataUrl.StartsWith($"http://127.0.0.1:{_proxy.Port}/", StringComparison.OrdinalIgnoreCase)) ||
             (b.ArtworkUrl?.Contains("scdn.co", StringComparison.OrdinalIgnoreCase) == true &&
              !_resolvedCoverCache.ContainsKey(mediaToEmit.TrackKey))))
        {
            _ = EnsureTrackCoverAsync(
                mediaToEmit.TrackKey,
                mediaToEmit.Title,
                mediaToEmit.Artist,
                mediaToEmit.Album,
                b.ArtworkUrl ?? "",
                delayMs: string.IsNullOrWhiteSpace(b.ArtworkUrl) ? 1100 : 0);
        }

        if (shouldFetch && mediaToEmit is not null)
        {
            _ = FetchAndBroadcastLyricsAsync(mediaToEmit.TrackKey, mediaToEmit.Title, mediaToEmit.Artist, mediaToEmit.Album, durSec, bypassCache: false, originalRawTitle: mediaToEmit.RawTitle);
        }
        else if (gotFreshPageLyrics && mediaToEmit is not null)
        {
            bool alreadyWordAi = lyricsSnapshot is { Found: true, HasWordTiming: true } &&
                                 lyricsSnapshot.Source.StartsWith("AI", StringComparison.OrdinalIgnoreCase);
            if (!alreadyWordAi)
            {
                var pageFallback = BuildBrowserLyricsFallback(trackKey, mediaToEmit.DurationMs);
                if (pageFallback is not null)
                {
                    var reconciled = ReconcileWithNativeBrowserSync(lyricsSnapshot, pageFallback);
                    if (reconciled is not null)
                    {
                        lock (_mediaLock) { _lastLyrics = reconciled; }
                        BroadcastAll("lyrics", reconciled);

                        if (!reconciled.HasWordTiming &&
                            reconciled.Source.StartsWith("Spotify", StringComparison.OrdinalIgnoreCase) &&
                            !_fullscreenPaused &&
                            _configService.Current.AiLyricsAlign &&
                            _aligner.IsAvailable)
                        {
                            var cts = ResetAiAlignCts();
                            var videoId = trackKey == _browserVideoTrackKey ? _browserVideoId : "";
                            double safeDur = durSec is >= 15 and <= 1080 ? durSec : 0;
                            _ = RunBackgroundAiAlignAsync(trackKey, mediaToEmit.Title, mediaToEmit.Artist, videoId, safeDur, reconciled, cts.Token);
                        }
                    }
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
                var lo = char.ToLowerInvariant(ch);
                sb.Append(lo == 'ё' ? 'е' : lo);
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
        {
            // Never overwrite a full LRCLIB plain-lyrics text (e.g. 42 lines) with a truncated 5-line Spotify Free preview!
            if (!current.Synced && !string.IsNullOrWhiteSpace(nativeBrowser.PlainLyrics) &&
                nativeBrowser.PlainLyrics.Length > (current.PlainLyrics?.Length ?? 0))
            {
                return nativeBrowser;
            }
            return null;
        }

        bool isNativeMaster = nativeBrowser.Source.Contains("native", StringComparison.OrdinalIgnoreCase)
            || nativeBrowser.Source.Contains("родные", StringComparison.OrdinalIgnoreCase)
            || nativeBrowser.Source.StartsWith("Spotify", StringComparison.OrdinalIgnoreCase);

        if (!current.Synced)
            return nativeBrowser;

        // If current is ONLY line-synced (e.g. LRCLIB / Apple Line), prefer Spotify/Yandex exact native master!
        if (!current.HasWordTiming)
            return isNativeMaster ? nativeBrowser : null;

        // Current HAS word-by-word timing (Apple/QQ/Kugou/AI) -> check if it needs a constant master intro-shift!
        if (!isNativeMaster || current.Lines.Count < 4)
            return null;

        // Store ALL occurrences per normalized line so repeated choruses match their CLOSEST timestamp (never skewing negative!)
        var nativeByKey = new Dictionary<string, List<double>>(StringComparer.Ordinal);
        foreach (var nl in nativeBrowser.Lines)
        {
            var k = CompactNormLine(nl.Text);
            if (k.Length >= 6)
            {
                if (!nativeByKey.TryGetValue(k, out var list))
                {
                    list = new List<double>(2);
                    nativeByKey[k] = list;
                }
                list.Add(nl.TimeMs);
            }
        }

        var deltas = new List<double>();
        foreach (var cl in current.Lines)
        {
            var k = CompactNormLine(cl.Text);
            if (k.Length >= 6 && nativeByKey.TryGetValue(k, out var times))
            {
                double bestD = double.MaxValue;
                foreach (var nt in times)
                {
                    double d = nt - cl.TimeMs;
                    if (Math.Abs(d) < Math.Abs(bestD)) bestD = d;
                }
                if (Math.Abs(bestD) <= 15_000)
                    deltas.Add(bestD);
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
                Source = $"{current.Source} · auto-offset {(median >= 0 ? "+" : "")}{Math.Round(median / 1000.0, 1).ToString("0.0", System.Globalization.CultureInfo.InvariantCulture)}s",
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
            var meta = _browserSyncedLines.Select(l => (Math.Max(0.0, l.TimeMs), l.Text)).ToList();
            double songPace = LyricsService.ComputeSongMsPerSyllable(meta);
            var lines = new List<LyricsLineDto>(_browserSyncedLines.Count);
            for (int i = 0; i < _browserSyncedLines.Count; i++)
            {
                var cur = _browserSyncedLines[i];
                double startMs = Math.Max(0, cur.TimeMs);
                double nextTime = i + 1 < _browserSyncedLines.Count
                    ? Math.Max(startMs + 400, _browserSyncedLines[i + 1].TimeMs)
                    : Math.Max(startMs + 4000, durationMs);
                double gap = Math.Max(450, nextTime - startMs);
                double maxCleanEnd = startMs + Math.Max(300, gap - 22.0);
                double localPace = LyricsService.ComputeLocalMsPerSyllable(meta, i, songPace);
                double endMs = cur.EndMs > cur.TimeMs
                    ? Math.Min(maxCleanEnd, Math.Max(startMs + 300, cur.EndMs))
                    : startMs + LyricsService.EstimateLineVocalSpanMs(cur.Text, gap, localPace);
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
                Source = string.IsNullOrWhiteSpace(_browserSyncedSource) ? "Browser (native)" : _browserSyncedSource,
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
                Source = "Browser (unsynced)",
                PlainLyrics = _browserPageLyrics.Trim()
            };
        }

        return null;
    }

    private async Task FetchAndBroadcastLyricsAsync(string trackKey, string title, string artist, string album, double durationSec, bool bypassCache = false, string originalRawTitle = "")
    {
        // Monotonic request generation guarantees rapid Next/Prev skips NEVER let an older fetch overwrite or blank out the new track!
        long mySeq = Interlocked.Increment(ref _lyricsFetchSeq);

        // Cancel any in-flight background AI alignment safely via atomic swap (zero ObjectDisposedException!)
        var ct = ResetAiAlignCts().Token;

        // Immediately clear previous track's lyrics so old lyrics NEVER linger or play on the new song!
        _lastLyrics = null;
        BroadcastAll("lyricsLoading", new { trackKey });

        // Guard against bogus >20-minute non-music carryover duration poisoning duration matching!
        double safeDurationSec = durationSec is >= 15 and <= 1080 ? durationSec : 0;

        var curVideoId = trackKey == _browserVideoTrackKey ? _browserVideoId : "";
        if (bypassCache)
            _aligner.InvalidateCache(trackKey, curVideoId);

        // 0. Instant 0ms return if this exact track (+ videoId) was already MDX-vocal AI-aligned on a previous listen!
        if (_configService.Current.AiLyricsAlign && !bypassCache)
        {
            var aiCached = _aligner.TryGetCachedAligned(trackKey, curVideoId);
            if (aiCached is not null && mySeq == Interlocked.Read(ref _lyricsFetchSeq) && trackKey == _lastLyricsTrackKey)
            {
                LyricsService.EnsureCleanTailFinish(aiCached.Lines);
                _lastLyrics = aiCached;
                BroadcastAll("lyrics", aiCached);
                BroadcastAll("aiProgress", new { trackKey, stage = "cached", progress = 1.0, deviceLabel = "Кэш (0 мс)" });
                return;
            }
        }

        // If verified native Spotify synced lyrics are ALREADY buffered for this exact track, display them in 0ms
        // as an instant preview — then STILL race Apple Music Word (0.4s!) in parallel so studio word-by-word
        // karaoke wins immediately whenever available!
        LyricsPayloadDto? instantSpotify = null;
        if (!bypassCache)
        {
            var candidate = BuildBrowserLyricsFallback(trackKey, (safeDurationSec > 0 ? safeDurationSec : 200) * 1000.0);
            if (candidate is { Found: true, Synced: true } &&
                candidate.Source.StartsWith("Spotify", StringComparison.OrdinalIgnoreCase))
            {
                instantSpotify = candidate;
                _lastLyrics = instantSpotify;
                BroadcastAll("lyrics", instantSpotify);
            }
        }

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
                bool canReplace = _lastLyrics is null || !_lastLyrics.Found || (!_lastLyrics.HasWordTiming && early.HasWordTiming);
                if (mySeq == Interlocked.Read(ref _lyricsFetchSeq) && trackKey == _lastLyricsTrackKey && early.Found && canReplace)
                {
                    if (instantSpotify is not null && early.HasWordTiming)
                    {
                        var shifted = ReconcileWithNativeBrowserSync(early, instantSpotify);
                        if (shifted is not null) early = shifted;
                    }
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

            // Upgrade line-only (including Spotify/Yandex native LRC) OR plain-only tracks to studio word-by-word timing
            // via Center+HPSS Vocal-Isolated ONNX Forced Alignment on GPU!
            bool needsAiAlign = lyrics.Found && !lyrics.HasWordTiming &&
                                (lyrics.Lines.Count >= 3 || !string.IsNullOrWhiteSpace(lyrics.PlainLyrics));
            if (bypassCache)
                _aiAlignTriggeredKey = "";
            else if (_aiAlignTriggeredKey != trackKey)
                _aiAlignTriggeredKey = "";

            if (lyrics.Found && lyrics.HasWordTiming)
            {
                _aiAlignTriggeredKey = trackKey;
                BroadcastAll("aiProgress", new { trackKey, stage = "studio", progress = 1.0, deviceLabel = lyrics.Source });
            }
            else if (needsAiAlign && !_fullscreenPaused && _configService.Current.AiLyricsAlign && _aligner.IsAvailable)
            {
                _aiAlignTriggeredKey = trackKey;
                var videoId = trackKey == _browserVideoTrackKey ? _browserVideoId : "";
                _ = RunBackgroundAiAlignAsync(trackKey, title, artist, videoId, safeDurationSec, lyrics, ct);
            }
            else
            {
                BroadcastAll("aiProgress", new { trackKey, stage = "idle", progress = 0.0, deviceLabel = "" });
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
            // Fast 700ms skip debounce: zapping through tracks uses ZERO AI CPU, while real listening starts immediately!
            BroadcastAll("aiProgress", new { trackKey, stage = "debounce", progress = 0.02, deviceLabel = "Ожидание..." });
            await Task.Delay(700, ct);
            if (ct.IsCancellationRequested || trackKey != _lastLyricsTrackKey || _fullscreenPaused)
                return;

            // For Spotify/Yandex/SMTC (no YouTube videoId), poll until >=2.2s of live non-silent audio
            // of the NEW track is captured (retries past Spotify buffering, Paused->Playing resets & quiet intros!).
            double clipStartPosMs = 0;
            if (string.IsNullOrWhiteSpace(videoId) && _lastBroadcastMedia.TrackKey == trackKey)
            {
                var tmpDir = Path.Combine(_configService.DataDirectory, "aligner", "tmp");
                Directory.CreateDirectory(tmpDir);
                var candidateWav = Path.Combine(tmpDir, $"wasapi_{Guid.NewGuid():N}.wav");
                long waitDeadline = Environment.TickCount64 + 5200;

                while (!ct.IsCancellationRequested && trackKey == _lastLyricsTrackKey)
                {
                    var snap = _lastBroadcastMedia;
                    long sinceTrack = Environment.TickCount64 - Interlocked.Read(ref _trackStartedMonoMs);
                    long sinceClear = _audio.MsSinceFingerprintCleared;
                    if (snap.Status == "Playing" && snap.TrackKey == trackKey &&
                        sinceTrack >= 2150 && sinceClear >= 2050 &&
                        _audio.FingerprintBufferedSeconds >= 2.1)
                    {
                        if (_audio.TryWriteRecentWav(candidateWav, 4.0, out long clipEndUnixMs, out double actualSec))
                        {
                            tempWav = candidateWav;
                            double rate = snap.PlaybackRate is >= 0.25 and <= 3.0 ? snap.PlaybackRate : 1.0;
                            // Allow small negative clock deltas (don't clamp at 0, which biased AI lyrics late!)
                            double dtMs = Math.Clamp(clipEndUnixMs - snap.LastUpdatedUnixMs, -2000, 15000);
                            double posAtClipEnd = snap.PositionMs + dtMs * rate;
                            clipStartPosMs = Math.Max(0, posAtClipEnd - actualSec * 1000.0 * rate);
                            break;
                        }
                        try { File.Delete(candidateWav); } catch { }
                    }

                    long rem = waitDeadline - Environment.TickCount64;
                    if (rem <= 0) break;
                    await Task.Delay((int)Math.Min(360, rem), ct);
                }
            }

            if (ct.IsCancellationRequested || trackKey != _lastLyricsTrackKey) return;

            double currentPosMs = EstimateLivePositionMs(trackKey);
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
                        // Seamless ahead-of-playhead merge: never snap the currently singing line mid-phrase!
                        var merged = MergePartialAheadOfPlayhead(_lastLyrics, partial, EstimateLivePositionMs(trackKey));
                        LyricsService.EnsureCleanTailFinish(merged.Lines);
                        // Keep HasWordTiming = false while partial so late-arriving native Spotify sync can still reconcile
                        merged.HasWordTiming = false;
                        lock (_mediaLock) { _lastLyrics = merged; }
                        BroadcastAll("lyrics", merged);
                    }
                },
                onProgress: prog =>
                {
                    if (!ct.IsCancellationRequested && trackKey == _lastLyricsTrackKey)
                        BroadcastAll("aiProgress", prog);
                },
                ct);

            if (aligned is not null && !ct.IsCancellationRequested && trackKey == _lastLyricsTrackKey)
            {
                LyricsService.EnsureCleanTailFinish(aligned.Lines);
                lock (_mediaLock) { _lastLyrics = aligned; }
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
            if (!string.IsNullOrEmpty(tempWav))
            {
                try { File.Delete(tempWav); } catch { }
            }
        }
    }

    private double EstimateLivePositionMs(string trackKey)
    {
        var snap = _lastBroadcastMedia;
        if (snap.TrackKey != trackKey) return 0;
        double rate = snap.PlaybackRate is >= 0.25 and <= 3.0 ? snap.PlaybackRate : 1.0;
        double elapsedSincePoll = snap.Status == "Playing"
            ? Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - snap.LastUpdatedUnixMs) * rate
            : 0;
        return Math.Max(0, snap.PositionMs + elapsedSincePoll);
    }

    private static LyricsPayloadDto MergePartialAheadOfPlayhead(LyricsPayloadDto? prev, LyricsPayloadDto partial, double playheadMs)
    {
        if (prev is null || prev.Lines.Count != partial.Lines.Count || prev.TrackKey != partial.TrackKey)
            return partial;

        var mergedLines = new List<LyricsLineDto>(partial.Lines.Count);
        for (int i = 0; i < partial.Lines.Count; i++)
        {
            var oldL = prev.Lines[i];
            var newL = partial.Lines[i];
            bool currentlySinging = playheadMs >= oldL.TimeMs - 150 && playheadMs <= oldL.EndMs + 250;
            mergedLines.Add(currentlySinging ? oldL : newL);
        }
        return new LyricsPayloadDto
        {
            TrackKey = partial.TrackKey,
            Found = partial.Found,
            Synced = partial.Synced,
            HasWordTiming = partial.HasWordTiming,
            Source = partial.Source,
            Lines = mergedLines,
            PlainLyrics = partial.PlainLyrics
        };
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
                        bypassCache: true,
                        originalRawTitle: string.IsNullOrWhiteSpace(customQ) ? _lastBroadcastMedia.RawTitle : customQ);
                }
                break;

            case "updateConfig":
                HandleUpdateConfig(surfaceSender, cmd.Payload);
                break;

            case "mediaControl":
                HandleMediaControl(cmd.Payload);
                break;

            case "selectSession":
                if (cmd.Payload.TryGetProperty("sessionId", out var sidProp))
                {
                    var sid = sidProp.GetString() ?? "auto";
                    _configService.Current.SelectedSessionId = sid;
                    _configService.SaveDebounced();
                    lock (_mediaLock) { _browserPlayingUntilMonoMs = 0; }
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

            case "setWallpaperPaused":
                if (cmd.Payload.TryGetProperty("paused", out var wpProp))
                    SetManualWallpaperPaused(wpProp.GetBoolean());
                break;

            case "exitApp":
                RunOnUi(ExitApplication);
                break;
        }
    }

    private void HandleUpdateConfig(DesktopSurfaceForm? sender, JsonElement payload)
    {
        try
        {
            var updated = JsonSerializer.Deserialize<AppConfig>(payload.GetRawText(), JsonOpts);
            if (updated is null) return;

            var prev = _configService.Current;
            bool monitorChanged = updated.MonitorMode != prev.MonitorMode ||
                                  updated.SelectedMonitorId != prev.SelectedMonitorId;
            bool desktopModeChanged = updated.DesktopMode != prev.DesktopMode;
            bool autoHideTaskbarChanged = updated.AutoHideTaskbar != prev.AutoHideTaskbar;
            bool languageChanged = !string.Equals(updated.Language, prev.Language, StringComparison.OrdinalIgnoreCase);
            bool weatherCityChanged = updated.WeatherCity != prev.WeatherCity || (!prev.ShowWeather && updated.ShowWeather) || (languageChanged && updated.ShowWeather);
            bool aiAlignTurnedOff = prev.AiLyricsAlign && !updated.AiLyricsAlign;
            bool aiDeviceChanged = !string.Equals(updated.AiLyricsDevice, prev.AiLyricsDevice, StringComparison.OrdinalIgnoreCase);
            bool menuChanged = monitorChanged || desktopModeChanged || autoHideTaskbarChanged || languageChanged ||
                               updated.ActivePresetId != prev.ActivePresetId;

            // Debounced async disk save prevents 60-120 Hz sync File.WriteAllText freezes during slider/widget drags!
            _configService.SaveDebounced(updated, delayMs: 320);
            _sysMon.SetAutoPauseEnabled(updated.AutoPauseFullscreen);
            _sysMon.SetStatsEnabled(updated.ShowSystemStats);
            _audio.SetEcoMode(updated.EcoFpsMode);
            _audio.SetFingerprintEnabled(updated.AiLyricsAlign && _aligner.IsAvailable);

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

            if (weatherCityChanged && updated.ShowWeather)
                _ = RefreshWeatherAsync();

            if (menuChanged)
                RunOnUi(() =>
                {
                    _trayIcon.Text = Tr("Plastinka — ЛКМ: настройки, ПКМ: меню", "Plastinka — Left-click: settings, Right-click: menu");
                    RebuildTrayMenu();
                });

            if (languageChanged)
                BroadcastAll("monitors", BuildMonitorList());

            // Echo config to other windows/monitors (skip originating sender to avoid feedback render loops during slider drag)
            BroadcastAll("config", updated, excludeSurface: sender, excludeSettings: sender is null);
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

        long ctrlSeq = Interlocked.Increment(ref _mediaControlSeq);
        long ctrlNowMono = Environment.TickCount64;
        bool routeToBrowser;
        string beforeStatus;
        string beforeTrackKey;
        double beforePosMs;
        string targetSite;
        int targetTabId;
        long lastPingMono;
        MediaStateDto? optimisticSeekMedia = null;

        lock (_mediaLock)
        {
            beforeStatus = _lastBroadcastMedia.Status;
            beforeTrackKey = _lastBroadcastMedia.TrackKey;
            beforePosMs = _lastBroadcastMedia.PositionMs;
            targetSite = _lastBrowserSite;
            targetTabId = _lastBrowserTabId;
            lastPingMono = _lastBrowserPingMonoMs;
            routeToBrowser = _lastBroadcastMedia.Source == "browser" && ctrlNowMono < _browserConnectedUntilMonoMs;

            if (routeToBrowser && action is "next" or "prev")
            {
                // Scope skip grace strictly to browser commands so SMTC skips don't let paused tabs overwrite lyrics
                _skipGraceUntilMonoMs = ctrlNowMono + 1800;
                _browserSyncedLines = null;
                _browserPageLyrics = "";
                _browserSyncedSource = "";
            }

            if (routeToBrowser && action == "seek" && seekMs.HasValue)
            {
                long nowUnix = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                double clamped = Math.Max(0, seekMs.Value);
                if (_lastBroadcastMedia.DurationMs > 0)
                    clamped = Math.Min(_lastBroadcastMedia.DurationMs, clamped);
                _browserSeekTargetPosMs = clamped;
                _browserSeekStartedMonoMs = ctrlNowMono;
                _browserSeekGraceUntilMonoMs = ctrlNowMono + 1000;
                _browserLastEmitPosMs = clamped;
                _browserLastEmitMonoMs = ctrlNowMono;
                _lastBroadcastMedia.PositionMs = clamped;
                _lastBroadcastMedia.LastUpdatedUnixMs = nowUnix;
                optimisticSeekMedia = _lastBroadcastMedia;
            }
        }

        if (optimisticSeekMedia is not null)
            BroadcastAll("media", optimisticSeekMedia);

        if (routeToBrowser)
        {
            bool tabPollingRecently = (ctrlNowMono - lastPingMono) < 1600;
            if (tabPollingRecently || action is "shuffle" or "repeat" or "seek")
            {
                long cmdId = _proxy.EnqueueBrowserCommand(action, seekMs, targetSite, targetTabId);

                if (action is "toggle" or "play" or "pause" or "stop" or "next" or "prev")
                {
                    // Extension polls at 240ms (playing) / 550ms (paused) — wait generously AND NEVER fire SMTC
                    // if the extension ALREADY dequeued cmdId (prevents double-skip and pause->unpause loops!).
                    int waitMs = beforeStatus == "Playing" ? 720 : 1200;
                    _ = Task.Run(async () =>
                    {
                        await Task.Delay(waitMs);
                        if (Interlocked.Read(ref _mediaControlSeq) != ctrlSeq)
                            return;
                        if (_proxy.WasCommandDequeued(cmdId))
                            return;

                        // Command was never picked up (tab frozen/closed/throttled) -> cancel it and fall back to SMTC once!
                        bool stillQueued = _proxy.CancelPendingCommand(cmdId);
                        if (!stillQueued) return;

                        MediaStateDto cur;
                        lock (_mediaLock) { cur = _lastBroadcastMedia; }
                        bool alreadySatisfied = action switch
                        {
                            "play" => cur.Status == "Playing",
                            "pause" or "stop" => cur.Status != "Playing",
                            "toggle" => cur.Status != beforeStatus,
                            "next" => !string.Equals(cur.TrackKey, beforeTrackKey, StringComparison.Ordinal),
                            "prev" => !string.Equals(cur.TrackKey, beforeTrackKey, StringComparison.Ordinal) ||
                                      (beforePosMs > 3000 && cur.PositionMs < beforePosMs - 2000),
                            _ => true
                        };
                        if (!alreadySatisfied)
                        {
                            await _smtc.SendControlAsync(action, seekMs);
                        }
                    });
                }
            }
            else
            {
                _proxy.ClearPendingBrowserCommands();
                _ = _smtc.SendControlAsync(action, seekMs);
            }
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
                    "Built-in player");
                BroadcastAll("config", _configService.Current);
                _ = FetchAndBroadcastLyricsAsync(media.TrackKey, media.Title, media.Artist, media.Album, media.DurationMs / 1000.0, originalRawTitle: media.RawTitle);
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
            Title = Tr("Выбери обои (изображение или видео)", "Choose background (image or video)"),
            Filter = Tr(
                "Медиа обои|*.mp4;*.webm;*.jpg;*.jpeg;*.png;*.webp;*.gif|Все файлы|*.*",
                "Media wallpapers|*.mp4;*.webm;*.jpg;*.jpeg;*.png;*.webp;*.gif|All files|*.*")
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
            Title = Tr("Добавить локальный трек", "Add local track"),
            Filter = Tr(
                "Аудиофайлы|*.mp3;*.flac;*.wav;*.m4a;*.ogg|Все файлы|*.*",
                "Audio files|*.mp3;*.flac;*.wav;*.m4a;*.ogg|All files|*.*"),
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
                    Artist = string.IsNullOrWhiteSpace(artist) ? Tr("Локальный файл", "Local file") : artist,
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
        var w = await _launcher.FetchWeatherAsync(_configService.Current.WeatherCity, _configService.Current.Language);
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
            ApplyPerMonitorPauseStatesOnUi();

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
        string[] order =
        [
            "crimson-lycoris",
            "zen-lotus",
            "kinetic-stage",
            "vinyl-studio",
            "karaoke-deck",
            "lofi-night",
            "code-ide",
            "neon-pulse"
        ];
        int idx = Array.IndexOf(order, _configService.Current.ActivePresetId);
        ApplyQuickPreset(order[(idx + 1) % order.Length]);
    }

    private void ApplyQuickPreset(string presetId)
    {
        var cfg = _configService.Current;
        cfg.ActivePresetId = presetId;
        cfg.AccentMode = "cover";
        cfg.VinylCenterColorMode = "cover";
        cfg.VinylShowCover = true;
        cfg.EdgeGlowEnabled = true;
        cfg.ShowTrackDock = false;
        cfg.ShowClock = true;
        cfg.ShowWeather = false;
        cfg.ShowVuMeter = false;
        cfg.ShowSystemStats = false;
        cfg.LyricsFullScreen = false;
        cfg.LyricsWordMode = "smooth";
        cfg.LyricsSize = 1.0;
        cfg.WidgetPositions = new();
        cfg.WidgetSettings = new();

        switch (presetId)
        {
            case "crimson-lycoris":
                cfg.AccentColor = "#e11d48";
                cfg.BackgroundStyle = "obsidian";
                cfg.LyricsStyle = "cursor";
                cfg.LyricsFullScreen = true;
                cfg.VisualizerStyle = "lycoris";
                cfg.PlayerStyle = "compact";
                cfg.ClockStyle = "minimal";
                cfg.EdgeGlowStyle = "snake";
                cfg.EdgeGlowIntensity = 0.94;
                cfg.EdgeGlowThickness = 0.9;
                cfg.BgEffect = "dust";
                cfg.BgPattern = "vignette";
                cfg.BgDim = 0.52;
                cfg.BgBlur = 0.55;
                cfg.ShowFloatingPlayer = true;
                cfg.ShowAmbientDust = true;
                break;
            case "zen-lotus":
                cfg.AccentColor = "#7c3aed";
                cfg.BackgroundStyle = "aura";
                cfg.LyricsStyle = "poster";
                cfg.VisualizerStyle = "lily";
                cfg.PlayerStyle = "compact";
                cfg.ClockStyle = "minimal";
                cfg.EdgeGlowStyle = "aurora";
                cfg.EdgeGlowIntensity = 0.88;
                cfg.EdgeGlowThickness = 1.05;
                cfg.BgEffect = "orbs";
                cfg.BgPattern = "noise";
                cfg.BgDim = 0.56;
                cfg.BgBlur = 0.72;
                cfg.ShowFloatingPlayer = true;
                cfg.ShowAmbientDust = false;
                break;
            case "kinetic-stage":
                cfg.AccentColor = "#06b6d4";
                cfg.BackgroundStyle = "obsidian";
                cfg.LyricsStyle = "depth";
                cfg.LyricsFullScreen = true;
                cfg.LyricsWordMode = "word";
                cfg.VisualizerStyle = "radial";
                cfg.PlayerStyle = "bar";
                cfg.ClockStyle = "minimal";
                cfg.EdgeGlowStyle = "snake";
                cfg.EdgeGlowIntensity = 1.08;
                cfg.EdgeGlowThickness = 0.95;
                cfg.BgEffect = "stars";
                cfg.BgPattern = "vignette";
                cfg.BgDim = 0.54;
                cfg.BgBlur = 0.5;
                cfg.ShowFloatingPlayer = true;
                cfg.ShowAmbientDust = false;
                break;
            case "karaoke-deck":
                cfg.AccentColor = "#a855f7";
                cfg.BackgroundStyle = "aura";
                cfg.LyricsStyle = "karaoke";
                cfg.LyricsSize = 1.02;
                cfg.VisualizerStyle = "cd";
                cfg.PlayerStyle = "full";
                cfg.ClockStyle = "minimal";
                cfg.EdgeGlowStyle = "aurora";
                cfg.EdgeGlowIntensity = 0.92;
                cfg.EdgeGlowThickness = 0.95;
                cfg.BgEffect = "stars";
                cfg.BgPattern = "vignette";
                cfg.BgDim = 0.58;
                cfg.BgBlur = 0.78;
                cfg.ShowFloatingPlayer = true;
                cfg.ShowAmbientDust = false;
                break;
            case "lofi-night":
                cfg.AccentColor = "#38bdf8";
                cfg.BackgroundStyle = "carbon";
                cfg.LyricsStyle = "chat";
                cfg.LyricsSize = 0.98;
                cfg.VisualizerStyle = "cassette";
                cfg.PlayerStyle = "bar";
                cfg.ClockStyle = "minimal";
                cfg.EdgeGlowStyle = "corners";
                cfg.EdgeGlowIntensity = 0.86;
                cfg.EdgeGlowThickness = 0.95;
                cfg.BgEffect = "rain";
                cfg.BgPattern = "noise";
                cfg.BgDim = 0.52;
                cfg.BgBlur = 0.62;
                cfg.ShowFloatingPlayer = true;
                cfg.ShowAmbientDust = false;
                break;
            case "code-ide":
                cfg.AccentColor = "#22c55e";
                cfg.BackgroundStyle = "obsidian";
                cfg.LyricsStyle = "code";
                cfg.LyricsSize = 0.96;
                cfg.VisualizerStyle = "orb";
                cfg.PlayerStyle = "compact";
                cfg.ClockStyle = "minimal";
                cfg.EdgeGlowStyle = "contour";
                cfg.EdgeGlowIntensity = 0.88;
                cfg.EdgeGlowThickness = 0.88;
                cfg.BgEffect = "waves";
                cfg.BgPattern = "grid";
                cfg.BgDim = 0.5;
                cfg.BgBlur = 0.5;
                cfg.ShowFloatingPlayer = true;
                cfg.ShowAmbientDust = false;
                break;
            case "neon-pulse":
                cfg.AccentColor = "#f43f5e";
                cfg.BackgroundStyle = "obsidian";
                cfg.LyricsStyle = "kinetic";
                cfg.LyricsWordMode = "word";
                cfg.LyricsSize = 1.06;
                cfg.VisualizerStyle = "bars";
                cfg.PlayerStyle = "bar";
                cfg.ClockStyle = "large";
                cfg.EdgeGlowStyle = "ripple";
                cfg.EdgeGlowIntensity = 1.02;
                cfg.EdgeGlowThickness = 0.95;
                cfg.BgEffect = "none";
                cfg.BgPattern = "none";
                cfg.BgDim = 0.45;
                cfg.BgBlur = 0.45;
                cfg.ShowFloatingPlayer = false;
                cfg.ShowAmbientDust = false;
                break;
            default: // "vinyl-studio"
                cfg.ActivePresetId = "vinyl-studio";
                cfg.AccentColor = "#f97316";
                cfg.BackgroundStyle = "carbon";
                cfg.LyricsStyle = "editorial";
                cfg.VisualizerStyle = "vinyl";
                cfg.PlayerStyle = "compact";
                cfg.ClockStyle = "large";
                cfg.EdgeGlowStyle = "ambilight";
                cfg.EdgeGlowIntensity = 0.95;
                cfg.EdgeGlowThickness = 1.1;
                cfg.BgEffect = "dust";
                cfg.BgPattern = "dots";
                cfg.BgDim = 0.42;
                cfg.BgBlur = 0.55;
                cfg.ShowFloatingPlayer = true;
                cfg.ShowAmbientDust = true;
                break;
        }
        _configService.Save();
        BroadcastAll("applyPreset", new { presetId = cfg.ActivePresetId, config = cfg });
        RunOnUi(RebuildTrayMenu);
    }

    private void ApplyAllSurfaceModes()
    {
        var mode = _editMode ? "edit" : _configService.Current.DesktopMode;
        UpdateMouseHookEnabled();
        for (int i = 0; i < _surfaces.Count; i++)
        {
            _surfaces[i].ApplySurfaceMode(mode);
        }
    }

    private void UpdateMouseHookEnabled()
    {
        var mode = _editMode ? "edit" : _configService.Current.DesktopMode;
        _mouseHook.Enabled = mode == "wallpaper" && !_manualPaused && !_fullscreenPaused;
    }

    private void ApplyPerMonitorPauseStatesOnUi()
    {
        int occludedActiveCount = 0;
        for (int i = 0; i < _surfaces.Count; i++)
        {
            var s = _surfaces[i];
            bool monOccluded = !_editMode && _occludedMonitors.Contains(s.MonitorId);
            if (monOccluded) occludedActiveCount++;
            bool monPaused = _manualPaused || monOccluded;
            string reason = _manualPaused ? "manual" : (monOccluded ? "fullscreen" : "");

            // Send pauseState BEFORE suspending so JS rAF loops pause cleanly
            if (!monPaused)
                s.SetWebViewSuspended(false);
            s.SendEnvelope("pauseState", new { paused = monPaused, manualPaused = _manualPaused, reason });
            if (monPaused && !_editMode)
                s.SetWebViewSuspended(true);
        }

        bool wasFullscreenPaused = _fullscreenPaused;
        _fullscreenPaused = _surfaces.Count > 0 && occludedActiveCount >= _surfaces.Count;
        _audio.SetPaused(_manualPaused || _fullscreenPaused);
        UpdateMouseHookEnabled();
        _settingsWindow?.SendEnvelope("pauseState", new
        {
            paused = _manualPaused || _fullscreenPaused,
            manualPaused = _manualPaused,
            reason = _manualPaused ? "manual" : (_fullscreenPaused ? "fullscreen" : "")
        });

        // If user switched tracks inside a maximized Spotify/browser window (while occluded) and now reveals desktop,
        // automatically start deferred GPU AI alignment instead of leaving the song stuck on SYL!
        if (wasFullscreenPaused && !_fullscreenPaused && !_manualPaused &&
            _configService.Current.AiLyricsAlign && _aligner.IsAvailable)
        {
            MediaStateDto snap;
            LyricsPayloadDto? lyrSnap;
            string curKey;
            string curVid;
            lock (_mediaLock)
            {
                snap = _lastBroadcastMedia;
                lyrSnap = _lastLyrics;
                curKey = _lastLyricsTrackKey;
                curVid = curKey == _browserVideoTrackKey ? _browserVideoId : "";
            }
            if (snap.HasMedia && !string.IsNullOrWhiteSpace(curKey) && snap.TrackKey == curKey &&
                _aiAlignTriggeredKey != curKey &&
                lyrSnap is { Found: true, HasWordTiming: false } &&
                lyrSnap.TrackKey == curKey &&
                (lyrSnap.Lines.Count >= 3 || !string.IsNullOrWhiteSpace(lyrSnap.PlainLyrics)))
            {
                _aiAlignTriggeredKey = curKey;
                var cts = ResetAiAlignCts();
                double durSec = snap.DurationMs > 0 ? snap.DurationMs / 1000.0 : _lastLyricsFetchedDurSec;
                _ = RunBackgroundAiAlignAsync(curKey, snap.Title, snap.Artist, curVid, durSec, lyrSnap, cts.Token);
            }
        }
    }

    private void SetManualWallpaperPaused(bool paused)
    {
        RunOnUi(() =>
        {
            _manualPaused = paused;
            ApplyPerMonitorPauseStatesOnUi();
            RebuildTrayMenu();
        });
    }

    private void DrainSpectrumOnUi()
    {
        Interlocked.Exchange(ref _spectrumDrainScheduled, 0);
        var pkt = Interlocked.Exchange(ref _pendingSpectrumPacket, null);
        if (pkt is null || _manualPaused || _fullscreenPaused) return;
        for (int i = 0; i < _surfaces.Count; i++)
        {
            _surfaces[i].PostRawDirectOnUi(pkt);
        }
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
                Name = Tr($"Монитор {i + 1}", $"Display {i + 1}") + (sc.Primary ? Tr(" (Основной)", " (Primary)") : ""),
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

    private void BroadcastToSurfaces(string type, object? payload, bool skipSuspended = false, DesktopSurfaceForm? exclude = null)
    {
        string json;
        try { json = DesktopSurfaceForm.SerializeEnvelope(type, payload); }
        catch { return; }

        RunOnUi(() =>
        {
            for (int i = 0; i < _surfaces.Count; i++)
            {
                var s = _surfaces[i];
                if (ReferenceEquals(s, exclude)) continue;
                if (skipSuspended && s.IsSuspended) continue;
                s.PostJsonDirectOnUi(json);
            }
        });
    }

    private void BroadcastAll(string type, object? payload, DesktopSurfaceForm? excludeSurface = null, bool excludeSettings = false)
    {
        string json;
        try { json = DesktopSurfaceForm.SerializeEnvelope(type, payload); }
        catch { return; }

        RunOnUi(() =>
        {
            for (int i = 0; i < _surfaces.Count; i++)
            {
                var s = _surfaces[i];
                if (ReferenceEquals(s, excludeSurface)) continue;
                s.PostJsonDirectOnUi(json);
            }
            if (!excludeSettings)
                _settingsWindow?.PostJsonDirectOnUi(json);
        });
    }

    private bool IsEn => string.Equals(_configService.Current.Language, "en", StringComparison.OrdinalIgnoreCase);

    private string Tr(string ru, string en) => IsEn ? en : ru;

    private void RebuildTrayMenu()
    {
        var menu = new ContextMenuStrip();

        var settingsItem = new ToolStripMenuItem(Tr("Настройки (Ctrl+Shift+A)", "Settings (Ctrl+Shift+A)"));
        _trayBoldFont ??= new Font(settingsItem.Font, FontStyle.Bold);
        settingsItem.Font = _trayBoldFont;
        settingsItem.Click += (_, _) => ShowSettingsWindow();
        menu.Items.Add(settingsItem);

        var editItem = new ToolStripMenuItem(
            _editMode
                ? Tr("Сохранить расположение", "Save layout")
                : Tr("Настроить расположение виджетов", "Arrange widgets"));
        editItem.Click += (_, _) => SetEditMode(!_editMode);
        menu.Items.Add(editItem);

        var searchItem = new ToolStripMenuItem(Tr("Поиск трека (Ctrl+Shift+Space)", "Search track (Ctrl+Shift+Space)"));
        searchItem.Click += (_, _) => OpenSpotlightFromHotkey();
        menu.Items.Add(searchItem);

        menu.Items.Add(new ToolStripSeparator());

        var presetsMenu = new ToolStripMenuItem(Tr("Темы оформления", "Themes"));
        AddPresetMenuItem(presetsMenu, Tr("Ликорис 3D", "Spider Lily"), "crimson-lycoris");
        AddPresetMenuItem(presetsMenu, Tr("Лотос Дзен", "Zen Lotus"), "zen-lotus");
        AddPresetMenuItem(presetsMenu, Tr("Монтаж 360°", "Pivot 360°"), "kinetic-stage");
        AddPresetMenuItem(presetsMenu, Tr("Тёплый винил", "Warm Vinyl"), "vinyl-studio");
        AddPresetMenuItem(presetsMenu, Tr("Голограмма", "Holo Deck"), "karaoke-deck");
        AddPresetMenuItem(presetsMenu, Tr("Ночной дождь", "Rainy Tape"), "lofi-night");
        AddPresetMenuItem(presetsMenu, Tr("Ночной код", "Midnight IDE"), "code-ide");
        AddPresetMenuItem(presetsMenu, Tr("Чистый бит", "Pure Pulse"), "neon-pulse");
        menu.Items.Add(presetsMenu);

        var monitorsMenu = new ToolStripMenuItem(Tr("Мониторы", "Displays"));
        var allMonItem = new ToolStripMenuItem(Tr("На всех мониторах", "All monitors")) { Checked = _configService.Current.MonitorMode == "all" };
        allMonItem.Click += (_, _) =>
        {
            _configService.Current.MonitorMode = "all";
            _configService.Save();
            SyncSurfacesToMonitors();
            BroadcastAll("monitors", BuildMonitorList());
            BroadcastAll("config", _configService.Current);
        };
        monitorsMenu.DropDownItems.Add(allMonItem);

        var primaryMonItem = new ToolStripMenuItem(Tr("Основной монитор", "Primary monitor only")) { Checked = _configService.Current.MonitorMode == "primary" };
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
            var label = Tr($"Монитор {i + 1}: {sc.Bounds.Width}x{sc.Bounds.Height}", $"Display {i + 1}: {sc.Bounds.Width}x{sc.Bounds.Height}") +
                        (sc.Primary ? Tr(" (Основной)", " (Primary)") : "");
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

        var layerMenu = new ToolStripMenuItem(Tr("Режим отображения", "Desktop layer mode"));
        var wallItem = new ToolStripMenuItem(Tr("Живые обои (за иконками)", "Live wallpaper (behind icons)")) { Checked = _configService.Current.DesktopMode == "wallpaper" };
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
        var overItem = new ToolStripMenuItem(Tr("Поверх обоев (позади окон)", "Overlay (above wallpaper, behind windows)")) { Checked = _configService.Current.DesktopMode == "overlay" };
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
        var hideTbItem = new ToolStripMenuItem(Tr("Скрывать панель задач (по наведению вниз)", "Auto-hide taskbar (hover bottom edge)")) { Checked = _configService.Current.AutoHideTaskbar };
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

        var pauseItem = new ToolStripMenuItem(Tr("Пауза обоев", "Pause live wallpaper")) { Checked = _manualPaused };
        pauseItem.Click += (_, _) => SetManualWallpaperPaused(!_manualPaused);
        menu.Items.Add(pauseItem);

        var autoStartItem = new ToolStripMenuItem(Tr("Автозагрузка с Windows", "Start with Windows")) { Checked = IsAutoStartEnabled() };
        autoStartItem.Click += (_, _) =>
        {
            SetAutoStartEnabled(!IsAutoStartEnabled());
            RebuildTrayMenu();
        };
        menu.Items.Add(autoStartItem);

        menu.Items.Add(new ToolStripSeparator());

        var exitItem = new ToolStripMenuItem(Tr("Выход", "Quit"));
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
        _trayIcon.ContextMenuStrip?.Dispose();
        _trayIcon.Dispose();
        try { _showSettingsWaitHandle?.Unregister(null); } catch { }
        try { _showSettingsEvent?.Dispose(); } catch { }
        try { _trayBoldFont?.Dispose(); } catch { }
        _configService.Dispose();
        _uiMarshal.Dispose();
        ExitThread();
    }

    private void RememberResolvedCover(string trackKey, string url)
    {
        if (string.IsNullOrWhiteSpace(trackKey) || string.IsNullOrWhiteSpace(url)) return;
        if (_resolvedCoverCache.Count > 48) _resolvedCoverCache.Clear();
        _resolvedCoverCache[trackKey] = url;
    }

    private async Task EnsureTrackCoverAsync(
        string trackKey,
        string title,
        string artist,
        string album,
        string remoteArtworkUrl,
        int delayMs)
    {
        if (string.IsNullOrWhiteSpace(trackKey) || string.IsNullOrWhiteSpace(title)) return;
        if (!_coverLookupInFlight.TryAdd(trackKey, 1)) return;
        try
        {
            if (delayMs > 0)
                await Task.Delay(delayMs).ConfigureAwait(false);

            MediaStateDto curSnap;
            lock (_mediaLock) { curSnap = _lastBroadcastMedia; }
            if (!curSnap.HasMedia || curSnap.TrackKey != trackKey) return;

            bool hasLocalAlready = !string.IsNullOrWhiteSpace(curSnap.ThumbnailDataUrl) &&
                curSnap.ThumbnailDataUrl.StartsWith($"http://127.0.0.1:{_proxy.Port}/", StringComparison.OrdinalIgnoreCase);
            if (hasLocalAlready && string.IsNullOrWhiteSpace(remoteArtworkUrl))
                return;

            string? resolved = null;
            if (!string.IsNullOrWhiteSpace(remoteArtworkUrl) &&
                remoteArtworkUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase))
            {
                resolved = await _proxy.FetchAndCacheRemoteCoverAsync(remoteArtworkUrl).ConfigureAwait(false);
            }

            if (string.IsNullOrEmpty(resolved))
            {
                var smtcCur = _smtc.CurrentState;
                if (smtcCur.TrackKey == trackKey && !string.IsNullOrWhiteSpace(smtcCur.ThumbnailDataUrl))
                    resolved = smtcCur.ThumbnailDataUrl;
            }

            if (string.IsNullOrEmpty(resolved) && !hasLocalAlready)
            {
                resolved = await _proxy.LookupItunesCoverAsync(title, artist, album).ConfigureAwait(false);
            }

            if (string.IsNullOrEmpty(resolved)) return;
            RememberResolvedCover(trackKey, resolved);

            MediaStateDto? toBroadcast = null;
            lock (_mediaLock)
            {
                if (_lastBroadcastMedia.HasMedia &&
                    _lastBroadcastMedia.TrackKey == trackKey &&
                    !string.Equals(_lastBroadcastMedia.ThumbnailDataUrl, resolved, StringComparison.Ordinal))
                {
                    var m = _lastBroadcastMedia;
                    long nowUnix = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    double rate = m.PlaybackRate is >= 0.25 and <= 4.0 ? m.PlaybackRate : 1.0;
                    double livePos = m.Status == "Playing" && m.LastUpdatedUnixMs > 0
                        ? m.PositionMs + Math.Max(0, nowUnix - m.LastUpdatedUnixMs) * rate
                        : m.PositionMs;
                    if (m.DurationMs > 0) livePos = Math.Min(m.DurationMs, livePos);
                    toBroadcast = new MediaStateDto
                    {
                        HasMedia = m.HasMedia,
                        Source = m.Source,
                        SessionId = m.SessionId,
                        AppName = m.AppName,
                        RawTitle = m.RawTitle,
                        Title = m.Title,
                        Artist = m.Artist,
                        Album = m.Album,
                        TrackKey = m.TrackKey,
                        Status = m.Status,
                        PositionMs = livePos,
                        DurationMs = m.DurationMs,
                        PlaybackRate = rate,
                        LastUpdatedUnixMs = nowUnix,
                        ThumbnailDataUrl = resolved,
                        CanSeek = m.CanSeek,
                        IsShuffle = m.IsShuffle,
                        RepeatMode = m.RepeatMode,
                        Sessions = m.Sessions
                    };
                    _lastBroadcastMedia = toBroadcast;
                }
            }

            if (toBroadcast is not null)
                BroadcastAll("media", toBroadcast);
        }
        catch { }
        finally
        {
            _coverLookupInFlight.TryRemove(trackKey, out _);
        }
    }
}
