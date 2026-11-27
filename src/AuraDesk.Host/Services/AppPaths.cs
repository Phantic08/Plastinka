namespace AuraDesk.Host.Services;

/// <summary>
/// Keeps ALL Plastinka data (config, lyrics cache, WebView2 profile, UI cache, aligner, logs)
/// strictly portable in a `.plastinka` folder right next to Plastinka.exe,
/// auto-migrating any legacy `.auradesk` folder seamlessly with zero data loss.
/// </summary>
public static class AppPaths
{
    private static readonly Lazy<string> _dataDir = new(ResolveDataDir);

    public static string DataDir => _dataDir.Value;
    public static string ConfigPath => Path.Combine(DataDir, "config.json");
    public static string LyricsCacheDir => Path.Combine(DataDir, "lyrics_cache");
    public static string AlignerDir => Path.Combine(DataDir, "aligner");
    public static string WebViewProfileDir => Path.Combine(DataDir, "webview");
    public static string UiBundleDir => Path.Combine(DataDir, "ui_bundle");
    public static string ErrorLogPath => Path.Combine(DataDir, "error.log");

    private static string ResolveDataDir()
    {
        try
        {
            var exePath = Environment.ProcessPath;
            var exeDir = !string.IsNullOrEmpty(exePath) ? Path.GetDirectoryName(exePath) : AppContext.BaseDirectory;
            if (!string.IsNullOrWhiteSpace(exeDir))
            {
                var plastinkaData = Path.Combine(exeDir, ".plastinka");
                var legacyData = Path.Combine(exeDir, ".auradesk");

                if (!Directory.Exists(plastinkaData) && Directory.Exists(legacyData))
                {
                    try
                    {
                        Directory.Move(legacyData, plastinkaData);
                    }
                    catch
                    {
                        // If an existing handle is open on .auradesk, continue using it safely without losing data
                        return legacyData;
                    }
                }

                Directory.CreateDirectory(plastinkaData);
                var probe = Path.Combine(plastinkaData, ".write_test");
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                return plastinkaData;
            }
        }
        catch { }

        var fallback = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Plastinka");
        Directory.CreateDirectory(fallback);
        return fallback;
    }
}
