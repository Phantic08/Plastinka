using System.Runtime.InteropServices;
using Microsoft.Win32;

namespace Plastinka.Host.Native;

/// <summary>
/// Detects Windows 10/11 Virtual Desktop switches (Win+Ctrl+Left/Right, Win+Tab) using both
/// registry CurrentVirtualDesktop GUID tracking and Explorer's IVirtualDesktopManager COM API,
/// so embedded desktop surfaces automatically recover without ever breaking or needing a restart.
/// </summary>
public sealed class VirtualDesktopWatcher : IDisposable
{
    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("a5cd92ff-29be-454c-8d04-d82879fb3f1b")]
    private interface IVirtualDesktopManager
    {
        int IsWindowOnCurrentVirtualDesktop(IntPtr topLevelWindow, out bool onCurrentDesktop);
        int GetWindowDesktopId(IntPtr topLevelWindow, out Guid desktopId);
        int MoveWindowToDesktop(IntPtr topLevelWindow, ref Guid desktopId);
    }

    private static readonly Guid ClsidVirtualDesktopManager = new("aa509086-5ca9-4c25-8f95-589d3c07b48a");

    private readonly IVirtualDesktopManager? _vdm;
    private readonly System.Threading.Timer _timer;
    private string _lastDesktopGuid = "";
    private IntPtr _lastProgmanHandle = IntPtr.Zero;
    private volatile bool _disposed;

    public event Action? VirtualDesktopOrShellChanged;

    public VirtualDesktopWatcher()
    {
        try
        {
            var t = Type.GetTypeFromCLSID(ClsidVirtualDesktopManager);
            if (t is not null)
                _vdm = Activator.CreateInstance(t) as IVirtualDesktopManager;
        }
        catch { }

        _lastDesktopGuid = ReadCurrentDesktopGuid();
        _lastProgmanHandle = Win32Interop.FindWindow("Progman", null);

        _timer = new System.Threading.Timer(_ =>
        {
            if (_disposed) return;
            try { CheckForChanges(); } catch { }
        }, null, 600, 450);
    }

    public bool IsWindowOnCurrentDesktop(IntPtr hwnd)
    {
        if (_vdm is null || hwnd == IntPtr.Zero) return true;
        try
        {
            return _vdm.IsWindowOnCurrentVirtualDesktop(hwnd, out bool onCur) == 0 && onCur;
        }
        catch
        {
            return true;
        }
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
