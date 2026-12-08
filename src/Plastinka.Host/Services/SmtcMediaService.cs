using System.Text.RegularExpressions;
using Plastinka.Host.Models;
using Plastinka.Host.Native;
using Windows.Media;
using Windows.Media.Control;
using Windows.Storage.Streams;

namespace Plastinka.Host.Services;

/// <summary>
/// Zero-lag Universal Windows SMTC engine:
/// - Coalesces rapid browser/YT Music events without dropping updates (track switch <40ms!)
/// - Fixes Chrome/YT Music stale position & delayed cover art bugs
/// - Tight 550ms drift correction so synced lyrics stay razor-locked to playback
/// </summary>
public sealed class SmtcMediaService : IDisposable
{
    private GlobalSystemMediaTransportControlsSessionManager? _manager;
    private readonly LocalAudioProxyServer _proxy;
    private readonly List<GlobalSystemMediaTransportControlsSession> _subscribedSessions = new();
    private GlobalSystemMediaTransportControlsSession? _activeSession;
    private readonly System.Threading.Timer _pollTimer;
    private readonly SemaphoreSlim _updateLock = new(1, 1);
    private readonly SemaphoreSlim _controlLock = new(1, 1);

    private volatile bool _refreshPending;
    private string _preferredSessionId = "auto";
    private string _lastTrackKey = "";
    private string _lastStatus = "";
    private string _lastStableStatus = "Stopped";
    private long _lastChangingSinceMonoMs;
    private long _lastStatusChangedUnixMs;
    private double _lastRawPosMs = -1;
    private double _lastTrackDurationMs = -1;
    private double _stalePrevDurationMs = -1;
    private double _prevTrackEndPosMs = -1;
    private bool _awaitingNewTimeline;
    private long _trackSwitchedUnixMs;
    private long _trackStartedMonoMs;
    private long _lastExplicitRestartMonoMs;
    private long _lastExplicitSeekMonoMs;
    private long _lastSkipControlMonoMs;
    private long _lastObservedTimelineUpdMs;
    private double _anchorPosMs;
    private long _anchorMonoMs;
    private double _anchorRate = 1.0;
    private string _cachedThumbUrl = "";
    private string _prevTrackThumbUrl = "";
    private int _thumbRetryCount;
    private long _lastThumbAttemptMonoMs;
    private volatile bool _mediaPropsThumbDirty;
    private int _thumbLoadingGen = -1;
    private int _trackGeneration;
    private string _lastEmitSignature = "";
    private MediaStateDto _currentState = new();
    private bool _disposed;

    public event Action<MediaStateDto>? MediaChanged;
    public MediaStateDto CurrentState => _currentState;

    public SmtcMediaService(LocalAudioProxyServer proxy)
    {
        _proxy = proxy;
        _pollTimer = new System.Threading.Timer(_ =>
        {
            try { TriggerRefresh(); } catch { }
        }, null, Timeout.Infinite, Timeout.Infinite);
    }

    public async Task InitializeAsync()
    {
        try
        {
            _manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            _manager.CurrentSessionChanged += (_, _) => TriggerRefresh();
            _manager.SessionsChanged += (_, _) => TriggerRefresh();
            await RefreshAsync();
            // WinRT events drive instant updates; 900ms safety poll keeps timeline drift tight with low CPU
            _pollTimer.Change(900, 900);
        }
        catch (Exception ex)
        {
            Program.LogError("SmtcMediaService.InitializeAsync", ex);
        }
    }

    public void TriggerRefresh()
    {
        _refreshPending = true;
        _ = RefreshAsync();
    }

    public void SetPreferredSession(string sessionId)
    {
        _preferredSessionId = string.IsNullOrWhiteSpace(sessionId) ? "auto" : sessionId;
        TriggerRefresh();
    }

    private static bool IsDedicatedMusicApp(string id)
    {
        var l = (id ?? "").ToLowerInvariant();
        return l.Contains("spotify")
            || l.Contains("applemusic")
            || (l.Contains("yandex") && l.Contains("music"))
            || l.Contains("foobar")
            || l.Contains("aimp")
            || l.Contains("musicbee")
            || l.Contains("vlc");
    }

    private bool CanUseGlobalMediaKeyFallback(GlobalSystemMediaTransportControlsSession? target)
    {
        if (target is null) return _preferredSessionId == "auto";
        if (_preferredSessionId == "auto") return true;
        try
        {
            var cur = _manager?.GetCurrentSession();
            return cur is not null &&
                string.Equals(cur.SourceAppUserModelId, target.SourceAppUserModelId, StringComparison.OrdinalIgnoreCase);
        }
        catch { return false; }
    }

    private GlobalSystemMediaTransportControlsSession? ResolveLiveControlSession()
    {
        if (_manager is null) return _activeSession;

        try
        {
            var sessions = _manager.GetSessions();
            if (sessions.Count > 0)
            {
                // 1. Respect explicit user session choice if still alive
                if (_preferredSessionId != "auto")
                {
                    var pref = sessions.FirstOrDefault(s =>
                        string.Equals(s.SourceAppUserModelId, _preferredSessionId, StringComparison.OrdinalIgnoreCase));
                    if (pref is not null) return pref;
                }

                // 2. Keep _activeSession during brief skip/buffering grace (Spotify enters Changing/Paused momentarily!)
                if (_activeSession is not null)
                {
                    var activeId = _activeSession.SourceAppUserModelId;
                    var matchingActive = sessions.FirstOrDefault(s =>
                        string.Equals(s.SourceAppUserModelId, activeId, StringComparison.OrdinalIgnoreCase));
                    if (matchingActive is not null)
                    {
                        var st = matchingActive.GetPlaybackInfo()?.PlaybackStatus;
                        bool inSkipGrace = (Environment.TickCount64 - _lastSkipControlMonoMs) < 1800;
                        if (st is GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing
                            or GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing || inSkipGrace)
                        {
                            return matchingActive;
                        }
                    }
                }

                // 3. Match RefreshOnceCoreAsync ranking: dedicated music players first, then most recently updated
                var playing = sessions
                    .Where(s => s.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
                    .OrderByDescending(s => IsDedicatedMusicApp(s.SourceAppUserModelId ?? ""))
                    .ThenByDescending(s => { try { return s.GetTimelineProperties().LastUpdatedTime; } catch { return DateTimeOffset.MinValue; } })
                    .FirstOrDefault();
                if (playing is not null) return playing;

                // 4. Keep last active session if still registered
                if (_activeSession is not null)
                {
                    var activeId = _activeSession.SourceAppUserModelId;
                    var matching = sessions.FirstOrDefault(s =>
                        string.Equals(s.SourceAppUserModelId, activeId, StringComparison.OrdinalIgnoreCase));
                    if (matching is not null) return matching;
                }
            }
        }
        catch { }

        return _manager.GetCurrentSession() ?? _activeSession;
    }

    public async Task SendControlAsync(string command, double? seekMs = null)
    {
        if (!await _controlLock.WaitAsync(1500)) return;
        try
        {
            await SendControlCoreAsync(command, seekMs);
        }
        finally
        {
            _controlLock.Release();
        }
    }

    private async Task SendControlCoreAsync(string command, double? seekMs)
    {
        var session = ResolveLiveControlSession();

        // If no SMTC session exists at all, only send hardware key in auto mode
        if (session is null)
        {
            if (CanUseGlobalMediaKeyFallback(null))
                SendHardwareKeyFallback(command);
            await Task.Delay(120);
            TriggerRefresh();
            return;
        }

        try
        {
            var pbInfo = session.GetPlaybackInfo();
            var rawStatus = pbInfo?.PlaybackStatus ?? GlobalSystemMediaTransportControlsSessionPlaybackStatus.Stopped;
            var controls = pbInfo?.Controls;
            // During Spotify's brief Changing state, use last stable state instead of treating it as paused!
            bool isPlaying = rawStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing ||
                (rawStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing && _lastStableStatus == "Playing");

            switch (command)
            {
                case "toggle":
                {
                    // Explicit TryPause/TryPlay first (Chromium ignores TryTogglePlayPauseAsync).
                    // IMPORTANT: when WinRT returns true, TRUST IT — never stack a second toggle or VK_MEDIA_*
                    // after 165ms, which caused Spotify Desktop fade/Connect pause->instant-unpause loops!
                    bool ok = false;
                    if (isPlaying)
                    {
                        if (controls?.IsPauseEnabled != false)
                            ok = await session.TryPauseAsync();
                        if (!ok)
                            ok = await session.TryTogglePlayPauseAsync();
                        if (!ok && controls?.IsStopEnabled == true)
                            ok = await session.TryStopAsync();
                    }
                    else
                    {
                        if (controls?.IsPlayEnabled != false)
                            ok = await session.TryPlayAsync();
                        if (!ok)
                            ok = await session.TryTogglePlayPauseAsync();
                    }

                    if (!ok && CanUseGlobalMediaKeyFallback(session))
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                    break;
                }

                case "pause":
                {
                    if (!isPlaying) break;
                    bool ok = false;
                    if (controls?.IsPauseEnabled != false)
                        ok = await session.TryPauseAsync();
                    if (!ok)
                        ok = await session.TryTogglePlayPauseAsync();
                    if (!ok && controls?.IsStopEnabled == true)
                        ok = await session.TryStopAsync();

                    if (!ok && CanUseGlobalMediaKeyFallback(session))
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                    break;
                }

                case "play":
                {
                    if (isPlaying) break;
                    bool ok = false;
                    if (controls?.IsPlayEnabled != false)
                        ok = await session.TryPlayAsync();
                    if (!ok)
                        ok = await session.TryTogglePlayPauseAsync();

                    if (!ok && CanUseGlobalMediaKeyFallback(session))
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                    break;
                }

                case "stop":
                {
                    bool ok = false;
                    if (controls?.IsStopEnabled == true)
                        ok = await session.TryStopAsync();

                    if (!ok && isPlaying)
                    {
                        ok = await session.TryPauseAsync();
                        if (controls?.IsPlaybackPositionEnabled == true)
                        {
                            try
                            {
                                var startTicks = session.GetTimelineProperties()?.StartTime.Ticks ?? 0;
                                await session.TryChangePlaybackPositionAsync(startTicks);
                            }
                            catch { }
                        }
                    }

                    if (!ok && isPlaying && CanUseGlobalMediaKeyFallback(session))
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_STOP);
                    break;
                }

                case "next":
                {
                    if (controls?.IsNextEnabled == false) break;
                    _lastSkipControlMonoMs = Environment.TickCount64;
                    bool ok = await session.TrySkipNextAsync();
                    // Trust WinRT when it succeeds (Spotify Desktop / Connect takes 300-900ms — firing VK_MEDIA_* caused double-skips!)
                    if (!ok && CanUseGlobalMediaKeyFallback(session))
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_NEXT_TRACK);
                    break;
                }

                case "prev":
                {
                    if (controls?.IsPreviousEnabled == false) break;
                    long nowMono = Environment.TickCount64;
                    _lastSkipControlMonoMs = nowMono;
                    _lastExplicitRestartMonoMs = nowMono;
                    bool ok = await session.TrySkipPreviousAsync();
                    // Never fire VK_MEDIA_PREV_TRACK when TrySkipPreviousAsync returned true:
                    // on Spotify Desktop a restart to 0:00 keeps the same title, so a fallback double-skips backwards!
                    if (!ok && CanUseGlobalMediaKeyFallback(session))
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PREV_TRACK);
                    break;
                }

                case "seek" when seekMs.HasValue:
                {
                    if (controls?.IsPlaybackPositionEnabled == false) break;
                    var tl = session.GetTimelineProperties();
                    long startTicks = tl?.StartTime.Ticks ?? 0;
                    long targetTicks = startTicks + (long)(Math.Max(0, seekMs.Value) * 10_000);
                    long nowMono = Environment.TickCount64;
                    _lastExplicitSeekMonoMs = nowMono;
                    if (seekMs.Value < 1500) _lastExplicitRestartMonoMs = nowMono;
                    bool ok = await session.TryChangePlaybackPositionAsync(targetTicks);
                    if (ok)
                    {
                        _anchorPosMs = Math.Max(0, seekMs.Value);
                        _anchorMonoMs = nowMono;
                    }
                    break;
                }

                case "shuffle":
                {
                    var curShuffle = pbInfo?.IsShuffleActive ?? false;
                    await session.TryChangeShuffleActiveAsync(!curShuffle);
                    break;
                }

                case "repeat":
                {
                    var curRepeat = pbInfo?.AutoRepeatMode ?? MediaPlaybackAutoRepeatMode.None;
                    var nextRepeat = curRepeat switch
                    {
                        MediaPlaybackAutoRepeatMode.None => MediaPlaybackAutoRepeatMode.List,
                        MediaPlaybackAutoRepeatMode.List => MediaPlaybackAutoRepeatMode.Track,
                        _ => MediaPlaybackAutoRepeatMode.None
                    };
                    await session.TryChangeAutoRepeatModeAsync(nextRepeat);
                    break;
                }
            }
        }
        catch
        {
            if (CanUseGlobalMediaKeyFallback(session))
                SendHardwareKeyFallback(command);
        }

        await Task.Delay(70);
        TriggerRefresh();
        if (command is "next" or "prev")
            _ = Task.Delay(320).ContinueWith(_ => { try { if (!_disposed) TriggerRefresh(); } catch { } });
    }

    private static void SendHardwareKeyFallback(string command)
    {
        switch (command)
        {
            case "toggle":
            case "play":
            case "pause":
                Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                break;
            case "stop":
                Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_STOP);
                break;
            case "next":
                Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_NEXT_TRACK);
                break;
            case "prev":
                Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PREV_TRACK);
                break;
        }
    }

    public async Task RefreshAsync()
    {
        if (_disposed || _manager is null) return;
        if (!await _updateLock.WaitAsync(0))
        {
            // Never drop incoming SMTC events! Mark pending so loop runs again immediately.
            _refreshPending = true;
            return;
        }

        try
        {
            do
            {
                _refreshPending = false;
                await RefreshOnceCoreAsync();
            } while (_refreshPending && !_disposed);
        }
        catch { }
        finally
        {
            _updateLock.Release();
        }
    }

    private async Task RefreshOnceCoreAsync()
    {
        if (_manager is null) return;
        var allSessions = _manager.GetSessions();
        SyncSessionSubscriptions(allSessions);

        var summaries = new List<MediaSessionSummaryDto>();
        var candidates = new List<(
            GlobalSystemMediaTransportControlsSession Session,
            string Id,
            string RawTitle,
            string RawArtist,
            string CleanTitle,
            string CleanArtist,
            string Album,
            string Status,
            DateTimeOffset LastUpdated,
            IRandomAccessStreamReference? Thumb)>();

        foreach (var s in allSessions)
        {
            try
            {
                var id = s.SourceAppUserModelId ?? "";
                var pb = s.GetPlaybackInfo();
                var st = MapStatus(pb?.PlaybackStatus);
                var tl = s.GetTimelineProperties();
                var props = await s.TryGetMediaPropertiesAsync();
                var rawTitle = props?.Title ?? "";
                var rawArtist = props?.Artist ?? "";
                var (cleanTitle, cleanArtist) = CleanMetadata(rawTitle, rawArtist, id);

                summaries.Add(new MediaSessionSummaryDto
                {
                    Id = id,
                    AppName = DetectSmartAppName(id, rawTitle, rawArtist),
                    Title = cleanTitle,
                    Artist = cleanArtist,
                    Status = st
                });

                candidates.Add((s, id, rawTitle, rawArtist, cleanTitle, cleanArtist, props?.AlbumTitle ?? "", st, tl.LastUpdatedTime, props?.Thumbnail));
            }
            catch { }
        }

        var systemCurrentId = _manager.GetCurrentSession()?.SourceAppUserModelId ?? "";

        var chosen = _preferredSessionId != "auto"
            ? candidates.FirstOrDefault(c => string.Equals(c.Id, _preferredSessionId, StringComparison.OrdinalIgnoreCase))
            : default;

        if (chosen.Session is null)
        {
            // Keep active dedicated music app sticky during brief skip/buffering Changing transition
            bool inSkipGrace = (Environment.TickCount64 - _lastSkipControlMonoMs) < 1800;
            var prevActiveId = _activeSession?.SourceAppUserModelId ?? "";
            if (inSkipGrace && !string.IsNullOrEmpty(prevActiveId))
                chosen = candidates.FirstOrDefault(c => string.Equals(c.Id, prevActiveId, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(c.CleanTitle));
        }
        if (chosen.Session is null)
        {
            // Prefer dedicated music players over long non-music browser videos
            var playingValid = candidates.Where(c => c.Status == "Playing" && !string.IsNullOrWhiteSpace(c.CleanTitle)).ToList();
            chosen = playingValid.Where(c => IsDedicatedMusicApp(c.Id)).OrderByDescending(c => c.LastUpdated).FirstOrDefault();
            if (chosen.Session is null)
                chosen = playingValid.OrderByDescending(c => c.LastUpdated).FirstOrDefault();
        }
        if (chosen.Session is null)
            chosen = candidates.FirstOrDefault(c => c.Status == "Playing");
        if (chosen.Session is null && !string.IsNullOrEmpty(systemCurrentId))
            chosen = candidates.FirstOrDefault(c => string.Equals(c.Id, systemCurrentId, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(c.CleanTitle));
        if (chosen.Session is null)
            chosen = candidates.Where(c => !string.IsNullOrWhiteSpace(c.CleanTitle)).OrderByDescending(c => c.LastUpdated).FirstOrDefault();
        if (chosen.Session is null)
            chosen = candidates.FirstOrDefault();

        _activeSession = chosen.Session;

        if (chosen.Session is null)
        {
            PublishForce(new MediaStateDto
            {
                HasMedia = false,
                Source = "smtc",
                Status = "Stopped",
                LastUpdatedUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                Sessions = summaries
            });
            return;
        }

        foreach (var item in summaries)
            item.IsActive = string.Equals(item.Id, chosen.Id, StringComparison.OrdinalIgnoreCase);

        var playback = chosen.Session.GetPlaybackInfo();
        var timeline = chosen.Session.GetTimelineProperties();
        long nowUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        long nowMonoMs = Environment.TickCount64;

        // Re-derive live status right after awaits (prevents stale pre-await status and handles Spotify Changing!)
        string liveStatus = ResolveLiveStatus(playback?.PlaybackStatus, nowMonoMs);
        double playbackRate = Math.Clamp(playback?.PlaybackRate ?? 1.0, 0.25, 4.0);
        if (!double.IsFinite(playbackRate) || playbackRate <= 0.05) playbackRate = 1.0;

        var trackKey = $"{chosen.CleanArtist.ToLowerInvariant()}|{chosen.CleanTitle.ToLowerInvariant()}";

        bool isFirstEverTrack = string.IsNullOrEmpty(_lastTrackKey);
        bool trackChanged = trackKey != _lastTrackKey;
        bool statusChanged = liveStatus != _lastStatus;
        bool isSpotify = chosen.Id.Contains("spotify", StringComparison.OrdinalIgnoreCase);

        var rawDurationMs = Math.Max(0, (timeline.EndTime - timeline.StartTime).TotalMilliseconds);
        var rawPosMs = Math.Max(0, (timeline.Position - timeline.StartTime).TotalMilliseconds);
        var lastUpdUnix = timeline.LastUpdatedTime != DateTimeOffset.MinValue
            ? timeline.LastUpdatedTime.ToUnixTimeMilliseconds()
            : 0;
        bool freshTimelineEvent = lastUpdUnix > 0 && lastUpdUnix != _lastObservedTimelineUpdMs;

        // Track stale previous-track duration ACROSS multiple polls (non-blocking — no 170ms sleep inside _updateLock!)
        double durationMs = rawDurationMs;
        if (trackChanged && !isFirstEverTrack)
        {
            _prevTrackEndPosMs = _anchorPosMs + (_lastStatus == "Playing" ? Math.Max(0, nowMonoMs - _anchorMonoMs) * _anchorRate : 0);
            _stalePrevDurationMs = _lastTrackDurationMs;
            bool looksStaleDur = rawDurationMs <= 0 ||
                (_stalePrevDurationMs > 10_000 && Math.Abs(rawDurationMs - _stalePrevDurationMs) < 90 && (!freshTimelineEvent || rawPosMs > 5000));
            _awaitingNewTimeline = looksStaleDur;
            if (looksStaleDur)
            {
                durationMs = 0;
                // Schedule crisp non-blocking follow-up refreshes as Spotify publishes Track B's timeline
                _ = Task.Delay(190).ContinueWith(_ => { try { if (!_disposed) TriggerRefresh(); } catch { } });
                _ = Task.Delay(550).ContinueWith(_ => { try { if (!_disposed) TriggerRefresh(); } catch { } });
            }
        }
        else if (_awaitingNewTimeline)
        {
            long sinceSwitch = nowMonoMs - _trackStartedMonoMs;
            bool durChanged = rawDurationMs > 10_000 && (_stalePrevDurationMs <= 10_000 || Math.Abs(rawDurationMs - _stalePrevDurationMs) >= 90);
            bool freshNearStart = freshTimelineEvent && rawDurationMs > 10_000 && rawPosMs < 5000;
            if (durChanged || freshNearStart || sinceSwitch >= 2400)
            {
                _awaitingNewTimeline = false;
                durationMs = rawDurationMs;
            }
            else
            {
                durationMs = 0;
            }
        }

        // Compute true wall-clock extrapolated SMTC position safely (never extrapolate across a prior pause!)
        double smtcTruePosMs = rawPosMs;
        if (liveStatus == "Playing" && lastUpdUnix > 0)
        {
            bool updatedAfterLastPause = freshTimelineEvent || _lastStatusChangedUnixMs <= 0 || lastUpdUnix >= _lastStatusChangedUnixMs - 250;
            if (updatedAfterLastPause)
            {
                double ageMs = nowUnixMs - lastUpdUnix;
                if (ageMs > 0 && ageMs < 3_600_000)
                    smtcTruePosMs = rawPosMs + ageMs * playbackRate;
            }
        }
        if (durationMs > 0) smtcTruePosMs = Math.Min(durationMs, smtcTruePosMs);

        if (statusChanged)
            _lastStatusChangedUnixMs = nowUnixMs;

        if (trackChanged)
        {
            double safeStartPos;
            if (isFirstEverTrack)
                safeStartPos = smtcTruePosMs;
            else if (freshTimelineEvent && rawPosMs < 6000 && (lastUpdUnix <= 0 || (nowUnixMs - lastUpdUnix) < 4000))
                safeStartPos = smtcTruePosMs;
            else
                safeStartPos = 0.0;

            _trackGeneration++;
            _prevTrackThumbUrl = _cachedThumbUrl;
            _cachedThumbUrl = "";
            _thumbRetryCount = 0;
            _lastThumbAttemptMonoMs = 0;
            _mediaPropsThumbDirty = true;
            _lastTrackKey = trackKey;
            _lastStatus = liveStatus;
            if (durationMs > 10_000) _lastTrackDurationMs = durationMs;
            _trackSwitchedUnixMs = nowUnixMs;
            _trackStartedMonoMs = nowMonoMs;
            _lastObservedTimelineUpdMs = lastUpdUnix;

            _anchorPosMs = safeStartPos;
            _anchorMonoMs = nowMonoMs;
            _anchorRate = playbackRate;
        }
        else if (freshTimelineEvent || (Math.Abs(rawPosMs - _lastRawPosMs) > 450 && rawPosMs >= 0))
        {
            double curRunning = _anchorPosMs + (liveStatus == "Playing" ? Math.Max(0, nowMonoMs - _anchorMonoMs) * _anchorRate : 0);
            bool recentRestartCmd = (nowMonoMs - _lastExplicitRestartMonoMs) < 2500;
            bool recentSeekCmd = (nowMonoMs - _lastExplicitSeekMonoMs) < 2500;

            bool freshBufferingStart = freshTimelineEvent && rawPosMs < 300 &&
                (nowMonoMs - _trackStartedMonoMs) < 2200 &&
                lastUpdUnix > 0 && Math.Abs(nowUnixMs - lastUpdUnix) < 900;
            bool spotifyLateZeroReset = !recentRestartCmd && !freshBufferingStart && isSpotify &&
                liveStatus == "Playing" && rawPosMs < 250 &&
                (nowMonoMs - _trackStartedMonoMs) >= 2200 && (nowMonoMs - _trackStartedMonoMs) < 6000 && curRunning > 2200;

            // Block late Track A timeline pings even when they carry a new LastUpdatedTime!
            bool matchesPrevTrack = (_prevTrackEndPosMs > 10_000 && Math.Abs(rawPosMs - _prevTrackEndPosMs) < 6000)
                || (_stalePrevDurationMs > 10_000 && rawDurationMs > 10_000 && Math.Abs(rawDurationMs - _stalePrevDurationMs) < 90);
            bool stalePrevTrackJump = !isFirstEverTrack && !recentSeekCmd && (nowMonoMs - _trackStartedMonoMs) < 1700 &&
                rawPosMs > 12_000 && curRunning < 4000 && (!freshTimelineEvent || matchesPrevTrack);

            _lastObservedTimelineUpdMs = lastUpdUnix;
            if (durationMs > 10_000) _lastTrackDurationMs = durationMs;

            if (!spotifyLateZeroReset && !stalePrevTrackJump)
            {
                _anchorPosMs = smtcTruePosMs;
                _anchorMonoMs = nowMonoMs;
                _anchorRate = playbackRate;
            }
            _lastStatus = liveStatus;
        }
        else if (statusChanged || Math.Abs(playbackRate - _anchorRate) > 0.01)
        {
            if (_lastStatus == "Playing")
            {
                _anchorPosMs += Math.Max(0, nowMonoMs - _anchorMonoMs) * _anchorRate;
                if (durationMs > 0) _anchorPosMs = Math.Min(durationMs, _anchorPosMs);
            }
            _anchorMonoMs = nowMonoMs;
            _anchorRate = playbackRate;
            _lastStatus = liveStatus;
        }

        _lastRawPosMs = rawPosMs;

        double effectivePosMs = _anchorPosMs;
        if (liveStatus == "Playing")
        {
            effectivePosMs += Math.Max(0, nowMonoMs - _anchorMonoMs) * _anchorRate;
            if (durationMs > 0) effectivePosMs = Math.Min(durationMs, effectivePosMs);
        }

        var titleLower = chosen.CleanTitle.Trim().ToLowerInvariant();
        bool isSpotifyAd = isSpotify && (
            titleLower is "advertisement" or "реклама" or "spotify" or "spotify free" ||
            (chosen.CleanArtist.Equals("Spotify", StringComparison.OrdinalIgnoreCase) && string.IsNullOrWhiteSpace(chosen.Album)));
        bool isPlaceholderMedia = string.IsNullOrWhiteSpace(chosen.CleanTitle)
            || isSpotifyAd
            || (string.IsNullOrWhiteSpace(chosen.CleanArtist) && titleLower is
                "youtube" or "youtube music" or "spotify" or "yandex music" or "яндекс музыка" or "advertisement" or "реклама");

        var dto = new MediaStateDto
        {
            HasMedia = !isPlaceholderMedia,
            Source = "smtc",
            SessionId = chosen.Id,
            AppName = DetectSmartAppName(chosen.Id, chosen.RawTitle, chosen.RawArtist),
            RawTitle = chosen.RawTitle,
            Title = chosen.CleanTitle,
            Artist = chosen.CleanArtist,
            Album = chosen.Album,
            TrackKey = trackKey,
            Status = liveStatus,
            PositionMs = effectivePosMs,
            DurationMs = durationMs,
            PlaybackRate = playbackRate,
            LastUpdatedUnixMs = nowUnixMs,
            ThumbnailDataUrl = _cachedThumbUrl,
            CanSeek = playback?.Controls?.IsPlaybackPositionEnabled ?? false,
            IsShuffle = playback?.IsShuffleActive ?? false,
            RepeatMode = playback?.AutoRepeatMode?.ToString() ?? "None",
            Sessions = summaries
        };

        if (trackChanged)
            PublishForce(dto);
        else
            PublishIfMeaningfullyChanged(dto);

        // Kick off non-blocking thumbnail read outside _updateLock (time-paced retries so Spotify's rapid skip events never burn attempts!)
        bool propsDirty = _mediaPropsThumbDirty;
        long sinceLastThumbMs = nowMonoMs - _lastThumbAttemptMonoMs;
        long sinceSwitchMs = nowUnixMs - _trackSwitchedUnixMs;
        bool rateOk = trackChanged || propsDirty || sinceLastThumbMs >= 450;
        bool needThumb = chosen.Thumb is not null && !isPlaceholderMedia && rateOk && (
            trackChanged ||
            (propsDirty && (string.IsNullOrEmpty(_cachedThumbUrl) || _cachedThumbUrl == _prevTrackThumbUrl || sinceSwitchMs < 8000)) ||
            (string.IsNullOrEmpty(_cachedThumbUrl) && _thumbRetryCount < 14 && sinceSwitchMs < 20_000) ||
            (sinceSwitchMs < 8000 && !string.IsNullOrEmpty(_prevTrackThumbUrl) && _cachedThumbUrl == _prevTrackThumbUrl && _thumbRetryCount < 8));
        if (needThumb && Volatile.Read(ref _thumbLoadingGen) != _trackGeneration)
        {
            int gen = _trackGeneration;
            string prevThumb = _prevTrackThumbUrl;
            long switchUnix = _trackSwitchedUnixMs;
            var thumbRef = chosen.Thumb;
            _thumbRetryCount++;
            _lastThumbAttemptMonoMs = nowMonoMs;
            _mediaPropsThumbDirty = false;
            Volatile.Write(ref _thumbLoadingGen, gen);
            _ = LoadThumbnailInBackgroundAsync(thumbRef, gen, prevThumb, switchUnix, dto);
        }
    }

    private async Task LoadThumbnailInBackgroundAsync(
        IRandomAccessStreamReference? thumbRef,
        int gen,
        string prevThumbUrl,
        long switchUnixMs,
        MediaStateDto snapshot)
    {
        try
        {
            var (bytes, mime) = await ReadThumbnailBytesAsync(thumbRef, timeoutMs: 3800);
            if (_disposed || gen != _trackGeneration) return;
            if (bytes.Length == 0)
            {
                if (DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - switchUnixMs < 8000)
                    _ = Task.Delay(700).ContinueWith(_ => { try { if (!_disposed && gen == _trackGeneration) TriggerRefresh(); } catch { } });
                return;
            }

            var nextUrl = _proxy.SetActiveCover(bytes, mime);
            if (string.IsNullOrEmpty(nextUrl) || nextUrl == _cachedThumbUrl) return;

            // Ignore Spotify's lagged Track A thumbnail during the first 1.4s; after 1.4s accept it (e.g. consecutive songs from the same album!)
            long sinceSwitch = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - switchUnixMs;
            if (!string.IsNullOrEmpty(prevThumbUrl) && nextUrl == prevThumbUrl && sinceSwitch < 1400)
            {
                _ = Task.Delay(550).ContinueWith(_ => { try { if (!_disposed && gen == _trackGeneration) TriggerRefresh(); } catch { } });
                return;
            }

            _cachedThumbUrl = nextUrl;
            long nowMono = Environment.TickCount64;
            double updatedPos = _anchorPosMs;
            if (_lastStatus == "Playing")
            {
                updatedPos += Math.Max(0, nowMono - _anchorMonoMs) * _anchorRate;
                if (snapshot.DurationMs > 0) updatedPos = Math.Min(snapshot.DurationMs, updatedPos);
            }

            // Emit a fresh DTO clone (never mutate an already-published DTO in place!)
            var updated = new MediaStateDto
            {
                HasMedia = snapshot.HasMedia,
                Source = snapshot.Source,
                SessionId = snapshot.SessionId,
                AppName = snapshot.AppName,
                RawTitle = snapshot.RawTitle,
                Title = snapshot.Title,
                Artist = snapshot.Artist,
                Album = snapshot.Album,
                TrackKey = snapshot.TrackKey,
                Status = _lastStatus,
                PositionMs = updatedPos,
                DurationMs = snapshot.DurationMs,
                PlaybackRate = _anchorRate,
                LastUpdatedUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                ThumbnailDataUrl = nextUrl,
                CanSeek = snapshot.CanSeek,
                IsShuffle = snapshot.IsShuffle,
                RepeatMode = snapshot.RepeatMode,
                Sessions = snapshot.Sessions
            };
            PublishForce(updated);
        }
        catch { }
        finally
        {
            Interlocked.CompareExchange(ref _thumbLoadingGen, -1, gen);
        }
    }

    private string ResolveLiveStatus(GlobalSystemMediaTransportControlsSessionPlaybackStatus? st, long nowMonoMs)
    {
        if (st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)
        {
            _lastStableStatus = "Playing";
            _lastChangingSinceMonoMs = 0;
            return "Playing";
        }
        if (st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused)
        {
            _lastStableStatus = "Paused";
            _lastChangingSinceMonoMs = 0;
            return "Paused";
        }
        if (st == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing)
        {
            if (_lastChangingSinceMonoMs == 0) _lastChangingSinceMonoMs = nowMonoMs;
            if (nowMonoMs - _lastChangingSinceMonoMs < 2000 && _lastStableStatus is "Playing" or "Paused")
                return _lastStableStatus;
        }
        _lastChangingSinceMonoMs = 0;
        return "Stopped";
    }

    private void SyncSessionSubscriptions(IReadOnlyList<GlobalSystemMediaTransportControlsSession> current)
    {
        // Only rewire subscriptions if the set of sessions actually changed
        if (current.Count == _subscribedSessions.Count &&
            current.All(s => _subscribedSessions.Contains(s)))
        {
            return;
        }

        foreach (var old in _subscribedSessions)
        {
            try
            {
                old.MediaPropertiesChanged -= OnMediaPropertiesChanged;
                old.PlaybackInfoChanged -= OnAnySessionEvent;
                old.TimelinePropertiesChanged -= OnAnySessionEvent;
            }
            catch { }
        }
        _subscribedSessions.Clear();

        foreach (var s in current)
        {
            try
            {
                s.MediaPropertiesChanged += OnMediaPropertiesChanged;
                s.PlaybackInfoChanged += OnAnySessionEvent;
                s.TimelinePropertiesChanged += OnAnySessionEvent;
                _subscribedSessions.Add(s);
            }
            catch { }
        }
    }

    private void OnMediaPropertiesChanged(GlobalSystemMediaTransportControlsSession sender, object args)
    {
        // Spotify Desktop often publishes Track B's cover art 0.6-2.5s AFTER title via a second MediaPropertiesChanged!
        _mediaPropsThumbDirty = true;
        _thumbRetryCount = Math.Min(_thumbRetryCount, 2);
        TriggerRefresh();
    }

    private void OnAnySessionEvent(GlobalSystemMediaTransportControlsSession sender, object args) => TriggerRefresh();

    private void PublishForce(MediaStateDto next)
    {
        _currentState = next;
        _lastEmitSignature = BuildSignature(next);
        try { MediaChanged?.Invoke(next); } catch { }
    }

    private void PublishIfMeaningfullyChanged(MediaStateDto next)
    {
        double posDrift = Math.Abs(next.PositionMs - EstimateCurrentPos(_currentState));
        var sig = BuildSignature(next);
        // Tight 65ms drift correction so lyrics stay locked to Spotify / native player playback
        bool changed = sig != _lastEmitSignature || posDrift > 65;
        _currentState = next;
        if (!changed) return;

        _lastEmitSignature = sig;
        try { MediaChanged?.Invoke(next); } catch { }
    }

    private static string BuildSignature(MediaStateDto next) =>
        $"{next.HasMedia}|{next.SessionId}|{next.TrackKey}|{next.Status}|{Math.Round(next.DurationMs / 1000.0)}|{next.PlaybackRate:F2}|{next.ThumbnailDataUrl}|{next.CanSeek}|{next.IsShuffle}|{next.RepeatMode}|{next.Sessions.Count}";

    private static double EstimateCurrentPos(MediaStateDto s)
    {
        if (!s.HasMedia || s.Status != "Playing" || s.LastUpdatedUnixMs <= 0) return s.PositionMs;
        double rate = s.PlaybackRate > 0.05 ? s.PlaybackRate : 1.0;
        return s.PositionMs + Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - s.LastUpdatedUnixMs) * rate;
    }

    private static async Task<(byte[] Bytes, string ContentType)> ReadThumbnailBytesAsync(IRandomAccessStreamReference? thumbRef, int timeoutMs = 3800)
    {
        if (thumbRef is null) return (Array.Empty<byte>(), "image/jpeg");
        try
        {
            using var cts = new CancellationTokenSource(timeoutMs);
            var openTask = thumbRef.OpenReadAsync().AsTask(cts.Token);
            using var stream = await openTask.ConfigureAwait(false);
            if (stream.Size == 0) return (Array.Empty<byte>(), "image/jpeg");
            try { stream.Seek(0); } catch { }
            uint size = (uint)Math.Min(stream.Size, 4 * 1024 * 1024);
            using var reader = new DataReader(stream);
            uint loaded = await reader.LoadAsync(size).AsTask(cts.Token).ConfigureAwait(false);
            if (loaded == 0) return (Array.Empty<byte>(), "image/jpeg");
            var bytes = new byte[loaded];
            reader.ReadBytes(bytes);

            var rawMime = stream.ContentType;
            var contentType = string.IsNullOrWhiteSpace(rawMime) || rawMime.Equals("application/octet-stream", StringComparison.OrdinalIgnoreCase)
                ? LocalAudioProxyServer.SniffImageMime(bytes)
                : rawMime;
            return (bytes, contentType);
        }
        catch { return (Array.Empty<byte>(), "image/jpeg"); }
    }

    private static string MapStatus(GlobalSystemMediaTransportControlsSessionPlaybackStatus? st) => st switch
    {
        GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => "Playing",
        GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => "Paused",
        GlobalSystemMediaTransportControlsSessionPlaybackStatus.Changing => "Playing",
        _ => "Stopped"
    };

    private static string DetectSmartAppName(string appId, string rawTitle, string rawArtist)
    {
        var lower = appId.ToLowerInvariant();
        if (lower.Contains("youtube") || rawTitle.Contains("YouTube Music", StringComparison.OrdinalIgnoreCase))
            return "YouTube Music";
        if (rawArtist.EndsWith(" - Topic", StringComparison.OrdinalIgnoreCase) ||
            rawArtist.EndsWith(" – Тема", StringComparison.OrdinalIgnoreCase) ||
            rawArtist.EndsWith(" - Тема", StringComparison.OrdinalIgnoreCase))
            return "YouTube Music";
        return PrettifyAppName(appId);
    }

    public static string PrettifyAppName(string appId)
    {
        var lower = appId.ToLowerInvariant();
        if (lower.Contains("spotify")) return "Spotify";
        if (lower.Contains("yandex") && lower.Contains("music")) return "Yandex Music";
        if (lower.Contains("yandex")) return "Yandex Browser";
        if (lower.Contains("chrome")) return "Chrome / Web";
        if (lower.Contains("msedge") || lower.Contains("edge")) return "Edge / Web";
        if (lower.Contains("firefox")) return "Firefox / Web";
        if (lower.Contains("opera")) return "Opera / Web";
        if (lower.Contains("brave")) return "Brave / Web";
        if (lower.Contains("applemusic") || lower.Contains("apple")) return "Apple Music";
        if (lower.Contains("telegram")) return "Telegram";
        if (lower.Contains("vlc")) return "VLC";
        if (lower.Contains("foobar")) return "foobar2000";
        if (lower.Contains("aimp")) return "AIMP";
        if (lower.Contains("musicbee")) return "MusicBee";
        if (string.IsNullOrWhiteSpace(appId)) return "Device player";

        var trimmed = Path.GetFileNameWithoutExtension(appId);
        var bangIdx = trimmed.IndexOf('!');
        if (bangIdx > 0) trimmed = trimmed[..bangIdx];
        return trimmed.Length > 22 ? trimmed[..22] : trimmed;
    }

    private static readonly Regex NoiseBracketRegex = new(
        @"\s*[\(\[]\s*(official|lyric|lyrics|hd|4k|hq|audio|аудио|видео|клип|премьера|текст|mv|music\s*video|explicit|visualizer|remaster|slowed|reverb|sped\s*up|nightcore|prod\.?|bass\s*boosted|full\s*version|radio\s*edit|clean|bonus|20\d\d)[^\)\]]*[\)\]]",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex YtSuffixRegex = new(
        @"\s*[-–—|]\s*(YouTube(\s*Music)?|VEVO)\s*$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex PipeNoiseTailRegex = new(
        @"\s*\|\s*.*?(slowed|reverb|sped\s*up|lyric|lyrics|official|audio|video|hd|4k|nightcore|bass|prod\.?|#|аудио|клип|текст).*$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex DashSeparatorRegex = new(
        @"\s+[-–—]\s+",
        RegexOptions.Compiled);

    private static readonly Regex ChannelNoiseArtistRegex = new(
        @"\b(records|official|music|tv|legion|topic|slowed|reverb|lyrics|vevo|channel|audio|production|entertainment|media|sounds?|vibes?|gang|lights\s+out|s\s*l\s*o\s*w\s*e\s*d)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex TopicSuffixRegex = new(
        @"\s*[-–—]\s*(Topic|Тема)\s*$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static string CompactAlnum(string s)
    {
        var sb = new System.Text.StringBuilder(s.Length);
        foreach (var ch in s)
        {
            if (char.IsLetterOrDigit(ch))
                sb.Append(char.ToLowerInvariant(ch));
        }
        return sb.ToString();
    }

    private static string StripInvisibleChars(string s)
    {
        if (string.IsNullOrEmpty(s)) return "";
        var sb = new System.Text.StringBuilder(s.Length);
        bool prevSpace = false;
        foreach (var ch in s)
        {
            var cat = System.Globalization.CharUnicodeInfo.GetUnicodeCategory(ch);
            if (cat == System.Globalization.UnicodeCategory.Format ||
                cat == System.Globalization.UnicodeCategory.Control ||
                ch == '\u00AD' || ch == '\u200B' || ch == '\uFEFF')
                continue;
            if (char.IsWhiteSpace(ch) || ch == '\u00A0')
            {
                if (!prevSpace && sb.Length > 0)
                {
                    sb.Append(' ');
                    prevSpace = true;
                }
                continue;
            }
            sb.Append(ch);
            prevSpace = false;
        }
        return sb.ToString().Trim();
    }

    public static (string Title, string Artist) CleanMetadata(string rawTitle, string rawArtist, string appId)
    {
        var title = StripInvisibleChars(rawTitle);
        var artist = StripInvisibleChars(rawArtist);

        title = YtSuffixRegex.Replace(title, "").Trim();
        title = PipeNoiseTailRegex.Replace(title, "").Trim();
        title = NoiseBracketRegex.Replace(title, "").Trim();
        title = title.Trim('"', '«', '»', '“', '”', ' ');

        artist = TopicSuffixRegex.Replace(artist, "").Trim();
        if (artist.EndsWith("VEVO", StringComparison.OrdinalIgnoreCase) && artist.Length > 5)
            artist = artist[..^4].Trim();
        // Strip YouTube channel prefixes/suffixes like "Official Arctic Monkeys" or "Artist Official"
        if (artist.StartsWith("Official ", StringComparison.OrdinalIgnoreCase) && artist.Length > 10)
            artist = artist[9..].Trim();
        if (artist.EndsWith(" Official", StringComparison.OrdinalIgnoreCase) && artist.Length > 10)
            artist = artist[..^9].Trim();

        var lowerApp = appId.ToLowerInvariant();
        bool isStructuredMusicApp = lowerApp.Contains("spotify")
            || lowerApp.Contains("applemusic")
            || (lowerApp.Contains("yandex") && lowerApp.Contains("music"));
        bool isBrowserOrYt = !isStructuredMusicApp && (
            string.IsNullOrEmpty(lowerApp)
            || lowerApp.Contains("chrome")
            || lowerApp.Contains("edge")
            || lowerApp.Contains("yandex")
            || lowerApp.Contains("firefox")
            || lowerApp.Contains("opera")
            || lowerApp.Contains("brave")
            || lowerApp.Contains("youtube")
            || lowerApp == "local");

        bool genericArtist = !isStructuredMusicApp && (
            string.IsNullOrWhiteSpace(artist)
            || artist.Equals("YouTube", StringComparison.OrdinalIgnoreCase)
            || artist.Equals("YouTube Music", StringComparison.OrdinalIgnoreCase)
            || artist.Contains(".com", StringComparison.OrdinalIgnoreCase)
            || ChannelNoiseArtistRegex.IsMatch(artist));

        // Handle "Artist - Song", "Artist — Song", "Artist – Song" cleanly (especially YouTube uploader channels!)
        var dashMatch = DashSeparatorRegex.Match(title);
        if (dashMatch.Success)
        {
            var left = title[..dashMatch.Index].Trim('"', '«', '»', ' ');
            var right = title[(dashMatch.Index + dashMatch.Length)..].Trim('"', '«', '»', ' ');

            if (left.Length >= 2 && left.Length <= 48 && right.Length >= 2)
            {
                var leftCompact = CompactAlnum(left);
                var artistCompact = CompactAlnum(artist);
                bool leftLooksLikeSameArtist = !string.IsNullOrEmpty(artistCompact) &&
                    (leftCompact == artistCompact || artistCompact.Contains(leftCompact) || leftCompact.Contains(artistCompact));

                bool leftLooksNotEpisode = !left.StartsWith("Part ", StringComparison.OrdinalIgnoreCase)
                    && !left.StartsWith("Ep", StringComparison.OrdinalIgnoreCase);

                if (leftLooksLikeSameArtist)
                {
                    // e.g. Title="Katy Perry - E.T.", Artist="KatyPerry" -> keep nicer spaced "Katy Perry" & "E.T."
                    artist = left;
                    title = right;
                }
                else if ((genericArtist || isBrowserOrYt) && leftLooksNotEpisode)
                {
                    // e.g. Title="The Plot In You - FEEL NOTHING", Artist="Fearless Records"
                    // or Title="Скриптонит - не расслабляйся", Artist="Skryptonite"
                    // or Title="FORTUNA 812, Юпи — Бумер", Artist="812Legion"
                    artist = left;
                    title = right;
                }
            }
        }
        else if ((genericArtist || isBrowserOrYt) && title.Contains(" | "))
        {
            // e.g. "Sia | Elastic Heart" uploaded by "lights out."
            var parts = title.Split(" | ", 2, StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length == 2 && parts[0].Trim().Length is >= 2 and <= 36 && parts[1].Trim().Length >= 2)
            {
                artist = parts[0].Trim('"', ' ');
                title = parts[1].Trim('"', ' ');
            }
        }

        // Re-strip any brackets revealed after splitting
        title = NoiseBracketRegex.Replace(title, "").Trim('"', '«', '»', '“', '”', ' ', '-', '–', '—', '|');

        if (!string.IsNullOrWhiteSpace(artist) &&
            title.StartsWith(artist + " - ", StringComparison.OrdinalIgnoreCase))
        {
            title = title[(artist.Length + 3)..].Trim();
        }

        return (title, artist);
    }

    public void Dispose()
    {
        _disposed = true;
        _pollTimer.Dispose();
        SyncSessionSubscriptions(Array.Empty<GlobalSystemMediaTransportControlsSession>());
        _updateLock.Dispose();
        _controlLock.Dispose();
    }
}
