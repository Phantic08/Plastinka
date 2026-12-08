using System.Reflection;
using System.Security.Cryptography;
using Plastinka.Host.UI;

namespace Plastinka.Host;

internal static class Program
{
    private static readonly string LogPath = Plastinka.Host.Services.AppPaths.ErrorLogPath;

    public static void LogError(string context, Exception ex)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(LogPath)!);
            File.AppendAllText(LogPath, $"[{DateTime.Now:yyyy-MM-dd HH:mm:ss}] {context}: {ex}\r\n\r\n");
        }
        catch { }
    }

    public static Icon LoadEmbeddedIcon(int preferredSize = 32)
    {
        try
        {
            var asm = Assembly.GetExecutingAssembly();
            using var stream = asm.GetManifestResourceStream("Plastinka.Assets.Plastinka.ico");
            if (stream is not null)
                return new Icon(stream, new Size(preferredSize, preferredSize));
        }
        catch { }

        try
        {
            var exePath = Environment.ProcessPath;
            if (!string.IsNullOrEmpty(exePath) && File.Exists(exePath))
            {
                var extracted = Icon.ExtractAssociatedIcon(exePath);
                if (extracted is not null)
                    return extracted;
            }
        }
        catch { }

        return SystemIcons.Application;
    }

    [STAThread]
    private static void Main(string[] args)
    {
        try { Plastinka.Host.Native.Win32Interop.SetCurrentProcessExplicitAppUserModelID("Plastinka.Desktop.App"); } catch { }

        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += (_, e) => LogError("UIThreadException", e.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, e) =>
        {
            if (e.ExceptionObject is Exception ex) LogError("DomainUnhandledException", ex);
        };
        TaskScheduler.UnobservedTaskException += (_, e) =>
        {
            LogError("UnobservedTaskException", e.Exception);
            e.SetObserved();
        };

        using var mutex = new Mutex(true, "Plastinka_SingleInstance_Mutex_v1", out bool createdNew);
        if (!createdNew)
        {
            if (TryActivateRunningInstance())
                return;

            MessageBox.Show(
                IsEnglishLocale()
                    ? "Plastinka is already running but did not respond. Click the tray icon (Ctrl+Shift+A) or end Plastinka.exe in Task Manager."
                    : "Plastinka уже запущена, но не ответила. Нажми по иконке в трее (Ctrl+Shift+A) или закрой процесс Plastinka.exe в диспетчере задач.",
                "Plastinka",
                MessageBoxButtons.OK,
                MessageBoxIcon.Information);
            return;
        }

        ApplicationConfiguration.Initialize();

        string? devUrl = null;
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i].Equals("--dev", StringComparison.OrdinalIgnoreCase))
            {
                devUrl = (i + 1 < args.Length && args[i + 1].StartsWith("http", StringComparison.OrdinalIgnoreCase))
                    ? args[i + 1]
                    : "http://localhost:5179";
            }
        }

        var uiDistPath = devUrl is null ? ResolveOrExtractUiDistPath() : "";
        if (devUrl is null && (string.IsNullOrEmpty(uiDistPath) || !Directory.Exists(uiDistPath)))
        {
            MessageBox.Show(
                IsEnglishLocale()
                    ? "UI bundle files were not found. Rebuild the project with scripts\\build.ps1."
                    : "Не найдены файлы интерфейса. Пересобери проект скриптом scripts\\build.ps1.",
                "Plastinka",
                MessageBoxButtons.OK,
                MessageBoxIcon.Warning);
            return;
        }

        Application.Run(new TrayApplicationContext(uiDistPath, devUrl));
    }

    private static bool IsEnglishLocale()
    {
        try
        {
            if (File.Exists(Services.AppPaths.ConfigPath))
            {
                using var doc = System.Text.Json.JsonDocument.Parse(File.ReadAllText(Services.AppPaths.ConfigPath));
                if (doc.RootElement.TryGetProperty("language", out var lp))
                    return string.Equals(lp.GetString(), "en", StringComparison.OrdinalIgnoreCase);
            }
        }
        catch { }
        return !System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName
            .Equals("ru", StringComparison.OrdinalIgnoreCase);
    }

    private static bool TryActivateRunningInstance()
    {
        try
        {
            using var ev = EventWaitHandle.OpenExisting(TrayApplicationContext.ShowSettingsEventName);
            ev.Set();
            return true;
        }
        catch { }

        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromMilliseconds(900) };
            using var resp = http.PostAsync(
                $"http://127.0.0.1:{Plastinka.Host.Services.LocalAudioProxyServer.PreferredPort}/api/show-settings",
                null).GetAwaiter().GetResult();
            if (resp.IsSuccessStatusCode) return true;
        }
        catch { }

        return false;
    }

    /// <summary>
    /// Supports both standalone single-file Plastinka.exe (extracts embedded UI bundle into LocalAppData)
    /// and local folder / dev builds cleanly.
    /// </summary>
    private static string ResolveOrExtractUiDistPath()
    {
        const string prefix = "Plastinka.UiDist.";
        var asm = Assembly.GetExecutingAssembly();
        var uiResNames = asm.GetManifestResourceNames()
            .Where(n => n.StartsWith(prefix, StringComparison.Ordinal))
            .ToArray();

        if (uiResNames.Length > 0)
        {
            try
            {
                // Version directory by manifest + binary timestamp so updates always refresh cleanly
                var exePath = Environment.ProcessPath ?? "";
                var stamp = File.Exists(exePath) ? File.GetLastWriteTimeUtc(exePath).Ticks.ToString("x") : "v1";
                var hashBytes = SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(string.Join("|", uiResNames) + "|" + stamp));
                var ver = Convert.ToHexString(hashBytes)[..10].ToLowerInvariant();

                var cacheDir = Path.Combine(
                    Plastinka.Host.Services.AppPaths.UiBundleDir,
                    ver);

                if (!File.Exists(Path.Combine(cacheDir, "index.html")))
                {
                    Directory.CreateDirectory(cacheDir);
                    foreach (var resName in uiResNames)
                    {
                        var rel = resName[prefix.Length..];
                        // EmbeddedResource logical name uses '.' or '\\' depending on SDK — normalize assets/ folder cleanly
                        string outRel = rel.Replace('\\', Path.DirectorySeparatorChar).Replace('/', Path.DirectorySeparatorChar);
                        var outPath = Path.Combine(cacheDir, outRel);
                        Directory.CreateDirectory(Path.GetDirectoryName(outPath)!);
                        using var src = asm.GetManifestResourceStream(resName);
                        if (src is null) continue;
                        using var dst = File.Create(outPath);
                        src.CopyTo(dst);
                    }
                }

                if (File.Exists(Path.Combine(cacheDir, "index.html")))
                    return cacheDir;
            }
            catch (Exception ex)
            {
                LogError("ExtractEmbeddedUiDist", ex);
            }
        }

        var baseDir = AppContext.BaseDirectory;
        var candidates = new[]
        {
            Path.Combine(baseDir, "ui"),
            Path.Combine(baseDir, "dist"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "ui", "dist")),
            Path.GetFullPath(Path.Combine(Environment.CurrentDirectory, "src", "ui", "dist"))
        };

        foreach (var c in candidates)
        {
            if (Directory.Exists(c) && File.Exists(Path.Combine(c, "index.html")))
                return c;
        }
        return "";
    }
}
