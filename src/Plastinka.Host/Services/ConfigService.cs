using System.Text.Json;
using Plastinka.Host.Models;

namespace Plastinka.Host.Services;

public sealed class ConfigService : IDisposable
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true
    };

    private readonly string _configDir;
    private readonly string _configPath;
    private readonly object _gate = new();
    private readonly System.Threading.Timer _saveTimer;
    private bool _dirty;
    private bool _disposed;

    public AppConfig Current { get; private set; }
    public string DataDirectory => _configDir;

    public ConfigService()
    {
        _configDir = AppPaths.DataDir;
        Directory.CreateDirectory(_configDir);
        _configPath = AppPaths.ConfigPath;
        _saveTimer = new System.Threading.Timer(_ => FlushPendingSave(), null, Timeout.Infinite, Timeout.Infinite);
        Current = Load();
    }

    private AppConfig Load()
    {
        try
        {
            if (File.Exists(_configPath))
            {
                var json = File.ReadAllText(_configPath);
                var loaded = JsonSerializer.Deserialize<AppConfig>(json, JsonOpts);
                if (loaded is not null)
                {
                    int removed = loaded.PinnedTracks.RemoveAll(t => t.Id.StartsWith("default-", StringComparison.OrdinalIgnoreCase));
                    foreach (var r in loaded.RecentTracks)
                    {
                        if (r.ArtworkUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase))
                            r.ArtworkUrl = "";
                    }
                    if (removed > 0) Save(loaded);
                    return loaded;
                }
            }
        }
        catch { }

        var fresh = new AppConfig();
        Save(fresh);
        return fresh;
    }

    public void Save(AppConfig? updated = null)
    {
        lock (_gate)
        {
            if (updated is not null)
                Current = updated;
            _dirty = false;
            if (!_disposed)
            {
                try { _saveTimer.Change(Timeout.Infinite, Timeout.Infinite); } catch { }
            }
            WriteCurrentLocked();
        }
    }

    public void SaveDebounced(AppConfig? updated = null, int delayMs = 320)
    {
        lock (_gate)
        {
            if (updated is not null)
                Current = updated;
            _dirty = true;
            if (!_disposed)
            {
                try { _saveTimer.Change(Math.Max(50, delayMs), Timeout.Infinite); } catch { }
            }
        }
    }

    public void FlushPendingSave()
    {
        lock (_gate)
        {
            if (!_dirty) return;
            _dirty = false;
            WriteCurrentLocked();
        }
    }

    private void WriteCurrentLocked()
    {
        try
        {
            var json = JsonSerializer.Serialize(Current, JsonOpts);
            File.WriteAllText(_configPath, json);
        }
        catch { }
    }

    public void Dispose()
    {
        lock (_gate)
        {
            if (_disposed) return;
            _disposed = true;
            try { _saveTimer.Change(Timeout.Infinite, Timeout.Infinite); } catch { }
            if (_dirty)
            {
                _dirty = false;
                WriteCurrentLocked();
            }
            try { _saveTimer.Dispose(); } catch { }
        }
    }

    public void RecordRecentTrack(string title, string artist, string artworkUrl, double durationSec, string appName)
    {
        if (string.IsNullOrWhiteSpace(title)) return;

        lock (_gate)
        {
            var normalizedKey = $"{artist.Trim().ToLowerInvariant()}::{title.Trim().ToLowerInvariant()}";
            Current.RecentTracks.RemoveAll(t =>
                $"{t.Artist.Trim().ToLowerInvariant()}::{t.Title.Trim().ToLowerInvariant()}" == normalizedKey);

            var query = string.IsNullOrWhiteSpace(artist) ? title : $"{artist} {title}";
            var lowerApp = appName.ToLowerInvariant();
            var source = lowerApp.Contains("spotify") ? "spotify"
                : lowerApp.Contains("yandex") || lowerApp.Contains("яндекс") ? "yandex"
                : "ytmusic";

            var encodedQuery = Uri.EscapeDataString(query);
            var url = source switch
            {
                "spotify" => $"https://open.spotify.com/search/{encodedQuery}",
                "yandex" => $"https://music.yandex.ru/search?text={encodedQuery}",
                _ => $"https://music.youtube.com/search?q={encodedQuery}"
            };

            var safeArtwork = artworkUrl.StartsWith("data:", StringComparison.OrdinalIgnoreCase) ? "" : artworkUrl;

            Current.RecentTracks.Insert(0, new QuickTrackItem
            {
                Id = "recent-" + Math.Abs(normalizedKey.GetHashCode()).ToString("x"),
                Title = title.Trim(),
                Artist = artist.Trim(),
                Query = query,
                Url = url,
                ArtworkUrl = safeArtwork,
                Source = source,
                DurationSec = durationSec
            });

            if (Current.RecentTracks.Count > 24)
                Current.RecentTracks.RemoveRange(24, Current.RecentTracks.Count - 24);

            SaveDebounced(delayMs: 450);
        }
    }
}
