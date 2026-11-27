using Microsoft.Win32;

namespace Plastinka.Host.Services;

/// <summary>
/// Reads the active Windows 10/11 system accent color from DWM registry keys
/// and notifies listeners live whenever the user changes their Windows theme color.
/// </summary>
public sealed class WindowsThemeService : IDisposable
{
    private string _currentAccentHex;

    public string CurrentAccentHex => _currentAccentHex;
    public event Action<string>? AccentColorChanged;

    public WindowsThemeService()
    {
        _currentAccentHex = ReadWindowsAccentColor();
        SystemEvents.UserPreferenceChanged += OnUserPreferenceChanged;
    }

    private void OnUserPreferenceChanged(object sender, UserPreferenceChangedEventArgs e)
    {
        var updated = ReadWindowsAccentColor();
        if (!string.Equals(updated, _currentAccentHex, StringComparison.OrdinalIgnoreCase))
        {
            _currentAccentHex = updated;
            try { AccentColorChanged?.Invoke(updated); } catch { }
        }
    }

    public static string ReadWindowsAccentColor()
    {
        try
        {
            using var dwm = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\DWM", false);
            if (dwm is not null)
            {
                // AccentColor is stored as ABGR DWORD (0xAABBGGRR)
                if (dwm.GetValue("AccentColor") is int abgr)
                {
                    uint val = unchecked((uint)abgr);
                    byte r = (byte)(val & 0xFF);
                    byte g = (byte)((val >> 8) & 0xFF);
                    byte b = (byte)((val >> 16) & 0xFF);
                    return $"#{r:x2}{g:x2}{b:x2}";
                }

                // Fallback: ColorizationColor is stored as ARGB DWORD (0xAARRGGBB)
                if (dwm.GetValue("ColorizationColor") is int argb)
                {
                    uint val = unchecked((uint)argb);
                    byte r = (byte)((val >> 16) & 0xFF);
                    byte g = (byte)((val >> 8) & 0xFF);
                    byte b = (byte)(val & 0xFF);
                    return $"#{r:x2}{g:x2}{b:x2}";
                }
            }
        }
        catch { }

        return "#0078d4"; // Windows default fluent blue fallback
    }

    public void Dispose()
    {
        SystemEvents.UserPreferenceChanged -= OnUserPreferenceChanged;
    }
}
