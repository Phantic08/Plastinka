using System.Text.Json;
using System.Text.Json.Serialization;

namespace Plastinka.Host.Models;

public sealed class HostEnvelope
{
    [JsonPropertyName("type")]
    public string Type { get; set; } = "";

    [JsonPropertyName("payload")]
    public object? Payload { get; set; }
}

public sealed class ClientCommand
{
    [JsonPropertyName("type")]
    public string Type { get; set; } = "";

    [JsonPropertyName("payload")]
    public JsonElement Payload { get; set; }
}

public sealed class MediaStateDto
{
    [JsonPropertyName("hasMedia")]
    public bool HasMedia { get; set; }

    [JsonPropertyName("source")]
    public string Source { get; set; } = "smtc"; // "smtc" | "builtin"

    [JsonPropertyName("sessionId")]
    public string SessionId { get; set; } = "";

    [JsonPropertyName("appName")]
    public string AppName { get; set; } = "";

    [JsonPropertyName("rawTitle")]
    public string RawTitle { get; set; } = "";

    [JsonPropertyName("title")]
    public string Title { get; set; } = "";

    [JsonPropertyName("artist")]
    public string Artist { get; set; } = "";

    [JsonPropertyName("album")]
    public string Album { get; set; } = "";

    [JsonPropertyName("trackKey")]
    public string TrackKey { get; set; } = "";

    [JsonPropertyName("status")]
    public string Status { get; set; } = "Stopped"; // "Playing" | "Paused" | "Stopped"

    [JsonPropertyName("positionMs")]
    public double PositionMs { get; set; }

    [JsonPropertyName("durationMs")]
    public double DurationMs { get; set; }

    [JsonPropertyName("playbackRate")]
    public double PlaybackRate { get; set; } = 1.0;

    [JsonPropertyName("lastUpdatedUnixMs")]
    public long LastUpdatedUnixMs { get; set; }

    [JsonPropertyName("thumbnailDataUrl")]
    public string ThumbnailDataUrl { get; set; } = "";

    [JsonPropertyName("canSeek")]
    public bool CanSeek { get; set; }

    [JsonPropertyName("isShuffle")]
    public bool IsShuffle { get; set; }

    [JsonPropertyName("repeatMode")]
    public string RepeatMode { get; set; } = "None";

    [JsonPropertyName("sessions")]
    public List<MediaSessionSummaryDto> Sessions { get; set; } = new();
}

public sealed class MediaSessionSummaryDto
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = "";

    [JsonPropertyName("appName")]
    public string AppName { get; set; } = "";

    [JsonPropertyName("title")]
    public string Title { get; set; } = "";

    [JsonPropertyName("artist")]
    public string Artist { get; set; } = "";

    [JsonPropertyName("status")]
    public string Status { get; set; } = "Stopped";

    [JsonPropertyName("isActive")]
    public bool IsActive { get; set; }
}

public sealed class AudioSpectrumDto
{
    [JsonPropertyName("bands")]
    public float[] Bands { get; set; } = Array.Empty<float>();

    [JsonPropertyName("bass")]
    public float Bass { get; set; }

    [JsonPropertyName("beat")]
    public float Beat { get; set; }

    [JsonPropertyName("mid")]
    public float Mid { get; set; }

    [JsonPropertyName("treble")]
    public float Treble { get; set; }

    [JsonPropertyName("peak")]
    public float Peak { get; set; }

    [JsonPropertyName("isSilent")]
    public bool IsSilent { get; set; }
}

public sealed class LyricsWordDto
{
    [JsonPropertyName("timeMs")]
    public double TimeMs { get; set; }

    [JsonPropertyName("endMs")]
    public double EndMs { get; set; }

    [JsonPropertyName("text")]
    public string Text { get; set; } = "";
}

public sealed class LyricsLineDto
{
    [JsonPropertyName("timeMs")]
    public double TimeMs { get; set; }

    [JsonPropertyName("endMs")]
    public double EndMs { get; set; }

    [JsonPropertyName("text")]
    public string Text { get; set; } = "";

    [JsonPropertyName("words")]
    public List<LyricsWordDto> Words { get; set; } = new();
}

public sealed class LyricsPayloadDto
{
    [JsonPropertyName("trackKey")]
    public string TrackKey { get; set; } = "";

    [JsonPropertyName("found")]
    public bool Found { get; set; }

    [JsonPropertyName("synced")]
    public bool Synced { get; set; }

    [JsonPropertyName("hasWordTiming")]
    public bool HasWordTiming { get; set; }

    [JsonPropertyName("source")]
    public string Source { get; set; } = "";

    [JsonPropertyName("lines")]
    public List<LyricsLineDto> Lines { get; set; } = new();

    [JsonPropertyName("plainLyrics")]
    public string PlainLyrics { get; set; } = "";
}

public sealed class MonitorInfoDto
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = "";

    [JsonPropertyName("index")]
    public int Index { get; set; }

    [JsonPropertyName("name")]
    public string Name { get; set; } = "";

    [JsonPropertyName("isPrimary")]
    public bool IsPrimary { get; set; }

    [JsonPropertyName("width")]
    public int Width { get; set; }

    [JsonPropertyName("height")]
    public int Height { get; set; }

    [JsonPropertyName("x")]
    public int X { get; set; }

    [JsonPropertyName("y")]
    public int Y { get; set; }

    [JsonPropertyName("isActive")]
    public bool IsActive { get; set; }
}

public sealed class SystemStatsDto
{
    [JsonPropertyName("cpuPercent")]
    public int CpuPercent { get; set; }

    [JsonPropertyName("ramPercent")]
    public int RamPercent { get; set; }

    [JsonPropertyName("ramUsedGb")]
    public double RamUsedGb { get; set; }

    [JsonPropertyName("ramTotalGb")]
    public double RamTotalGb { get; set; }

    [JsonPropertyName("isPausedForFullscreen")]
    public bool IsPausedForFullscreen { get; set; }
}

public sealed class WeatherDto
{
    [JsonPropertyName("city")]
    public string City { get; set; } = "";

    [JsonPropertyName("tempC")]
    public int TempC { get; set; }

    [JsonPropertyName("condition")]
    public string Condition { get; set; } = "";

    [JsonPropertyName("icon")]
    public string Icon { get; set; } = "clear";
}

public sealed class SearchResultDto
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = "";

    [JsonPropertyName("title")]
    public string Title { get; set; } = "";

    [JsonPropertyName("artist")]
    public string Artist { get; set; } = "";

    [JsonPropertyName("url")]
    public string Url { get; set; } = "";

    [JsonPropertyName("artworkUrl")]
    public string ArtworkUrl { get; set; } = "";

    [JsonPropertyName("durationSec")]
    public double DurationSec { get; set; }

    [JsonPropertyName("source")]
    public string Source { get; set; } = "ytmusic";
}

public sealed class BuiltinStreamDto
{
    [JsonPropertyName("track")]
    public QuickTrackItem Track { get; set; } = new();

    [JsonPropertyName("streamUrl")]
    public string StreamUrl { get; set; } = "";

    [JsonPropertyName("durationSec")]
    public double DurationSec { get; set; }
}

public sealed class BrowserMediaUpdateDto
{
    [JsonPropertyName("site")]
    public string Site { get; set; } = "browser";

    [JsonPropertyName("appName")]
    public string AppName { get; set; } = "Браузер";

    [JsonPropertyName("videoId")]
    public string VideoId { get; set; } = "";

    [JsonPropertyName("title")]
    public string Title { get; set; } = "";

    [JsonPropertyName("artist")]
    public string Artist { get; set; } = "";

    [JsonPropertyName("album")]
    public string Album { get; set; } = "";

    [JsonPropertyName("artworkUrl")]
    public string ArtworkUrl { get; set; } = "";

    [JsonPropertyName("status")]
    public string Status { get; set; } = "Paused";

    [JsonPropertyName("positionMs")]
    public double PositionMs { get; set; }

    [JsonPropertyName("durationMs")]
    public double DurationMs { get; set; }

    [JsonPropertyName("playbackRate")]
    public double PlaybackRate { get; set; } = 1.0;

    [JsonPropertyName("pageLyrics")]
    public string PageLyrics { get; set; } = "";

    [JsonPropertyName("syncedLines")]
    public List<LyricsLineDto>? SyncedLines { get; set; }

    [JsonPropertyName("syncedSource")]
    public string SyncedSource { get; set; } = "";

    [JsonPropertyName("sentAtUnixMs")]
    public long SentAtUnixMs { get; set; }
}
