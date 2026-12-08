using System.Text.Json.Serialization;

namespace Plastinka.Host.Models;

public sealed class AppConfig
{
    [JsonPropertyName("activePresetId")]
    public string ActivePresetId { get; set; } = "vinyl-studio";

    [JsonPropertyName("language")]
    public string Language { get; set; } = "ru"; // "ru" | "en"

    [JsonPropertyName("monitorMode")]
    public string MonitorMode { get; set; } = "all"; // "all" | "primary" | "single"

    [JsonPropertyName("selectedMonitorId")]
    public string SelectedMonitorId { get; set; } = "";

    [JsonPropertyName("desktopMode")]
    public string DesktopMode { get; set; } = "wallpaper"; // "wallpaper" | "overlay"

    [JsonPropertyName("autoHideTaskbar")]
    public bool AutoHideTaskbar { get; set; } = false;

    [JsonPropertyName("autoPauseFullscreen")]
    public bool AutoPauseFullscreen { get; set; } = true;

    [JsonPropertyName("preferredLauncher")]
    public string PreferredLauncher { get; set; } = "builtin"; // "builtin" | "ytmusic"

    // Color system: supports Windows system accent color, custom color, or auto from album cover
    [JsonPropertyName("accentMode")]
    public string AccentMode { get; set; } = "windows"; // "windows" | "custom" | "cover"

    [JsonPropertyName("accentColor")]
    public string AccentColor { get; set; } = "#ff6b35";

    [JsonPropertyName("vinylCenterColorMode")]
    public string VinylCenterColorMode { get; set; } = "accent"; // "accent" | "windows" | "custom" | "cover"

    [JsonPropertyName("vinylCenterColor")]
    public string VinylCenterColor { get; set; } = "#ff6b35";

    [JsonPropertyName("vinylShowCover")]
    public bool VinylShowCover { get; set; } = false;

    [JsonPropertyName("backgroundStyle")]
    public string BackgroundStyle { get; set; } = "carbon"; // "carbon" | "aura" | "obsidian" | "custom"

    [JsonPropertyName("customBackgroundPath")]
    public string CustomBackgroundPath { get; set; } = "";

    [JsonPropertyName("lyricsStyle")]
    public string LyricsStyle { get; set; } = "editorial"; // "editorial" | "kinetic" | "cursor" | "depth" | "karaoke" | "chat" | "code" | "poster" | "typewriter" | "scatter" | "off"

    [JsonPropertyName("lyricsFullScreen")]
    public bool LyricsFullScreen { get; set; } = false;

    [JsonPropertyName("lyricsWordMode")]
    public string LyricsWordMode { get; set; } = "smooth"; // "smooth" | "word" | "line"

    [JsonPropertyName("aiLyricsAlign")]
    public bool AiLyricsAlign { get; set; } = true;

    [JsonPropertyName("aiLyricsDevice")]
    public string AiLyricsDevice { get; set; } = "gpu"; // "gpu" | "auto" | "cpu"

    [JsonPropertyName("lyricsSize")]
    public double LyricsSize { get; set; } = 1.0;

    [JsonPropertyName("lyricsOffsetMs")]
    public int LyricsOffsetMs { get; set; } = 0;

    [JsonPropertyName("visualizerScale")]
    public double VisualizerScale { get; set; } = 1.0;

    [JsonPropertyName("visualizerSensitivity")]
    public double VisualizerSensitivity { get; set; } = 1.25;

    [JsonPropertyName("visualizerStyle")]
    public string VisualizerStyle { get; set; } = "vinyl"; // "vinyl" | "radial" | "bars" | "off"

    [JsonPropertyName("edgeGlowEnabled")]
    public bool EdgeGlowEnabled { get; set; } = true;

    [JsonPropertyName("edgeGlowStyle")]
    public string EdgeGlowStyle { get; set; } = "ambilight"; // "ambilight" | "horizon" | "corners"

    [JsonPropertyName("edgeGlowIntensity")]
    public double EdgeGlowIntensity { get; set; } = 1.0;

    [JsonPropertyName("edgeGlowThickness")]
    public double EdgeGlowThickness { get; set; } = 1.0;

    [JsonPropertyName("bgEffect")]
    public string BgEffect { get; set; } = "dust"; // "none" | "dust" | "stars" | "rain" | "orbs" | "grid"

    [JsonPropertyName("bgPattern")]
    public string BgPattern { get; set; } = "dots"; // "none" | "dots" | "grid" | "noise" | "vignette"

    [JsonPropertyName("bgDim")]
    public double BgDim { get; set; } = 0.45;

    [JsonPropertyName("bgBlur")]
    public double BgBlur { get; set; } = 0.55;

    [JsonPropertyName("glassOpacity")]
    public double GlassOpacity { get; set; } = 0.72;

    [JsonPropertyName("showTrackDock")]
    public bool ShowTrackDock { get; set; } = true;

    [JsonPropertyName("showFloatingPlayer")]
    public bool ShowFloatingPlayer { get; set; } = true;

    [JsonPropertyName("showClock")]
    public bool ShowClock { get; set; } = true;

    [JsonPropertyName("showWeather")]
    public bool ShowWeather { get; set; } = false;

    [JsonPropertyName("showSystemStats")]
    public bool ShowSystemStats { get; set; } = true;

    [JsonPropertyName("showVuMeter")]
    public bool ShowVuMeter { get; set; } = true;

    [JsonPropertyName("showAmbientDust")]
    public bool ShowAmbientDust { get; set; } = true;

    [JsonPropertyName("ecoFpsMode")]
    public bool EcoFpsMode { get; set; } = true;

    [JsonPropertyName("weatherCity")]
    public string WeatherCity { get; set; } = "auto";

    [JsonPropertyName("widgetPositions")]
    public Dictionary<string, WidgetPosition> WidgetPositions { get; set; } = new();

    [JsonPropertyName("widgetSettings")]
    public Dictionary<string, WidgetCustomSettings> WidgetSettings { get; set; } = new();

    [JsonPropertyName("playerStyle")]
    public string PlayerStyle { get; set; } = "compact"; // "full" | "compact" | "bar"

    [JsonPropertyName("clockStyle")]
    public string ClockStyle { get; set; } = "large"; // "large" | "minimal"

    [JsonPropertyName("trackOffsetsMs")]
    public Dictionary<string, int> TrackOffsetsMs { get; set; } = new();

    // Completely empty by default — only the user's own tracks appear!
    [JsonPropertyName("pinnedTracks")]
    public List<QuickTrackItem> PinnedTracks { get; set; } = new();

    [JsonPropertyName("recentTracks")]
    public List<QuickTrackItem> RecentTracks { get; set; } = new();

    [JsonPropertyName("customPresets")]
    public List<SavedPreset> CustomPresets { get; set; } = new();

    [JsonPropertyName("autoSavedUserPreset")]
    public Dictionary<string, object?>? AutoSavedUserPreset { get; set; }

    [JsonPropertyName("selectedSessionId")]
    public string SelectedSessionId { get; set; } = "auto";

    [JsonPropertyName("builtinVolume")]
    public double BuiltinVolume { get; set; } = 0.8;
}

public sealed class WidgetPosition
{
    [JsonPropertyName("x")]
    public double X { get; set; }

    [JsonPropertyName("y")]
    public double Y { get; set; }
}

public sealed class WidgetCustomSettings
{
    [JsonPropertyName("scale")]
    public double Scale { get; set; } = 1.0;

    [JsonPropertyName("opacity")]
    public double Opacity { get; set; } = 1.0;
}

public sealed class QuickTrackItem
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = Guid.NewGuid().ToString("N")[..10];

    [JsonPropertyName("title")]
    public string Title { get; set; } = "";

    [JsonPropertyName("artist")]
    public string Artist { get; set; } = "";

    [JsonPropertyName("query")]
    public string Query { get; set; } = "";

    [JsonPropertyName("url")]
    public string Url { get; set; } = "";

    [JsonPropertyName("artworkUrl")]
    public string ArtworkUrl { get; set; } = "";

    [JsonPropertyName("source")]
    public string Source { get; set; } = "ytmusic";

    [JsonPropertyName("durationSec")]
    public double DurationSec { get; set; }
}

public sealed class SavedPreset
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = "";

    [JsonPropertyName("name")]
    public string Name { get; set; } = "";

    [JsonPropertyName("snapshot")]
    public Dictionary<string, object?> Snapshot { get; set; } = new();
}
