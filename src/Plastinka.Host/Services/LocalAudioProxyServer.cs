using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using Plastinka.Host.Models;

namespace Plastinka.Host.Services;

/// <summary>
/// Localhost HTTP proxy + Browser Extension Bridge (fixed port 47821 with fallback):
/// - Streams resolved yt-dlp audio URLs, cover art, and local video/image wallpapers
/// - Receives live millisecond playback state & official page lyrics from the Chrome/Yandex/Edge extension
/// - Piggybacks Play/Pause/Seek/Next/Prev commands right back into the browser tab!
/// </summary>
public sealed class LocalAudioProxyServer : IDisposable
{
    public const int PreferredPort = 47821;

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    private static readonly HttpClient Http = new(new HttpClientHandler { AllowAutoRedirect = true })
    {
        Timeout = TimeSpan.FromMinutes(30)
    };

    private sealed record PendingBrowserCommand(
        long Id,
        string Action,
        double? PositionMs,
        string TargetSite,
        int TargetTabId,
        long CreatedMonoMs,
        long Ts);

    private const int MaxCoverCacheEntries = 12;
    private const long CommandTtlMs = 2600;

    private readonly HttpListener _listener = new();
    private readonly ConcurrentDictionary<string, string> _remoteStreams = new();
    private readonly List<PendingBrowserCommand> _pendingBrowserCommands = new();
    private readonly Queue<long> _dequeuedCmdOrder = new();
    private readonly HashSet<long> _dequeuedCmdIds = new();
    private readonly object _cmdLock = new();
    private long _nextCmdId;
    private readonly CancellationTokenSource _cts = new();

    private readonly Dictionary<string, (byte[] Bytes, string Mime)> _coverCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Queue<string> _coverOrder = new();
    private readonly ConcurrentDictionary<string, string> _remoteCoverUrlCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, long> _remoteCoverFailUntil = new(StringComparer.OrdinalIgnoreCase);
    private string _latestCoverVer = "";
    private readonly object _coverLock = new();

    private static readonly HttpClient CoverHttp = new(new HttpClientHandler { AllowAutoRedirect = true })
    {
        Timeout = TimeSpan.FromSeconds(3.2)
    };

    public int Port { get; }
    public event Action<BrowserMediaUpdateDto>? BrowserMediaUpdated;
    public event Action? ShowSettingsRequested;

    public LocalAudioProxyServer()
    {
        Port = FindPreferredOrFreePort();
        _listener.Prefixes.Add($"http://127.0.0.1:{Port}/");
    }

    public long EnqueueBrowserCommand(string action, double? positionMs = null, string? targetSite = null, int targetTabId = 0)
    {
        long id = Interlocked.Increment(ref _nextCmdId);
        long nowMono = Environment.TickCount64;
        var cmd = new PendingBrowserCommand(
            id,
            action,
            positionMs,
            (targetSite ?? "").Trim(),
            targetTabId,
            nowMono,
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

        lock (_cmdLock)
        {
            PruneExpiredLocked(nowMono);
            while (_pendingBrowserCommands.Count >= 4)
                _pendingBrowserCommands.RemoveAt(0);
            _pendingBrowserCommands.Add(cmd);
        }
        return id;
    }

    public bool WasCommandDequeued(long cmdId)
    {
        if (cmdId <= 0) return false;
        lock (_cmdLock)
        {
            return _dequeuedCmdIds.Contains(cmdId);
        }
    }

    public bool CancelPendingCommand(long cmdId)
    {
        if (cmdId <= 0) return false;
        lock (_cmdLock)
        {
            int idx = _pendingBrowserCommands.FindIndex(c => c.Id == cmdId);
            if (idx >= 0)
            {
                _pendingBrowserCommands.RemoveAt(idx);
                return true;
            }
            return false;
        }
    }

    public void ClearPendingBrowserCommands()
    {
        lock (_cmdLock)
        {
            _pendingBrowserCommands.Clear();
        }
    }

    private object? TryDequeueCommandFor(BrowserMediaUpdateDto? dto)
    {
        long nowMono = Environment.TickCount64;
        string site = dto?.Site ?? "";
        int tabId = dto?.TabId ?? 0;

        lock (_cmdLock)
        {
            PruneExpiredLocked(nowMono);
            if (_pendingBrowserCommands.Count == 0) return null;

            int matchIdx = -1;
            for (int i = 0; i < _pendingBrowserCommands.Count; i++)
            {
                var c = _pendingBrowserCommands[i];
                bool tabOk = c.TargetTabId <= 0 || tabId <= 0 || c.TargetTabId == tabId;
                bool siteOk = string.IsNullOrEmpty(c.TargetSite) || string.IsNullOrEmpty(site) ||
                    string.Equals(c.TargetSite, site, StringComparison.OrdinalIgnoreCase);
                if (tabOk && siteOk)
                {
                    matchIdx = i;
                    break;
                }
            }

            if (matchIdx < 0) return null;

            var chosen = _pendingBrowserCommands[matchIdx];
            _pendingBrowserCommands.RemoveAt(matchIdx);
            _dequeuedCmdIds.Add(chosen.Id);
            _dequeuedCmdOrder.Enqueue(chosen.Id);
            while (_dequeuedCmdOrder.Count > 48)
                _dequeuedCmdIds.Remove(_dequeuedCmdOrder.Dequeue());

            return new { id = chosen.Id, action = chosen.Action, positionMs = chosen.PositionMs, ts = chosen.Ts };
        }
    }

    private void PruneExpiredLocked(long nowMono)
    {
        for (int i = _pendingBrowserCommands.Count - 1; i >= 0; i--)
        {
            if (nowMono - _pendingBrowserCommands[i].CreatedMonoMs > CommandTtlMs)
                _pendingBrowserCommands.RemoveAt(i);
        }
    }

    public void Start()
    {
        _listener.Start();
        _ = Task.Run(() => AcceptLoopAsync(_cts.Token));
    }

    public string SetActiveCover(byte[] bytes, string contentType)
    {
        if (bytes.Length == 0) return "";
        var hash = System.Security.Cryptography.SHA256.HashData(bytes);
        var ver = Convert.ToHexString(hash)[..12].ToLowerInvariant();
        var mime = string.IsNullOrWhiteSpace(contentType) ? "image/jpeg" : contentType;
        lock (_coverLock)
        {
            if (!_coverCache.ContainsKey(ver))
            {
                _coverCache[ver] = (bytes, mime);
                _coverOrder.Enqueue(ver);
                while (_coverOrder.Count > MaxCoverCacheEntries)
                {
                    var oldest = _coverOrder.Dequeue();
                    if (!string.Equals(oldest, ver, StringComparison.OrdinalIgnoreCase))
                        _coverCache.Remove(oldest);
                }
            }
            _latestCoverVer = ver;
        }
        return $"http://127.0.0.1:{Port}/cover?v={ver}";
    }

    public async Task<string?> FetchAndCacheRemoteCoverAsync(string url, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(url) || !url.StartsWith("http", StringComparison.OrdinalIgnoreCase))
            return null;
        if (url.StartsWith($"http://127.0.0.1:{Port}/", StringComparison.OrdinalIgnoreCase))
            return url;

        if (_remoteCoverUrlCache.TryGetValue(url, out var cachedLocal))
        {
            var idx = cachedLocal.IndexOf("v=", StringComparison.OrdinalIgnoreCase);
            var ver = idx >= 0 ? cachedLocal[(idx + 2)..] : "";
            lock (_coverLock)
            {
                if (!string.IsNullOrEmpty(ver) && _coverCache.ContainsKey(ver))
                    return cachedLocal;
            }
        }

        long nowMono = Environment.TickCount64;
        if (_remoteCoverFailUntil.TryGetValue(url, out var failUntil) && nowMono < failUntil)
            return null;

        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
            using var resp = await CoverHttp.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, ct).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                _remoteCoverFailUntil[url] = nowMono + 120_000;
                return null;
            }
            var bytes = await resp.Content.ReadAsByteArrayAsync(ct).ConfigureAwait(false);
            if (bytes.Length < 128 || bytes.Length > 5 * 1024 * 1024)
            {
                _remoteCoverFailUntil[url] = nowMono + 120_000;
                return null;
            }
            var mime = resp.Content.Headers.ContentType?.MediaType;
            if (string.IsNullOrWhiteSpace(mime) || mime == "application/octet-stream")
                mime = SniffImageMime(bytes);
            var localUrl = SetActiveCover(bytes, mime);
            if (_remoteCoverUrlCache.Count > 48) _remoteCoverUrlCache.Clear();
            _remoteCoverUrlCache[url] = localUrl;
            _remoteCoverFailUntil.TryRemove(url, out _);
            return localUrl;
        }
        catch
        {
            _remoteCoverFailUntil[url] = nowMono + 120_000;
            return null;
        }
    }

    public async Task<string?> LookupItunesCoverAsync(string title, string artist, string album, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(title)) return null;
        var cleanArtist = System.Text.RegularExpressions.Regex.Replace(artist ?? "", @"[\p{So}\p{Cs}]+", " ").Trim();
        var cleanTitle = System.Text.RegularExpressions.Regex.Replace(title, @"[\p{So}\p{Cs}]+", " ").Trim();
        var cacheKey = $"itunes:{cleanArtist.ToLowerInvariant()}|{cleanTitle.ToLowerInvariant()}";

        if (_remoteCoverUrlCache.TryGetValue(cacheKey, out var cachedLocal))
        {
            var idx = cachedLocal.IndexOf("v=", StringComparison.OrdinalIgnoreCase);
            var ver = idx >= 0 ? cachedLocal[(idx + 2)..] : "";
            lock (_coverLock)
            {
                if (!string.IsNullOrEmpty(ver) && _coverCache.ContainsKey(ver))
                    return cachedLocal;
            }
        }

        long nowMono = Environment.TickCount64;
        if (_remoteCoverFailUntil.TryGetValue(cacheKey, out var failUntil) && nowMono < failUntil)
            return null;

        try
        {
            var query = string.IsNullOrWhiteSpace(cleanArtist) ? cleanTitle : $"{cleanArtist} {cleanTitle}";
            var apiUrl = $"https://itunes.apple.com/search?term={Uri.EscapeDataString(query)}&entity=song&limit=5";
            using var req = new HttpRequestMessage(HttpMethod.Get, apiUrl);
            req.Headers.TryAddWithoutValidation("User-Agent", "Mozilla/5.0");
            using var resp = await CoverHttp.SendAsync(req, ct).ConfigureAwait(false);
            if (!resp.IsSuccessStatusCode)
            {
                _remoteCoverFailUntil[cacheKey] = nowMono + 180_000;
                return null;
            }
            var json = await resp.Content.ReadAsStringAsync(ct).ConfigureAwait(false);
            using var doc = JsonDocument.Parse(json);
            if (!doc.RootElement.TryGetProperty("results", out var results) || results.ValueKind != JsonValueKind.Array)
            {
                _remoteCoverFailUntil[cacheKey] = nowMono + 180_000;
                return null;
            }

            string bestArt = "";
            int bestScore = -1;
            var lowTitle = cleanTitle.ToLowerInvariant();
            var lowArtist = cleanArtist.ToLowerInvariant();
            var lowAlbum = (album ?? "").Trim().ToLowerInvariant();
            foreach (var item in results.EnumerateArray())
            {
                var art = item.TryGetProperty("artworkUrl100", out var ap) ? ap.GetString() ?? "" : "";
                if (string.IsNullOrWhiteSpace(art)) continue;
                var rt = (item.TryGetProperty("trackName", out var tp) ? tp.GetString() ?? "" : "").ToLowerInvariant();
                var ra = (item.TryGetProperty("artistName", out var arp) ? arp.GetString() ?? "" : "").ToLowerInvariant();
                var ral = (item.TryGetProperty("collectionName", out var cp) ? cp.GetString() ?? "" : "").ToLowerInvariant();

                int score = 0;
                if (rt == lowTitle) score += 6;
                else if (rt.Contains(lowTitle) || lowTitle.Contains(rt)) score += 3;
                if (!string.IsNullOrEmpty(lowArtist))
                {
                    if (ra == lowArtist) score += 6;
                    else if (ra.Contains(lowArtist) || lowArtist.Contains(ra)) score += 3;
                    else if (lowArtist.Split(',', '&').Any(p => p.Trim().Length >= 2 && ra.Contains(p.Trim()))) score += 2;
                }
                if (!string.IsNullOrEmpty(lowAlbum) && (ral == lowAlbum || ral.Contains(lowAlbum))) score += 2;

                if (score > bestScore)
                {
                    bestScore = score;
                    bestArt = art;
                }
            }

            if (string.IsNullOrEmpty(bestArt) || bestScore < (string.IsNullOrEmpty(lowArtist) ? 3 : 4))
            {
                _remoteCoverFailUntil[cacheKey] = nowMono + 180_000;
                return null;
            }

            var hdArt = bestArt.Replace("100x100bb", "600x600bb").Replace("100x100", "600x600");
            var localUrl = await FetchAndCacheRemoteCoverAsync(hdArt, ct).ConfigureAwait(false)
                ?? await FetchAndCacheRemoteCoverAsync(bestArt, ct).ConfigureAwait(false);
            if (!string.IsNullOrEmpty(localUrl))
            {
                _remoteCoverUrlCache[cacheKey] = localUrl;
                return localUrl;
            }
            _remoteCoverFailUntil[cacheKey] = nowMono + 180_000;
            return null;
        }
        catch
        {
            _remoteCoverFailUntil[cacheKey] = nowMono + 180_000;
            return null;
        }
    }

    public static string SniffImageMime(byte[] bytes)
    {
        if (bytes.Length >= 8 && bytes[0] == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47)
            return "image/png";
        if (bytes.Length >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF)
            return "image/jpeg";
        if (bytes.Length >= 12 && bytes[0] == 'R' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == 'F'
            && bytes[8] == 'W' && bytes[9] == 'E' && bytes[10] == 'B' && bytes[11] == 'P')
            return "image/webp";
        if (bytes.Length >= 4 && bytes[0] == 'G' && bytes[1] == 'I' && bytes[2] == 'F' && bytes[3] == '8')
            return "image/gif";
        if (bytes.Length >= 2 && bytes[0] == 'B' && bytes[1] == 'M')
            return "image/bmp";
        return "image/jpeg";
    }

    public string RegisterRemoteStream(string remoteUrl)
    {
        var token = Guid.NewGuid().ToString("N")[..12];
        _remoteStreams[token] = remoteUrl;
        return token;
    }

    public string GetRemoteStreamUrl(string token) => $"http://127.0.0.1:{Port}/stream?id={token}";

    public string GetLocalFileUrl(string localPath) =>
        $"http://127.0.0.1:{Port}/file?path={Uri.EscapeDataString(localPath)}";

    private async Task AcceptLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            HttpListenerContext ctx;
            try
            {
                ctx = await _listener.GetContextAsync();
            }
            catch
            {
                break;
            }
            _ = Task.Run(() => HandleRequestAsync(ctx, ct), ct);
        }
    }

    private async Task HandleRequestAsync(HttpListenerContext ctx, CancellationToken ct)
    {
        var req = ctx.Request;
        var res = ctx.Response;
        res.AddHeader("Access-Control-Allow-Origin", "*");
        res.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
        res.AddHeader("Access-Control-Allow-Headers", "Range, Content-Type");
        res.AddHeader("Access-Control-Allow-Private-Network", "true");
        res.AddHeader("Access-Control-Expose-Headers", "Content-Range, Accept-Ranges, Content-Length");

        if (req.HttpMethod == "OPTIONS")
        {
            res.StatusCode = 204;
            res.Close();
            return;
        }

        try
        {
            var path = req.Url?.AbsolutePath ?? "";

            if (path == "/api/ping")
            {
                await WriteJsonAsync(res, new { ok = true, port = Port }, ct);
                return;
            }

            if (path == "/api/show-settings" && req.HttpMethod == "POST")
            {
                try { ShowSettingsRequested?.Invoke(); } catch { }
                await WriteJsonAsync(res, new { ok = true }, ct);
                return;
            }

            if (path == "/api/browser/state" && req.HttpMethod == "POST")
            {
                using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                var body = await reader.ReadToEndAsync(ct);
                BrowserMediaUpdateDto? dto = null;
                if (!string.IsNullOrWhiteSpace(body))
                {
                    try
                    {
                        dto = JsonSerializer.Deserialize<BrowserMediaUpdateDto>(body, JsonOpts);
                        if (dto is not null)
                            BrowserMediaUpdated?.Invoke(dto);
                    }
                    catch { }
                }

                var nextCmd = TryDequeueCommandFor(dto);
                await WriteJsonAsync(res, new { ok = true, command = nextCmd }, ct);
                return;
            }

            if (path == "/cover")
            {
                var reqVer = req.QueryString["v"] ?? "";
                byte[] bytes = Array.Empty<byte>();
                string mime = "image/jpeg";
                bool exactVersionHit = false;
                lock (_coverLock)
                {
                    if (!string.IsNullOrEmpty(reqVer) && _coverCache.TryGetValue(reqVer, out var hit))
                    {
                        bytes = hit.Bytes;
                        mime = hit.Mime;
                        exactVersionHit = true;
                    }
                    else if (string.IsNullOrEmpty(reqVer) && !string.IsNullOrEmpty(_latestCoverVer) &&
                        _coverCache.TryGetValue(_latestCoverVer, out var latest))
                    {
                        bytes = latest.Bytes;
                        mime = latest.Mime;
                    }
                }
                if (bytes.Length == 0)
                {
                    res.StatusCode = 404;
                    res.AddHeader("Cache-Control", "no-store");
                    res.Close();
                    return;
                }
                res.StatusCode = 200;
                res.ContentType = mime;
                res.AddHeader("Cache-Control", exactVersionHit ? "public, max-age=3600, immutable" : "no-store");
                res.ContentLength64 = bytes.Length;
                await res.OutputStream.WriteAsync(bytes, ct);
                res.Close();
                return;
            }

            if (path == "/stream")
            {
                var id = req.QueryString["id"] ?? "";
                if (!_remoteStreams.TryGetValue(id, out var remoteUrl))
                {
                    res.StatusCode = 404;
                    res.Close();
                    return;
                }
                await ProxyRemoteAsync(req, res, remoteUrl, ct);
                return;
            }

            if (path == "/file")
            {
                var localPath = req.QueryString["path"] ?? "";
                if (string.IsNullOrWhiteSpace(localPath) || !File.Exists(localPath))
                {
                    res.StatusCode = 404;
                    res.Close();
                    return;
                }
                await ServeLocalFileAsync(req, res, localPath, ct);
                return;
            }

            res.StatusCode = 404;
            res.Close();
        }
        catch
        {
            try { res.Abort(); } catch { }
        }
    }

    private static async Task ProxyRemoteAsync(HttpListenerRequest req, HttpListenerResponse res, string remoteUrl, CancellationToken ct)
    {
        using var outReq = new HttpRequestMessage(HttpMethod.Get, remoteUrl);
        outReq.Headers.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36");
        if (!string.IsNullOrEmpty(req.Headers["Range"]))
            outReq.Headers.TryAddWithoutValidation("Range", req.Headers["Range"]);

        using var upstream = await Http.SendAsync(outReq, HttpCompletionOption.ResponseHeadersRead, ct);
        res.StatusCode = (int)upstream.StatusCode;
        res.ContentType = upstream.Content.Headers.ContentType?.ToString() ?? "audio/mp4";
        res.AddHeader("Accept-Ranges", "bytes");

        if (upstream.Content.Headers.ContentLength.HasValue)
            res.ContentLength64 = upstream.Content.Headers.ContentLength.Value;
        if (upstream.Content.Headers.ContentRange is not null)
            res.AddHeader("Content-Range", upstream.Content.Headers.ContentRange.ToString());

        await using var stream = await upstream.Content.ReadAsStreamAsync(ct);
        await stream.CopyToAsync(res.OutputStream, ct);
        res.Close();
    }

    private static async Task ServeLocalFileAsync(HttpListenerRequest req, HttpListenerResponse res, string localPath, CancellationToken ct)
    {
        var fi = new FileInfo(localPath);
        long total = fi.Length;
        long start = 0;
        long end = total - 1;

        res.ContentType = GuessMimeType(fi.Extension);
        res.AddHeader("Accept-Ranges", "bytes");

        var rangeHeader = req.Headers["Range"];
        if (!string.IsNullOrEmpty(rangeHeader) && rangeHeader.StartsWith("bytes="))
        {
            var parts = rangeHeader["bytes=".Length..].Split('-');
            if (long.TryParse(parts[0], out var parsedStart)) start = parsedStart;
            if (parts.Length > 1 && long.TryParse(parts[1], out var parsedEnd)) end = parsedEnd;
            end = Math.Min(end, total - 1);

            res.StatusCode = 206;
            res.AddHeader("Content-Range", $"bytes {start}-{end}/{total}");
        }
        else
        {
            res.StatusCode = 200;
        }

        long length = end - start + 1;
        res.ContentLength64 = length;

        await using var fs = new FileStream(localPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        fs.Seek(start, SeekOrigin.Begin);

        var buffer = new byte[64 * 1024];
        long remaining = length;
        while (remaining > 0 && !ct.IsCancellationRequested)
        {
            int toRead = (int)Math.Min(buffer.Length, remaining);
            int read = await fs.ReadAsync(buffer.AsMemory(0, toRead), ct);
            if (read <= 0) break;
            await res.OutputStream.WriteAsync(buffer.AsMemory(0, read), ct);
            remaining -= read;
        }
        res.Close();
    }

    private static string GuessMimeType(string ext) => ext.ToLowerInvariant() switch
    {
        ".mp3" => "audio/mpeg",
        ".flac" => "audio/flac",
        ".wav" => "audio/wav",
        ".ogg" => "audio/ogg",
        ".m4a" => "audio/mp4",
        ".mp4" => "video/mp4",
        ".webm" => "video/webm",
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".webp" => "image/webp",
        ".gif" => "image/gif",
        _ => "application/octet-stream"
    };

    private static async Task WriteJsonAsync(HttpListenerResponse res, object data, CancellationToken ct)
    {
        var bytes = JsonSerializer.SerializeToUtf8Bytes(data, JsonOpts);
        res.StatusCode = 200;
        res.ContentType = "application/json; charset=utf-8";
        res.ContentLength64 = bytes.Length;
        await res.OutputStream.WriteAsync(bytes, ct);
        res.Close();
    }

    private static int FindPreferredOrFreePort()
    {
        for (int p = PreferredPort; p <= PreferredPort + 4; p++)
        {
            try
            {
                using var probe = new TcpListener(IPAddress.Loopback, p);
                probe.Start();
                return p;
            }
            catch { }
        }

        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        return ((IPEndPoint)listener.LocalEndpoint).Port;
    }

    public void Dispose()
    {
        _cts.Cancel();
        try { _listener.Stop(); _listener.Close(); } catch { }
        _cts.Dispose();
    }
}
