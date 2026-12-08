using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Plastinka.Host.Models;

namespace Plastinka.Host.Services;

/// <summary>
/// Manages the local ONNX MMS-300M-1130 Forced Aligner microservice inside `.plastinka\aligner\`:
/// - Auto-starts hidden Python HTTP server on demand, cleanly kills it on app exit
/// - Permanently caches AI-aligned word-by-word JSON (`v19_ai_<hash>.json`) for 0ms instant future plays
/// - Uses exact browser `videoId` for YouTube/YT Music, or WASAPI acoustic offset lock for Spotify/Yandex
/// </summary>
public sealed class AiLyricsAlignerService : IDisposable
{
    private const int AlignerPort = 47829;
    private const int RequiredServerVersion = 7;
    private static readonly HttpClient Http = new(new SocketsHttpHandler
    {
        PooledConnectionLifetime = TimeSpan.FromMinutes(2),
        PooledConnectionIdleTimeout = TimeSpan.FromSeconds(15),
    })
    {
        Timeout = TimeSpan.FromSeconds(240)
    };
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    private readonly string _alignerDir;
    private readonly string _pythonExe;
    private readonly string _scriptPath;
    private readonly string _modelDir;
    private readonly string _tmpDir;
    private readonly string _cacheDir;
    private readonly SemaphoreSlim _startLock = new(1, 1);

    private Process? _serverProc;
    private volatile bool _disposed;

    public AiLyricsAlignerService(string dataDir)
    {
        _alignerDir = Path.Combine(dataDir, "aligner");
        _pythonExe = Path.Combine(_alignerDir, "venv", "Scripts", "python.exe");
        _scriptPath = Path.Combine(_alignerDir, "align_server.py");
        _modelDir = Path.Combine(_alignerDir, "models");
        _tmpDir = Path.Combine(_alignerDir, "tmp");
        _cacheDir = Path.Combine(dataDir, "lyrics_cache");
        Directory.CreateDirectory(_cacheDir);
        EnsureScriptExtracted();
    }

    public bool IsAvailable =>
        File.Exists(_pythonExe) &&
        File.Exists(_scriptPath) &&
        File.Exists(Path.Combine(_modelDir, "model.q8.onnx"));

    private void EnsureScriptExtracted()
    {
        try
        {
            var asm = typeof(AiLyricsAlignerService).Assembly;
            using var stream = asm.GetManifestResourceStream("Plastinka.Host.Scripts.align_server.py");
            if (stream is null) return;
            Directory.CreateDirectory(_alignerDir);
            using var reader = new StreamReader(stream, Encoding.UTF8);
            var embedded = reader.ReadToEnd();
            if (!File.Exists(_scriptPath) || File.ReadAllText(_scriptPath, Encoding.UTF8) != embedded)
                File.WriteAllText(_scriptPath, embedded, Encoding.UTF8);
        }
        catch { }
    }

    public LyricsPayloadDto? TryGetCachedAligned(string trackKey, string videoId = "")
    {
        if (string.IsNullOrWhiteSpace(trackKey)) return null;
        try
        {
            var file = GetCachePath(trackKey, videoId);
            if (!File.Exists(file)) return null;
            var cached = JsonSerializer.Deserialize<LyricsPayloadDto>(File.ReadAllText(file, Encoding.UTF8), JsonOpts);
            if (cached is { Found: true, Synced: true, HasWordTiming: true, Lines.Count: >= 3 })
            {
                cached.TrackKey = trackKey;
                return cached;
            }
        }
        catch { }
        return null;
    }

    public void InvalidateCache(string trackKey, string videoId = "")
    {
        try
        {
            var file = GetCachePath(trackKey, videoId);
            if (File.Exists(file)) File.Delete(file);
            if (!string.IsNullOrWhiteSpace(videoId))
            {
                var baseFile = GetCachePath(trackKey, "");
                if (File.Exists(baseFile)) File.Delete(baseFile);
            }
        }
        catch { }
    }

    public async Task<LyricsPayloadDto?> AlignAsync(
        string trackKey,
        string title,
        string artist,
        string videoId,
        double durationSec,
        double currentPosMs,
        LyricsPayloadDto baseLyrics,
        string? liveWavPath,
        double liveClipStartPosMs,
        string deviceMode,
        Action<LyricsPayloadDto>? onPartialResult,
        Action<object>? onProgress,
        CancellationToken ct)
    {
        if (_disposed || !IsAvailable) return null;
        if (!baseLyrics.Found) return null;
        if (baseLyrics.Synced && baseLyrics.HasWordTiming) return baseLyrics;

        if (!await EnsureServerRunningAsync(ct))
        {
            try { onProgress?.Invoke(new { trackKey, stage = "error", progress = 0.0, error = "Сервер ИИ не запустился" }); } catch { }
            return null;
        }

        for (int attempt = 0; attempt < 2; attempt++)
        {
            try
            {
                var payload = new
                {
                    trackKey,
                    title,
                    artist,
                    videoId = videoId ?? "",
                    durationSec,
                    currentPosMs = Math.Max(0, currentPosMs),
                    sentAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    synced = baseLyrics.Synced && baseLyrics.Lines.Count >= 3,
                    lines = baseLyrics.Lines,
                    plainLyrics = baseLyrics.PlainLyrics ?? "",
                    liveWavPath = liveWavPath ?? "",
                    liveClipStartPosMs,
                    device = string.IsNullOrWhiteSpace(deviceMode) ? "gpu" : deviceMode,
                    allowSearch = true
                };

                var json = JsonSerializer.Serialize(payload, JsonOpts);
                using var reqMsg = new HttpRequestMessage(HttpMethod.Post, $"http://127.0.0.1:{AlignerPort}/align_stream")
                {
                    Content = new StringContent(json, Encoding.UTF8, "application/json")
                };
                reqMsg.Headers.ConnectionClose = true;
                using var resp = await Http.SendAsync(reqMsg, HttpCompletionOption.ResponseHeadersRead, ct);
                if (!resp.IsSuccessStatusCode)
                {
                    if (attempt == 0 && !ct.IsCancellationRequested)
                    {
                        await RestartServerAsync(ct);
                        continue;
                    }
                    try { onProgress?.Invoke(new { trackKey, stage = "error", progress = 0.0, error = $"HTTP {(int)resp.StatusCode}" }); } catch { }
                    return null;
                }

                await using var stream = await resp.Content.ReadAsStreamAsync(ct);
                using var reader = new StreamReader(stream, Encoding.UTF8);

                LyricsPayloadDto? finalResult = null;
                while (!ct.IsCancellationRequested)
                {
                    var line = await reader.ReadLineAsync(ct);
                    if (line is null) break;
                    if (string.IsNullOrWhiteSpace(line)) continue;

                    using var doc = JsonDocument.Parse(line);
                    var root = doc.RootElement;
                    bool ok = root.TryGetProperty("ok", out var okP) && okP.GetBoolean();
                    if (!ok)
                    {
                        string errMsg = root.TryGetProperty("error", out var errP) && errP.ValueKind == JsonValueKind.String
                            ? errP.GetString() ?? "error"
                            : "error";
                        if (!string.Equals(errMsg, "Cancelled", StringComparison.OrdinalIgnoreCase))
                        {
                            try { onProgress?.Invoke(new { trackKey, stage = "error", progress = 0.0, error = errMsg }); } catch { }
                        }
                        continue;
                    }

                    string stage = root.TryGetProperty("stage", out var stP) && stP.ValueKind == JsonValueKind.String
                        ? stP.GetString() ?? "aligning"
                        : "aligning";
                    double progress = root.TryGetProperty("progress", out var prP) && prP.ValueKind == JsonValueKind.Number
                        ? prP.GetDouble() : 0.0;
                    int blocksDone = root.TryGetProperty("blocksDone", out var bdP) && bdP.ValueKind == JsonValueKind.Number
                        ? bdP.GetInt32() : 0;
                    int blocksTotal = root.TryGetProperty("blocksTotal", out var btP) && btP.ValueKind == JsonValueKind.Number
                        ? btP.GetInt32() : 0;
                    int startBlock = root.TryGetProperty("startBlock", out var sbP) && sbP.ValueKind == JsonValueKind.Number
                        ? sbP.GetInt32() : 0;
                    double dlSec = root.TryGetProperty("dlSec", out var dlP) && dlP.ValueKind == JsonValueKind.Number
                        ? dlP.GetDouble() : 0.0;
                    double hpssSec = root.TryGetProperty("hpssSec", out var hpP) && hpP.ValueKind == JsonValueKind.Number
                        ? hpP.GetDouble() : 0.0;
                    double mmsSec = root.TryGetProperty("mmsSec", out var mmP) && mmP.ValueKind == JsonValueKind.Number
                        ? mmP.GetDouble() : 0.0;
                    double elapsedSec = root.TryGetProperty("elapsedSec", out var elP) && elP.ValueKind == JsonValueKind.Number
                        ? elP.GetDouble() : 0.0;
                    double offsetAppliedMs = root.TryGetProperty("offsetAppliedMs", out var oaP) && oaP.ValueKind == JsonValueKind.Number
                        ? oaP.GetDouble() : 0.0;
                    double offsetCorr = root.TryGetProperty("offsetCorr", out var ocP) && ocP.ValueKind == JsonValueKind.Number
                        ? ocP.GetDouble() : 0.0;
                    double avgConf = root.TryGetProperty("avgConfidence", out var acP) && acP.ValueKind == JsonValueKind.Number
                        ? acP.GetDouble() : 0.0;
                    string devLbl = root.TryGetProperty("deviceLabel", out var devP) && devP.ValueKind == JsonValueKind.String
                        ? devP.GetString() ?? ""
                        : "";

                    try
                    {
                        onProgress?.Invoke(new
                        {
                            trackKey,
                            stage,
                            progress,
                            blocksDone,
                            blocksTotal,
                            startBlock,
                            dlSec,
                            hpssSec,
                            mmsSec,
                            elapsedSec,
                            offsetAppliedMs,
                            offsetCorr,
                            avgConfidence = avgConf,
                            deviceLabel = devLbl
                        });
                    }
                    catch { }

                    if (root.TryGetProperty("statusOnly", out var soP) && soP.ValueKind == JsonValueKind.True)
                        continue;
                    if (!root.TryGetProperty("lines", out var linesEl) || linesEl.ValueKind != JsonValueKind.Array)
                        continue;

                    var alignedLines = JsonSerializer.Deserialize<List<LyricsLineDto>>(linesEl.GetRawText(), JsonOpts);
                    if (alignedLines is null || alignedLines.Count < 3)
                        continue;

                    bool isPartial = root.TryGetProperty("partial", out var partP) && partP.GetBoolean();
                    bool usedGpu = devLbl.StartsWith("GPU", StringComparison.OrdinalIgnoreCase);
                    string aiTag = usedGpu ? "AI GPU + Vocal" : "AI + Vocal";
                    var dto = new LyricsPayloadDto
                    {
                        TrackKey = trackKey,
                        Found = true,
                        Synced = true,
                        HasWordTiming = !isPartial,
                        Source = isPartial
                            ? $"{aiTag} (updating...)"
                            : $"{aiTag} (word-sync)",
                        Lines = alignedLines,
                        PlainLyrics = string.Join("\n", alignedLines.Select(l => l.Text))
                    };

                    if (isPartial)
                    {
                        try { onPartialResult?.Invoke(dto); } catch { }
                    }
                    else
                    {
                        finalResult = dto;
                    }
                }

                if (finalResult is not null)
                {
                    try
                    {
                        File.WriteAllText(GetCachePath(trackKey, videoId ?? ""), JsonSerializer.Serialize(finalResult, JsonOpts), Encoding.UTF8);
                    }
                    catch { }
                }

                return finalResult;
            }
            catch (OperationCanceledException)
            {
                return null;
            }
            catch (Exception ex) when (attempt == 0 && (ex is HttpRequestException || ex is IOException))
            {
                // Server socket closed prematurely (e.g. GPU driver sleep/TDR or stale keep-alive socket) -> restart & retry once!
                try { onProgress?.Invoke(new { trackKey, stage = "debounce", progress = 0.03, deviceLabel = "Перезапуск ИИ..." }); } catch { }
                bool restarted = await RestartServerAsync(ct);
                if (!restarted)
                {
                    Program.LogError("AiLyricsAlignerService.AlignAsync.RestartFailed", ex);
                    try { onProgress?.Invoke(new { trackKey, stage = "error", progress = 0.0, error = "Перезапуск ИИ не удался" }); } catch { }
                    return null;
                }
            }
            catch (Exception ex)
            {
                Program.LogError("AiLyricsAlignerService.AlignAsync", ex);
                try { onProgress?.Invoke(new { trackKey, stage = "error", progress = 0.0, error = ex.Message }); } catch { }
                return null;
            }
        }
        return null;
    }

    private async Task<bool> RestartServerAsync(CancellationToken ct)
    {
        await _startLock.WaitAsync(ct);
        try
        {
            try
            {
                using var sCts = new CancellationTokenSource(TimeSpan.FromMilliseconds(700));
                using var content = new StringContent("{}", Encoding.UTF8, "application/json");
                await Http.PostAsync($"http://127.0.0.1:{AlignerPort}/shutdown", content, sCts.Token);
            }
            catch { }
            StopProcessLocked();
            await Task.Delay(250, ct);
        }
        catch { }
        finally
        {
            _startLock.Release();
        }
        return await EnsureServerRunningAsync(ct);
    }

    public async Task UnloadModelAsync()
    {
        try
        {
            using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
            using var content = new StringContent("{}", Encoding.UTF8, "application/json");
            await Http.PostAsync($"http://127.0.0.1:{AlignerPort}/unload", content, cts.Token);
        }
        catch { }
    }

    private async Task<bool> EnsureServerRunningAsync(CancellationToken ct)
    {
        if (await IsHealthyAsync(ct, requireCurrentVersion: true)) return true;

        await _startLock.WaitAsync(ct);
        try
        {
            if (await IsHealthyAsync(ct, requireCurrentVersion: true)) return true;
            if (!IsAvailable || _disposed) return false;

            // If an older orphaned align_server.py is listening on port 47829, ask it to shut down cleanly!
            if (await IsHealthyAsync(ct, requireCurrentVersion: false))
            {
                try
                {
                    using var sCts = new CancellationTokenSource(TimeSpan.FromMilliseconds(700));
                    using var content = new StringContent("{}", Encoding.UTF8, "application/json");
                    await Http.PostAsync($"http://127.0.0.1:{AlignerPort}/shutdown", content, sCts.Token);
                    await Task.Delay(250, ct);
                }
                catch { }
            }

            EnsureScriptExtracted();
            StopProcessLocked();
            Directory.CreateDirectory(_tmpDir);

            var psi = new ProcessStartInfo
            {
                FileName = _pythonExe,
                Arguments = $"\"{_scriptPath}\" --port {AlignerPort} --model-dir \"{_modelDir}\" --tmp-dir \"{_tmpDir}\"",
                WorkingDirectory = _alignerDir,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = false,
                RedirectStandardError = false
            };

            _serverProc = Process.Start(psi);
            if (_serverProc is null) return false;
            try { _serverProc.PriorityClass = ProcessPriorityClass.BelowNormal; } catch { }

            // Up to 20s cold-start grace window (covers Windows Defender scan / cold HDD on older laptops!)
            for (int i = 0; i < 80; i++)
            {
                ct.ThrowIfCancellationRequested();
                await Task.Delay(250, ct);
                if (await IsHealthyAsync(ct, requireCurrentVersion: true)) return true;
                if (_serverProc.HasExited) return false;
            }
            return false;
        }
        catch
        {
            return false;
        }
        finally
        {
            _startLock.Release();
        }
    }

    private static async Task<bool> IsHealthyAsync(CancellationToken ct, bool requireCurrentVersion = true)
    {
        try
        {
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct);
            linked.CancelAfter(800);
            using var req = new HttpRequestMessage(HttpMethod.Get, $"http://127.0.0.1:{AlignerPort}/health");
            req.Headers.ConnectionClose = true;
            using var resp = await Http.SendAsync(req, linked.Token);
            if (!resp.IsSuccessStatusCode) return false;
            if (!requireCurrentVersion) return true;
            var body = await resp.Content.ReadAsStringAsync(linked.Token);
            using var doc = JsonDocument.Parse(body);
            int ver = doc.RootElement.TryGetProperty("ver", out var vp) && vp.ValueKind == JsonValueKind.Number
                ? vp.GetInt32()
                : 0;
            return ver >= RequiredServerVersion;
        }
        catch
        {
            return false;
        }
    }

    private string GetCachePath(string trackKey, string videoId = "")
    {
        var key = string.IsNullOrWhiteSpace(videoId) ? trackKey : $"{trackKey}|{videoId.Trim()}";
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(key));
        var hash = Convert.ToHexString(bytes)[..16].ToLowerInvariant();
        return Path.Combine(_cacheDir, "v19_ai_" + hash + ".json");
    }

    private void StopProcessLocked()
    {
        if (_serverProc is null) return;
        try
        {
            if (!_serverProc.HasExited)
                _serverProc.Kill(entireProcessTree: true);
        }
        catch { }
        try { _serverProc.Dispose(); } catch { }
        _serverProc = null;
    }

    public void Dispose()
    {
        _disposed = true;
        StopProcessLocked();
        _startLock.Dispose();
    }
}
