using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text;
using System.Text.Json;
using Plastinka.Host.Models;

namespace Plastinka.Host.Services;

/// <summary>
/// Handles YouTube / YT Music search and direct audio stream resolution via yt-dlp,
/// external launching into YT Music / browser / Spotify / Yandex Music / local files,
/// plus lightweight weather lookup.
/// </summary>
public sealed class TrackLauncherService
{
    private static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };

    private readonly string _ytDlpPath;
    private readonly LocalAudioProxyServer _proxy;
    private readonly ConcurrentDictionary<string, (string RemoteUrl, string Artwork, double Duration, DateTimeOffset Expires)> _streamCache = new();

    public TrackLauncherService(LocalAudioProxyServer proxy)
    {
        _proxy = proxy;
        _ytDlpPath = LocateYtDlp();
    }

    public bool HasYtDlp => !string.IsNullOrWhiteSpace(_ytDlpPath);
    public string YtDlpPath => _ytDlpPath;

    private static string LocateYtDlp()
    {
        var candidates = new[]
        {
            "yt-dlp",
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "Python", "Python313", "Scripts", "yt-dlp.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "Python", "Python312", "Scripts", "yt-dlp.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs", "Python", "Python311", "Scripts", "yt-dlp.exe")
        };

        foreach (var c in candidates)
        {
            if (c == "yt-dlp")
            {
                try
                {
                    var psi = new ProcessStartInfo("where", "yt-dlp")
                    {
                        RedirectStandardOutput = true,
                        UseShellExecute = false,
                        CreateNoWindow = true
                    };
                    using var p = Process.Start(psi);
                    var output = p?.StandardOutput.ReadLine();
                    p?.WaitForExit(1500);
                    if (!string.IsNullOrWhiteSpace(output) && File.Exists(output.Trim()))
                        return output.Trim();
                }
                catch { }
            }
            else if (File.Exists(c))
            {
                return c;
            }
        }
        return "";
    }

    public async Task<List<SearchResultDto>> SearchTracksAsync(string query, CancellationToken ct = default)
    {
        var results = new List<SearchResultDto>();
        if (string.IsNullOrWhiteSpace(query) || !HasYtDlp)
            return results;

        var arg = query.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
                  query.StartsWith("https://", StringComparison.OrdinalIgnoreCase)
            ? $"--dump-json --flat-playlist --no-warnings \"{EscapeArg(query)}\""
            : $"--dump-json --flat-playlist --no-warnings \"ytsearch6:{EscapeArg(query)}\"";

        var stdout = await RunYtDlpAsync(arg, TimeSpan.FromSeconds(18), ct);
        if (string.IsNullOrWhiteSpace(stdout)) return results;

        foreach (var line in stdout.Split('\n', StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                using var doc = JsonDocument.Parse(line);
                var root = doc.RootElement;
                var id = root.TryGetProperty("id", out var idP) ? idP.GetString() ?? "" : "";
                var rawTitle = root.TryGetProperty("title", out var tP) ? tP.GetString() ?? "" : "";
                var uploader = root.TryGetProperty("uploader", out var uP) ? uP.GetString() ?? ""
                    : root.TryGetProperty("channel", out var cP) ? cP.GetString() ?? "" : "";
                var dur = root.TryGetProperty("duration", out var dP) && dP.ValueKind == JsonValueKind.Number
                    ? dP.GetDouble() : 0;

                var thumb = "";
                if (root.TryGetProperty("thumbnail", out var thP) && thP.ValueKind == JsonValueKind.String)
                    thumb = thP.GetString() ?? "";
                else if (root.TryGetProperty("thumbnails", out var thArr) && thArr.ValueKind == JsonValueKind.Array)
                {
                    foreach (var t in thArr.EnumerateArray())
                    {
                        if (t.TryGetProperty("url", out var u) && u.ValueKind == JsonValueKind.String)
                            thumb = u.GetString() ?? thumb;
                    }
                }
                if (string.IsNullOrEmpty(thumb) && !string.IsNullOrEmpty(id))
                    thumb = $"https://i.ytimg.com/vi/{id}/hqdefault.jpg";

                var (cleanTitle, cleanArtist) = SmtcMediaService.CleanMetadata(rawTitle, uploader, "ytmusic");
                var watchUrl = !string.IsNullOrEmpty(id)
                    ? $"https://music.youtube.com/watch?v={id}"
                    : (root.TryGetProperty("url", out var urlP) ? urlP.GetString() ?? "" : "");

                results.Add(new SearchResultDto
                {
                    Id = string.IsNullOrEmpty(id) ? Guid.NewGuid().ToString("N")[..8] : id,
                    Title = string.IsNullOrEmpty(cleanTitle) ? rawTitle : cleanTitle,
                    Artist = cleanArtist,
                    Url = watchUrl,
                    ArtworkUrl = thumb,
                    DurationSec = dur,
                    Source = "ytmusic"
                });
            }
            catch { }
        }

        return results;
    }

    public async Task<BuiltinStreamDto?> ResolveBuiltinStreamAsync(QuickTrackItem track, CancellationToken ct = default)
    {
        // Local file directly served via local proxy with Range headers
        if (track.Source == "local" || (!string.IsNullOrEmpty(track.Url) && File.Exists(track.Url)))
        {
            if (File.Exists(track.Url))
            {
                return new BuiltinStreamDto
                {
                    Track = track,
                    StreamUrl = _proxy.GetLocalFileUrl(track.Url),
                    DurationSec = track.DurationSec
                };
            }
        }

        if (!HasYtDlp) return null;

        var cacheKey = !string.IsNullOrWhiteSpace(track.Url) && track.Url.Contains("watch?v=")
            ? track.Url
            : (!string.IsNullOrWhiteSpace(track.Query) ? track.Query : $"{track.Artist} {track.Title}");

        if (_streamCache.TryGetValue(cacheKey, out var cached) && cached.Expires > DateTimeOffset.UtcNow)
        {
            var token = _proxy.RegisterRemoteStream(cached.RemoteUrl);
            var hydrated = new QuickTrackItem
            {
                Id = track.Id,
                Title = track.Title,
                Artist = track.Artist,
                Query = track.Query,
                Url = track.Url,
                ArtworkUrl = string.IsNullOrEmpty(track.ArtworkUrl) ? cached.Artwork : track.ArtworkUrl,
                Source = track.Source,
                DurationSec = cached.Duration > 0 ? cached.Duration : track.DurationSec
            };
            return new BuiltinStreamDto
            {
                Track = hydrated,
                StreamUrl = _proxy.GetRemoteStreamUrl(token),
                DurationSec = hydrated.DurationSec
            };
        }

        string target;
        if (!string.IsNullOrWhiteSpace(track.Url) &&
            (track.Url.Contains("youtube.com/watch") || track.Url.Contains("youtu.be/")))
        {
            target = track.Url;
        }
        else
        {
            var q = !string.IsNullOrWhiteSpace(track.Query) ? track.Query : $"{track.Artist} {track.Title} official audio";
            target = $"ytsearch1:{q}";
        }

        var args = $"-f \"bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio\" --no-playlist --dump-json --no-warnings \"{EscapeArg(target)}\"";
        var stdout = await RunYtDlpAsync(args, TimeSpan.FromSeconds(22), ct);
        if (string.IsNullOrWhiteSpace(stdout)) return null;

        var firstLine = stdout.Split('\n', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
        if (string.IsNullOrWhiteSpace(firstLine)) return null;

        try
        {
            using var doc = JsonDocument.Parse(firstLine);
            var root = doc.RootElement;
            var streamUrl = root.TryGetProperty("url", out var uP) ? uP.GetString() ?? "" : "";
            if (string.IsNullOrWhiteSpace(streamUrl)) return null;

            var artwork = root.TryGetProperty("thumbnail", out var thP) ? thP.GetString() ?? "" : "";
            var dur = root.TryGetProperty("duration", out var dP) && dP.ValueKind == JsonValueKind.Number ? dP.GetDouble() : track.DurationSec;
            var vidId = root.TryGetProperty("id", out var idP) ? idP.GetString() ?? "" : "";

            _streamCache[cacheKey] = (streamUrl, artwork, dur, DateTimeOffset.UtcNow.AddHours(2));

            var token = _proxy.RegisterRemoteStream(streamUrl);
            var hydrated = new QuickTrackItem
            {
                Id = track.Id,
                Title = track.Title,
                Artist = track.Artist,
                Query = track.Query,
                Url = !string.IsNullOrEmpty(vidId) ? $"https://music.youtube.com/watch?v={vidId}" : track.Url,
                ArtworkUrl = string.IsNullOrEmpty(track.ArtworkUrl) ? artwork : track.ArtworkUrl,
                Source = track.Source,
                DurationSec = dur
            };

            return new BuiltinStreamDto
            {
                Track = hydrated,
                StreamUrl = _proxy.GetRemoteStreamUrl(token),
                DurationSec = dur
            };
        }
        catch
        {
            return null;
        }
    }

    public void OpenInExternalPlayer(QuickTrackItem track, string preferredMode)
    {
        string target = track.Url;
        if (string.IsNullOrWhiteSpace(target))
        {
            var q = Uri.EscapeDataString(!string.IsNullOrWhiteSpace(track.Query) ? track.Query : $"{track.Artist} {track.Title}");
            target = preferredMode switch
            {
                "spotify" => $"https://open.spotify.com/search/{q}",
                "yandex" => $"https://music.yandex.ru/search?text={q}",
                _ => $"https://music.youtube.com/search?q={q}"
            };
        }

        try
        {
            Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
        }
        catch { }
    }

    public async Task<WeatherDto?> FetchWeatherAsync(string city, string language = "ru")
    {
        try
        {
            var isEn = string.Equals(language, "en", StringComparison.OrdinalIgnoreCase);
            var query = string.IsNullOrWhiteSpace(city) || city.Equals("auto", StringComparison.OrdinalIgnoreCase)
                ? ""
                : Uri.EscapeDataString(city.Trim());

            var url = isEn
                ? $"https://wttr.in/{query}?format=j1"
                : $"https://wttr.in/{query}?format=j1&lang=ru";
            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.UserAgent.ParseAdd("Plastinka/1.4");
            using var resp = await Http.SendAsync(req);
            if (!resp.IsSuccessStatusCode) return null;

            using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
            var cur = doc.RootElement.GetProperty("current_condition")[0];
            var tempC = int.TryParse(cur.GetProperty("temp_C").GetString(), out var t) ? t : 20;
            var enDesc = cur.GetProperty("weatherDesc")[0].GetProperty("value").GetString() ?? "Clear";
            var desc = enDesc;
            if (!isEn && cur.TryGetProperty("lang_ru", out var ruArr) && ruArr.GetArrayLength() > 0)
            {
                var ruVal = ruArr[0].GetProperty("value").GetString();
                if (!string.IsNullOrWhiteSpace(ruVal)) desc = ruVal.Trim();
            }
            else if (!isEn && enDesc.Equals("Clear", StringComparison.OrdinalIgnoreCase))
            {
                desc = "Ясно";
            }
            var area = doc.RootElement.TryGetProperty("nearest_area", out var areas) && areas.GetArrayLength() > 0
                ? areas[0].GetProperty("areaName")[0].GetProperty("value").GetString() ?? ""
                : "";

            var lower = enDesc.ToLowerInvariant();
            var icon = lower.Contains("rain") || lower.Contains("drizzle") ? "rain"
                : lower.Contains("snow") ? "snow"
                : lower.Contains("storm") || lower.Contains("thunder") ? "storm"
                : lower.Contains("cloud") || lower.Contains("overcast") || lower.Contains("mist") ? "cloud"
                : "clear";

            return new WeatherDto
            {
                City = string.IsNullOrWhiteSpace(area) ? (isEn ? "Local" : "Рядом") : area,
                TempC = tempC,
                Condition = desc,
                Icon = icon
            };
        }
        catch
        {
            return null;
        }
    }

    private async Task<string> RunYtDlpAsync(string arguments, TimeSpan timeout, CancellationToken ct)
    {
        try
        {
            var psi = new ProcessStartInfo(_ytDlpPath, arguments)
            {
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                StandardOutputEncoding = Encoding.UTF8
            };

            using var proc = Process.Start(psi);
            if (proc is null) return "";

            using var linked = CancellationTokenSource.CreateLinkedTokenSource(ct);
            linked.CancelAfter(timeout);

            var readTask = proc.StandardOutput.ReadToEndAsync(linked.Token);
            await proc.WaitForExitAsync(linked.Token);
            return await readTask;
        }
        catch
        {
            return "";
        }
    }

    private static string EscapeArg(string val) => val.Replace("\"", "\\\"");
}
