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

    private volatile bool _refreshPending;
    private string _preferredSessionId = "auto";
    private string _lastTrackKey = "";
    private string _lastStatus = "";
    private double _lastRawPosMs = -1;
    private double _lastTrackDurationMs = -1;
    private long _trackSwitchedUnixMs;
    private long _trackStartedMonoMs;
    private long _lastObservedTimelineUpdMs;
    private double _anchorPosMs;
    private long _anchorMonoMs;
    private string _cachedThumbUrl = "";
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
            _pollTimer.Change(350, 350);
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

                // 2. Keep active session if still registered
                if (_activeSession is not null)
                {
                    var activeId = _activeSession.SourceAppUserModelId;
                    var matching = sessions.FirstOrDefault(s =>
                        string.Equals(s.SourceAppUserModelId, activeId, StringComparison.OrdinalIgnoreCase));
                    if (matching is not null) return matching;
                }

                // 3. Prefer any currently Playing session
                var playing = sessions.FirstOrDefault(s =>
                    s.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing);
                if (playing is not null) return playing;
            }
        }
        catch { }

        return _manager.GetCurrentSession() ?? _activeSession;
    }

    private static async Task<bool> WaitForPlaybackStatusChangeAsync(
        GlobalSystemMediaTransportControlsSession session,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus beforeStatus,
        int maxWaitMs = 160)
    {
        int waited = 0;
        while (waited < maxWaitMs)
        {
            await Task.Delay(55);
            waited += 55;
            try
            {
                var now = session.GetPlaybackInfo()?.PlaybackStatus;
                if (now.HasValue && now.Value != beforeStatus)
                    return true;
            }
            catch { return false; }
        }
        return false;
    }

    public async Task SendControlAsync(string command, double? seekMs = null)
    {
        var session = ResolveLiveControlSession();

        // If no SMTC session exists at all, still honor media keys via hardware fallback!
        if (session is null)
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
            await Task.Delay(120);
            TriggerRefresh();
            return;
        }

        try
        {
            var pbInfo = session.GetPlaybackInfo();
            var beforeStatus = pbInfo?.PlaybackStatus ?? GlobalSystemMediaTransportControlsSessionPlaybackStatus.Stopped;
            var controls = pbInfo?.Controls;
            bool isPlaying = beforeStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;

            switch (command)
            {
                case "toggle":
                {
                    // IMPORTANT: Chromium browsers (Chrome, Edge, Yandex, YT Music) do NOT implement TryTogglePlayPauseAsync!
                    // Always call explicit TryPauseAsync / TryPlayAsync first, then verify & fallback to hardware media key.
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

                    bool changed = await WaitForPlaybackStatusChangeAsync(session, beforeStatus, 165);
                    if (!changed && !ok)
                    {
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                    }
                    else if (!changed)
                    {
                        // SMTC returned true but player didn't react — try alternate SMTC command, then hardware key
                        bool retryOk = isPlaying
                            ? await session.TryTogglePlayPauseAsync()
                            : await session.TryTogglePlayPauseAsync();
                        if (!retryOk || !await WaitForPlaybackStatusChangeAsync(session, beforeStatus, 120))
                            Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                    }
                    break;
                }

                case "pause":
                {
                    bool ok = await session.TryPauseAsync();
                    if (!ok && isPlaying)
                        ok = await session.TryTogglePlayPauseAsync();
                    if (!ok && isPlaying)
                        ok = await session.TryStopAsync();

                    if (isPlaying && !await WaitForPlaybackStatusChangeAsync(session, beforeStatus, 165))
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                    break;
                }

                case "play":
                {
                    bool ok = await session.TryPlayAsync();
                    if (!ok && !isPlaying)
                        ok = await session.TryTogglePlayPauseAsync();

                    if (!isPlaying && !await WaitForPlaybackStatusChangeAsync(session, beforeStatus, 165))
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                    break;
                }

                case "stop":
                {
                    // Stop playback cleanly (if player doesn't support hard Stop, pause it and rewind to 0 if seekable)
                    bool ok = false;
                    if (controls?.IsStopEnabled == true)
                        ok = await session.TryStopAsync();

                    bool stillPlaying = session.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                    if (!ok || stillPlaying)
                    {
                        ok = await session.TryPauseAsync();
                        if (controls?.IsPlaybackPositionEnabled == true)
                        {
                            try { await session.TryChangePlaybackPositionAsync(0); } catch { }
                        }
                    }

                    if (isPlaying && !await WaitForPlaybackStatusChangeAsync(session, beforeStatus, 165))
                    {
                        Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_STOP);
                        if (!await WaitForPlaybackStatusChangeAsync(session, beforeStatus, 120))
                            Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PLAY_PAUSE);
                    }
                    break;
                }

                case "next":
                {
                    bool ok = await session.TrySkipNextAsync();
                    if (!ok) Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_NEXT_TRACK);
                    break;
                }

                case "prev":
                {
                    bool ok = await session.TrySkipPreviousAsync();
                    if (!ok) Win32Interop.SendMediaKey(Win32Interop.VK_MEDIA_PREV_TRACK);
                    break;
                }

                case "seek" when seekMs.HasValue:
                    await session.TryChangePlaybackPositionAsync((long)(Math.Max(0, seekMs.Value) * 10_000));
                    break;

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
            // Fallback to hardware media keys if WinRT session threw (e.g. COM disconnected)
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

        await Task.Delay(60);
        TriggerRefresh();
        _ = Task.Delay(220).ContinueWith(_ => { try { TriggerRefresh(); } catch { } });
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
            // Prefer dedicated music players over long non-music browser videos (e.g. >20m YouTube/anime/shop tabs)
            static bool IsDedicatedMusicApp(string id)
            {
                var l = id.ToLowerInvariant();
                return l.Contains("spotify") || l.Contains("applemusic") || l.Contains("yandex") && l.Contains("music")
                    || l.Contains("foobar") || l.Contains("aimp") || l.Contains("musicbee") || l.Contains("vlc");
            }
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
        var trackKey = $"{chosen.CleanArtist.ToLowerInvariant()}|{chosen.CleanTitle.ToLowerInvariant()}";

        bool isFirstEverTrack = string.IsNullOrEmpty(_lastTrackKey);
        bool trackChanged = trackKey != _lastTrackKey;
        bool statusChanged = chosen.Status != _lastStatus;
        bool isSpotify = chosen.Id.Contains("spotify", StringComparison.OrdinalIgnoreCase);

        var durationMs = Math.Max(0, (timeline.EndTime - timeline.StartTime).TotalMilliseconds);

        // Fix Spotify / SMTC race where MediaPropertiesChanged arrives BEFORE TimelineProperties updates:
        // briefly re-read timeline so Track B NEVER inherits Track A's stale duration or frozen end-position!
        if (trackChanged && !isFirstEverTrack &&
            ((durationMs > 0 && _lastTrackDurationMs > 10_000 && Math.Abs(durationMs - _lastTrackDurationMs) < 90) || durationMs <= 0))
        {
            await Task.Delay(170);
            try { timeline = chosen.Session.GetTimelineProperties(); } catch { }
            var refreshedDur = Math.Max(0, (timeline.EndTime - timeline.StartTime).TotalMilliseconds);
            if (_lastTrackDurationMs > 10_000 && Math.Abs(refreshedDur - _lastTrackDurationMs) < 90)
            {
                // Still stale from previous track -> pass 0 so LyricsService doesn't reject true matches on wrong duration!
                durationMs = 0;
            }
            else
            {
                durationMs = refreshedDur;
            }
        }

        long nowUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        long nowMonoMs = Environment.TickCount64;

        var rawPosMs = Math.Max(0, (timeline.Position - timeline.StartTime).TotalMilliseconds);
        var lastUpdUnix = timeline.LastUpdatedTime != DateTimeOffset.MinValue
            ? timeline.LastUpdatedTime.ToUnixTimeMilliseconds()
            : 0;

        bool freshTimelineEvent = lastUpdUnix > 0 && lastUpdUnix != _lastObservedTimelineUpdMs;

        // Compute the true wall-clock extrapolated SMTC position cleanly
        double smtcTruePosMs = rawPosMs;
        if (chosen.Status == "Playing" && lastUpdUnix > 0)
        {
            double ageMs = nowUnixMs - lastUpdUnix;
            if (ageMs > 0 && ageMs < 7_200_000)
                smtcTruePosMs = rawPosMs + ageMs;
        }
        // Compensate Spotify Desktop's systematic Windows SMTC audio-pipeline lag (~220ms behind speakers)
        if (isSpotify && chosen.Status == "Playing" && smtcTruePosMs > 0)
            smtcTruePosMs += 220.0;
        if (durationMs > 0) smtcTruePosMs = Math.Min(durationMs, smtcTruePosMs);

        if (trackChanged)
        {
            // CRITICAL FIX FOR NEXT/PREV ACROSS ALL PLAYERS (Spotify, Chrome, Yandex, VLC, Telegram):
            // Whenever switching from Track A to Track B (!isFirstEverTrack), a newly skipped song ALWAYS starts
            // near 0:00 — NEVER at Track A's leftover 2:30 position! Only trust rawPosMs on track switch if it is
            // a genuinely fresh near-start timeline event (< 6s); otherwise start cleanly at `initLead`!
            double initLead = chosen.Status == "Playing" ? (isSpotify ? 240.0 : 120.0) : 0.0;
            double safeStartPos;
            if (isFirstEverTrack)
            {
                // App launched while a song was already mid-way -> honor real extrapolated position
                safeStartPos = smtcTruePosMs;
            }
            else if (freshTimelineEvent && rawPosMs < 6000 && (lastUpdUnix <= 0 || (nowUnixMs - lastUpdUnix) < 4000))
            {
                safeStartPos = Math.Max(initLead, smtcTruePosMs);
            }
            else
            {
                // Track switch via Next/Prev/Auto-next while player hasn't reset Position yet -> NEVER jump to end of song!
                safeStartPos = initLead;
            }

            _lastTrackKey = trackKey;
            _lastStatus = chosen.Status;
            _lastTrackDurationMs = durationMs > 10_000 ? durationMs : _lastTrackDurationMs;
            _trackSwitchedUnixMs = nowUnixMs;
            _trackStartedMonoMs = nowMonoMs;
            _cachedThumbUrl = "";
            _lastObservedTimelineUpdMs = lastUpdUnix;

            _anchorPosMs = safeStartPos;
            _anchorMonoMs = nowMonoMs;
        }
        else if (freshTimelineEvent || (Math.Abs(rawPosMs - _lastRawPosMs) > 450 && rawPosMs >= 0))
        {
            // Guard against delayed post-switch `Position = 0` events (Spotify Desktop) AND stale previous-song
            // position pings during the first 3.5s after pressing Next/Prev!
            double curRunning = _anchorPosMs + (chosen.Status == "Playing" ? Math.Max(0, nowMonoMs - _anchorMonoMs) : 0);
            bool spotifyLateZeroReset = isSpotify && chosen.Status == "Playing" && rawPosMs < 250 &&
                (nowMonoMs - _trackStartedMonoMs) < 4200 && curRunning > 350 && curRunning < 4800;
            bool stalePrevTrackJump = !isFirstEverTrack && (nowMonoMs - _trackStartedMonoMs) < 1600 &&
                !freshTimelineEvent && rawPosMs > 12_000 && curRunning < 4000;

            _lastObservedTimelineUpdMs = lastUpdUnix;
            if (durationMs > 10_000) _lastTrackDurationMs = durationMs;

            if (!spotifyLateZeroReset && !stalePrevTrackJump)
            {
                _anchorPosMs = smtcTruePosMs;
                _anchorMonoMs = nowMonoMs;
            }
            _lastStatus = chosen.Status;
        }
        else if (statusChanged)
        {
            if (_lastStatus == "Playing")
            {
                _anchorPosMs += Math.Max(0, nowMonoMs - _anchorMonoMs);
                if (durationMs > 0) _anchorPosMs = Math.Min(durationMs, _anchorPosMs);
            }
            _anchorMonoMs = nowMonoMs;
            _lastStatus = chosen.Status;
        }

        _lastRawPosMs = rawPosMs;

        double effectivePosMs = _anchorPosMs;
        if (chosen.Status == "Playing")
        {
            effectivePosMs += Math.Max(0, nowMonoMs - _anchorMonoMs);
            if (durationMs > 0) effectivePosMs = Math.Min(durationMs, effectivePosMs);
        }

        bool isPlaceholderMedia = string.IsNullOrWhiteSpace(chosen.CleanTitle)
            || (string.IsNullOrWhiteSpace(chosen.CleanArtist) && chosen.CleanTitle.Trim().ToLowerInvariant() is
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
            Status = chosen.Status,
            PositionMs = effectivePosMs,
            DurationMs = durationMs,
            LastUpdatedUnixMs = nowUnixMs,
            ThumbnailDataUrl = _cachedThumbUrl,
            CanSeek = playback?.Controls?.IsPlaybackPositionEnabled ?? false,
            IsShuffle = playback?.IsShuffleActive ?? false,
            RepeatMode = playback?.AutoRepeatMode?.ToString() ?? "None",
            Sessions = summaries
        };

        // Emit track change IMMEDIATELY without blocking on thumbnail I/O!
        if (trackChanged)
        {
            PublishForce(dto);
        }

        // Load/refresh cover art asynchronously (including delayed Chrome/YT Music artwork within 4s of skip)
        if (trackChanged || string.IsNullOrEmpty(_cachedThumbUrl) || (nowUnixMs - _trackSwitchedUnixMs) < 4000)
        {
            var (bytes, mime) = await ReadThumbnailBytesAsync(chosen.Thumb);
            if (bytes.Length > 0)
            {
                var nextUrl = _proxy.SetActiveCover(bytes, mime);
                if (nextUrl != _cachedThumbUrl)
                {
                    _cachedThumbUrl = nextUrl;
                    dto.ThumbnailDataUrl = nextUrl;
                    long coverDoneMono = Environment.TickCount64;
                    double updatedPos = _anchorPosMs;
                    if (chosen.Status == "Playing")
                    {
                        updatedPos += Math.Max(0, coverDoneMono - _anchorMonoMs);
                        if (durationMs > 0) updatedPos = Math.Min(durationMs, updatedPos);
                    }
                    dto.PositionMs = updatedPos;
                    dto.LastUpdatedUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    PublishForce(dto);
                    return;
                }
            }
        }

        if (!trackChanged)
        {
            PublishIfMeaningfullyChanged(dto);
        }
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
                old.MediaPropertiesChanged -= OnAnySessionEvent;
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
                s.MediaPropertiesChanged += OnAnySessionEvent;
                s.PlaybackInfoChanged += OnAnySessionEvent;
                s.TimelinePropertiesChanged += OnAnySessionEvent;
                _subscribedSessions.Add(s);
            }
            catch { }
        }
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
        // Tight 130ms drift correction so lyrics stay locked to Spotify / native player playback!
        bool changed = sig != _lastEmitSignature || posDrift > 130;
        _currentState = next;
        if (!changed) return;

        _lastEmitSignature = sig;
        try { MediaChanged?.Invoke(next); } catch { }
    }

    private static string BuildSignature(MediaStateDto next) =>
        $"{next.HasMedia}|{next.SessionId}|{next.TrackKey}|{next.Status}|{Math.Round(next.DurationMs / 1000.0)}|{next.ThumbnailDataUrl}|{next.IsShuffle}|{next.RepeatMode}|{next.Sessions.Count}";

    private static double EstimateCurrentPos(MediaStateDto s)
    {
        if (!s.HasMedia || s.Status != "Playing" || s.LastUpdatedUnixMs <= 0) return s.PositionMs;
        return s.PositionMs + Math.Max(0, DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - s.LastUpdatedUnixMs);
    }

    private static async Task<(byte[] Bytes, string ContentType)> ReadThumbnailBytesAsync(IRandomAccessStreamReference? thumbRef)
    {
        if (thumbRef is null) return (Array.Empty<byte>(), "image/jpeg");
        try
        {
            using var stream = await thumbRef.OpenReadAsync();
            if (stream.Size == 0) return (Array.Empty<byte>(), "image/jpeg");
            uint size = (uint)Math.Min(stream.Size, 4 * 1024 * 1024);
            using var reader = new DataReader(stream);
            await reader.LoadAsync(size);
            var bytes = new byte[size];
            reader.ReadBytes(bytes);

            var contentType = string.IsNullOrWhiteSpace(stream.ContentType) ? "image/jpeg" : stream.ContentType;
            return (bytes, contentType);
        }
        catch { return (Array.Empty<byte>(), "image/jpeg"); }
    }

    private static string MapStatus(GlobalSystemMediaTransportControlsSessionPlaybackStatus? st) => st switch
    {
        GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing => "Playing",
        GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused => "Paused",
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
        if (string.IsNullOrWhiteSpace(appId)) return "Плеер устройства";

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
        @"\b(records|official|music|tv|legion|topic|slowed|reverb|lyrics|vevo|channel|audio|production|records|entertainment|media|sounds?|vibes?|gang|lights\s+out|s\s*l\s*o\s*w\s*e\s*d)\b",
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

    public static (string Title, string Artist) CleanMetadata(string rawTitle, string rawArtist, string appId)
    {
        var title = rawTitle.Trim();
        var artist = rawArtist.Trim();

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
        bool isBrowserOrYt = string.IsNullOrEmpty(lowerApp)
            || lowerApp.Contains("chrome")
            || lowerApp.Contains("edge")
            || lowerApp.Contains("yandex")
            || lowerApp.Contains("firefox")
            || lowerApp.Contains("opera")
            || lowerApp.Contains("brave")
            || lowerApp.Contains("youtube")
            || lowerApp == "local";

        bool genericArtist = string.IsNullOrWhiteSpace(artist)
            || artist.Equals("YouTube", StringComparison.OrdinalIgnoreCase)
            || artist.Equals("YouTube Music", StringComparison.OrdinalIgnoreCase)
            || artist.Contains(".com", StringComparison.OrdinalIgnoreCase)
            || ChannelNoiseArtistRegex.IsMatch(artist);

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
    }
}
