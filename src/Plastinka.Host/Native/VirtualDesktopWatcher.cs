using Microsoft.Win32;

namespace Plastinka.Host.Native;

/// <summary>
/// Detects Windows 10/11 Virtual Desktop switches (Win+Ctrl+Left/Right, Win+Tab) and Explorer shell restarts
/// via registry CurrentVirtualDesktop GUID tracking so desktop surfaces recover automatically.
/// </summary>
public sealed class VirtualDesktopWatcher : IDisposable
{
    private readonly System.Threading.Timer _timer;
    private string _lastDesktopGuid = "";
    private IntPtr _lastProgmanHandle = IntPtr.Zero;
    private volatile bool _disposed;

    public event Action? VirtualDesktopOrShellChanged;

    public VirtualDesktopWatcher()
    {
        _lastDesktopGuid = ReadCurrentDesktopGuid();
        _lastProgmanHandle = Win32Interop.FindWindow("Progman", null);

        _timer = new System.Threading.Timer(_ =>
        {
            if (_disposed) return;
            try { CheckForChanges(); } catch { }
        }, null, 1200, 1200);
    }

    private void CheckForChanges()
    {
        var curGuid = ReadCurrentDesktopGuid();
        var curProgman = Win32Interop.FindWindow("Progman", null);

        bool desktopSwitched = !string.IsNullOrEmpty(curGuid) && curGuid != _lastDesktopGuid;
        bool shellRestarted = curProgman != IntPtr.Zero && curProgman != _lastProgmanHandle;

        if (desktopSwitched || shellRestarted)
        {
            _lastDesktopGuid = curGuid;
            _lastProgmanHandle = curProgman;
            VirtualDesktopOrShellChanged?.Invoke();
        }
    }

    private static string ReadCurrentDesktopGuid()
    {
        try
        {
            // Windows 11 22H2/23H2/24H2/25H2 stores CurrentVirtualDesktop as a 16-byte binary GUID here
            using var vdKey = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Explorer\VirtualDesktops", false);
            if (vdKey?.GetValue("CurrentVirtualDesktop") is byte[] bytes && bytes.Length == 16)
            {
                return new Guid(bytes).ToString("N");
            }

            // Windows 10 fallback under SessionInfo\<sessionId>\VirtualDesktops
            using var sessRoot = Registry.CurrentUser.OpenSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Explorer\SessionInfo", false);
            if (sessRoot is not null)
            {
                foreach (var subName in sessRoot.GetSubKeyNames())
                {
                    using var sub = sessRoot.OpenSubKey($@"{subName}\VirtualDesktops", false);
                    if (sub?.GetValue("CurrentVirtualDesktop") is byte[] sBytes && sBytes.Length == 16)
                    {
                        return new Guid(sBytes).ToString("N");
                    }
                }
            }
        }
        catch { }

        return "";
    }

    public void Dispose()
    {
        _disposed = true;
        _timer.Dispose();
    }
}
