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

    private readonly HttpListener _listener = new();
    private readonly ConcurrentDictionary<string, string> _remoteStreams = new();
    private readonly ConcurrentQueue<object> _pendingBrowserCommands = new();
    private readonly CancellationTokenSource _cts = new();

    private byte[] _coverBytes = Array.Empty<byte>();
    private string _coverMime = "image/jpeg";
    private string _coverVersion = "";
    private readonly object _coverLock = new();

    public int Port { get; }
    public event Action<BrowserMediaUpdateDto>? BrowserMediaUpdated;

    public LocalAudioProxyServer()
    {
        Port = FindPreferredOrFreePort();
        _listener.Prefixes.Add($"http://127.0.0.1:{Port}/");
    }

    public void EnqueueBrowserCommand(string action, double? positionMs = null)
    {
        // Keep queue small so stale commands never pile up
        while (_pendingBrowserCommands.Count > 3)
            _pendingBrowserCommands.TryDequeue(out _);

        _pendingBrowserCommands.Enqueue(new { action, positionMs, ts = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() });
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
        lock (_coverLock)
        {
            _coverBytes = bytes;
            _coverMime = string.IsNullOrWhiteSpace(contentType) ? "image/jpeg" : contentType;
            _coverVersion = ver;
        }
        return $"http://127.0.0.1:{Port}/cover?v={ver}";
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

            if (path == "/api/browser/state" && req.HttpMethod == "POST")
            {
                using var reader = new StreamReader(req.InputStream, Encoding.UTF8);
                var body = await reader.ReadToEndAsync(ct);
                if (!string.IsNullOrWhiteSpace(body))
                {
                    try
                    {
                        var dto = JsonSerializer.Deserialize<BrowserMediaUpdateDto>(body, JsonOpts);
                        if (dto is not null)
                            BrowserMediaUpdated?.Invoke(dto);
                    }
                    catch { }
                }

                _pendingBrowserCommands.TryDequeue(out var nextCmd);
                await WriteJsonAsync(res, new { ok = true, command = nextCmd }, ct);
                return;
            }

            if (path == "/cover")
            {
                byte[] bytes;
                string mime;
                lock (_coverLock)
                {
                    bytes = _coverBytes;
                    mime = _coverMime;
                }
                if (bytes.Length == 0)
                {
                    res.StatusCode = 404;
                    res.Close();
                    return;
                }
                res.StatusCode = 200;
                res.ContentType = mime;
                res.AddHeader("Cache-Control", "public, max-age=3600");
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
