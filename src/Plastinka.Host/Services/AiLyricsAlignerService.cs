using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Plastinka.Host.Models;

namespace Plastinka.Host.Services;

/// <summary>
/// Manages the local ONNX MMS-300M-1130 Forced Aligner microservice inside `.plastinka\aligner\`:
/// - Auto-starts hidden Python HTTP server on demand, cleanly kills it on app exit
/// - Permanently caches AI-aligned word-by-word JSON (`v11_ai_<hash>.json`) for 0ms instant future plays
/// - Uses exact browser `videoId` for YouTube/YT Music, or WASAPI acoustic offset lock for Spotify/Yandex
/// </summary>
public sealed class AiLyricsAlignerService : IDisposable
{
    private const int AlignerPort = 47829;
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(110) };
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
        CancellationToken ct)
    {
        if (_disposed || !IsAvailable) return null;
        if (!baseLyrics.Found) return null;
        if (baseLyrics.Synced && baseLyrics.HasWordTiming) return baseLyrics;

        if (!await EnsureServerRunningAsync(ct))
            return null;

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
            using var resp = await Http.SendAsync(reqMsg, HttpCompletionOption.ResponseHeadersRead, ct);
            if (!resp.IsSuccessStatusCode) return null;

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
                if (!root.TryGetProperty("ok", out var okP) || !okP.GetBoolean())
                    continue;
                if (!root.TryGetProperty("lines", out var linesEl) || linesEl.ValueKind != JsonValueKind.Array)
                    continue;

                var alignedLines = JsonSerializer.Deserialize<List<LyricsLineDto>>(linesEl.GetRawText(), JsonOpts);
                if (alignedLines is null || alignedLines.Count < 3)
                    continue;

                bool isPartial = root.TryGetProperty("partial", out var partP) && partP.GetBoolean();
                string devLbl = root.TryGetProperty("deviceLabel", out var devP) && devP.ValueKind == JsonValueKind.String
                    ? devP.GetString() ?? ""
                    : "";
                bool usedGpu = devLbl.StartsWith("GPU", StringComparison.OrdinalIgnoreCase);
                var dto = new LyricsPayloadDto
                {
                    TrackKey = trackKey,
                    Found = true,
                    Synced = true,
                    HasWordTiming = true,
                    Source = isPartial
                        ? (usedGpu ? "AI GPU (обновляется...)" : "AI по аудио (обновляется...)")
                        : (usedGpu ? "AI GPU (пословно)" : "AI по аудио (пословно)"),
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
                    File.WriteAllText(GetCachePath(trackKey, videoId), JsonSerializer.Serialize(finalResult, JsonOpts), Encoding.UTF8);
                }
                catch { }
            }

            return finalResult;
        }
        catch (OperationCanceledException)
        {
            return null;
        }
        catch (Exception ex)
        {
            Program.LogError("AiLyricsAlignerService.AlignAsync", ex);
            return null;
        }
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
        if (await IsHealthyAsync(ct)) return true;

        await _startLock.WaitAsync(ct);
        try
        {
            if (await IsHealthyAsync(ct)) return true;
            if (!IsAvailable || _disposed) return false;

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

            for (int i = 0; i < 30; i++)
            {
                ct.ThrowIfCancellationRequested();
                await Task.Delay(250, ct);
                if (await IsHealthyAsync(ct)) return true;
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

    private static async Task<bool> IsHealthyAsync(CancellationToken ct)
    {
        try
        {
            using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct);
            linked.CancelAfter(600);
            using var resp = await Http.GetAsync($"http://127.0.0.1:{AlignerPort}/health", linked.Token);
            return resp.IsSuccessStatusCode;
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
        return Path.Combine(_cacheDir, "v13_ai_" + hash + ".json");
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
