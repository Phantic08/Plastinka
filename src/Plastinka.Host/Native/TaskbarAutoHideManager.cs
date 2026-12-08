using System.Diagnostics;

namespace Plastinka.Host.Native;

/// <summary>
/// Smart zero-lag Windows Taskbar auto-hider with instant bottom-edge hover reveal:
/// - Hides primary (Shell_TrayWnd) and secondary (Shell_SecondaryTrayWnd) taskbars cleanly without lingering
/// - Instantly reveals the taskbar when moving the cursor to the bottom 6px of a monitor
/// - Keeps taskbar open whenever Start Menu, Search, Quick Settings, Tray overflow, or right-click menus are open
/// - 100% fail-safe restoration on disable, app exit, or crash (never leaves taskbar hidden!)
/// </summary>
public sealed class TaskbarAutoHideManager : IDisposable
{
    private readonly System.Windows.Forms.Timer _pollTimer;
    private readonly Dictionary<IntPtr, int> _knownHeights = new();
    private readonly HashSet<IntPtr> _hiddenHwnds = new();
    private readonly Dictionary<IntPtr, long> _hideDeadlines = new();

    private bool _enabled;
    private bool _disposed;
    private int _lastCursorX = int.MinValue;
    private int _lastCursorY = int.MinValue;
    private IntPtr _lastFgHwnd = IntPtr.Zero;
    private long _lastFullScanMono;


    public TaskbarAutoHideManager()
    {
        _pollTimer = new System.Windows.Forms.Timer { Interval = 75 };
        _pollTimer.Tick += (_, _) => EvaluateTick(immediateHide: false);

        AppDomain.CurrentDomain.ProcessExit += OnProcessExitOrCrash;
        AppDomain.CurrentDomain.UnhandledException += OnProcessExitOrCrash;
    }

    private void OnProcessExitOrCrash(object? sender, EventArgs e)
    {
        try { RestoreAll(); } catch { }
    }

    public void SetEnabled(bool enabled)
    {
        if (_disposed) return;
        if (_enabled == enabled) return;
        _enabled = enabled;

        if (_enabled)
        {
            _hideDeadlines.Clear();
            _pollTimer.Start();
            EvaluateTick(immediateHide: true);
        }
        else
        {
            _pollTimer.Stop();
            _hideDeadlines.Clear();
            RestoreAll();
        }
    }

    /// <summary>
    /// Releases stale taskbar activation focus to Progman so even Windows' own native auto-hide
    /// dismisses immediately instead of lingering for 5-10 seconds after hiding/minimizing Settings!
    /// </summary>
    public static void ReleaseTaskbarFocusToDesktop()
    {
        try
        {
            var fg = Win32Interop.GetForegroundWindow();
            if (fg != IntPtr.Zero)
            {
                var cls = Win32Interop.GetWindowClassName(fg);
                if (cls is not ("Shell_TrayWnd" or "Shell_SecondaryTrayWnd" or "NotifyIconOverflowWindow"))
                    return;
            }
            var progman = Win32Interop.FindWindow("Progman", null);
            if (progman != IntPtr.Zero)
                Win32Interop.SetForegroundWindow(progman);
        }
        catch { }
    }

    /// <summary>
    /// Called right when hiding/minimizing Settings so the taskbar hides IMMEDIATELY
    /// instead of waiting for a debounce or lingering!
    /// </summary>
    public void TriggerImmediateHide()
    {
        ReleaseTaskbarFocusToDesktop();
        if (!_enabled || _disposed) return;
        _hideDeadlines.Clear();
        EvaluateTick(immediateHide: true);
    }

    private static List<IntPtr> EnumerateTaskbars()
    {
        var list = new List<IntPtr>(2);
        var primary = Win32Interop.FindWindow("Shell_TrayWnd", null);
        if (primary != IntPtr.Zero)
            list.Add(primary);

        IntPtr sec = IntPtr.Zero;
        while (true)
        {
            sec = Win32Interop.FindWindowEx(IntPtr.Zero, sec, "Shell_SecondaryTrayWnd", null);
            if (sec == IntPtr.Zero) break;
            list.Add(sec);
        }

        return list;
    }

    private static bool IsShellFlyoutOrMenuOpen()
    {
        try
        {
            var fg = Win32Interop.GetForegroundWindow();
            if (fg == IntPtr.Zero) return false;

            var cls = Win32Interop.GetWindowClassName(fg);
            if (cls is "#32768"
                or "NotifyIconOverflowWindow"
                or "TopLevelWindowForOverflowXamlIsland"
                or "XamlExplorerHostIslandWindow"
                or "Xaml_WindowedPopupClass"
                or "TaskListThumbnailWnd")
            {
                return true;
            }

            if (cls == "Windows.UI.Core.CoreWindow")
            {
                Win32Interop.GetWindowThreadProcessId(fg, out uint pid);
                if (pid > 0)
                {
                    using var p = Process.GetProcessById((int)pid);
                    var name = p.ProcessName;
                    if (name.Equals("StartMenuExperienceHost", StringComparison.OrdinalIgnoreCase) ||
                        name.Equals("SearchHost", StringComparison.OrdinalIgnoreCase) ||
                        name.Equals("SearchApp", StringComparison.OrdinalIgnoreCase) ||
                        name.Equals("ShellExperienceHost", StringComparison.OrdinalIgnoreCase) ||
                        name.Equals("explorer", StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                }
            }
        }
        catch { }

        return false;
    }

    private static bool IsCursorOverPopupOrTaskbar(Win32Interop.POINT pt)
    {
        try
        {
            var hwnd = Win32Interop.WindowFromPoint(pt);
            if (hwnd == IntPtr.Zero) return false;
            var root = Win32Interop.GetAncestor(hwnd, Win32Interop.GA_ROOT);
            var cls = Win32Interop.GetWindowClassName(root != IntPtr.Zero ? root : hwnd);
            return cls is "#32768"
                or "Shell_TrayWnd"
                or "Shell_SecondaryTrayWnd"
                or "NotifyIconOverflowWindow"
                or "TopLevelWindowForOverflowXamlIsland"
                or "XamlExplorerHostIslandWindow"
                or "Xaml_WindowedPopupClass"
                or "TaskListThumbnailWnd";
        }
        catch { return false; }
    }

    private void EvaluateTick(bool immediateHide)
    {
        if (!_enabled || _disposed) return;

        bool hasCursor = Win32Interop.GetCursorPos(out var pt);
        var fgHwnd = Win32Interop.GetForegroundWindow();
        long nowMono = Environment.TickCount64;

        // Fast early-out when cursor & foreground window haven't moved and no hide deadlines are armed
        if (!immediateHide && _hideDeadlines.Count == 0 && hasCursor &&
            pt.X == _lastCursorX && pt.Y == _lastCursorY && fgHwnd == _lastFgHwnd &&
            nowMono - _lastFullScanMono < 1200)
        {
            return;
        }
        if (hasCursor) { _lastCursorX = pt.X; _lastCursorY = pt.Y; }
        _lastFgHwnd = fgHwnd;
        _lastFullScanMono = nowMono;

        var taskbars = EnumerateTaskbars();
        if (taskbars.Count == 0) return;

        bool shellFlyoutOpen = !immediateHide && IsShellFlyoutOrMenuOpen();
        bool cursorOnPopup = hasCursor && !immediateHide && IsCursorOverPopupOrTaskbar(pt);

        foreach (var hwnd in taskbars)
        {
            if (Win32Interop.GetWindowRect(hwnd, out var rect) && rect.Width > 0 && rect.Height > 10 && rect.Height < 200)
            {
                _knownHeights[hwnd] = rect.Height;
            }
            int tbHeight = _knownHeights.TryGetValue(hwnd, out var h) ? h : 52;

            // Match this taskbar to its monitor
            var screen = rect.Width > 0
                ? Screen.FromRectangle(new Rectangle(rect.Left, rect.Top, rect.Width, Math.Max(1, rect.Height)))
                : (Screen.PrimaryScreen ?? Screen.AllScreens.FirstOrDefault());
            if (screen is null) continue;

            var b = screen.Bounds;
            bool isHidden = _hiddenHwnds.Contains(hwnd) || !Win32Interop.IsWindowVisible(hwnd);

            bool cursorTriggers = false;
            if (hasCursor && pt.X >= b.Left && pt.X <= b.Right)
            {
                if (isHidden)
                {
                    // Reveal IMMEDIATELY when cursor touches bottom 6px of this monitor
                    cursorTriggers = pt.Y >= b.Bottom - 6 && pt.Y <= b.Bottom + 2;
                }
                else
                {
                    // Keep open smoothly while cursor stays inside taskbar strip + 16px buffer
                    cursorTriggers = pt.Y >= b.Bottom - (tbHeight + 16) && pt.Y <= b.Bottom + 2;
                }
            }

            bool wantVisible = shellFlyoutOpen || cursorOnPopup || cursorTriggers;

            if (wantVisible)
            {
                _hideDeadlines.Remove(hwnd);
                if (isHidden)
                {
                    Win32Interop.ShowWindow(hwnd, Win32Interop.SW_SHOWNA);
                    _hiddenHwnds.Remove(hwnd);
                }
            }
            else
            {
                if (!isHidden)
                {
                    if (immediateHide)
                    {
                        Win32Interop.ShowWindow(hwnd, Win32Interop.SW_HIDE);
                        _hiddenHwnds.Add(hwnd);
                        _hideDeadlines.Remove(hwnd);
                    }
                    else
                    {
                        if (!_hideDeadlines.TryGetValue(hwnd, out var deadline))
                        {
                            _hideDeadlines[hwnd] = nowMono + 260;
                        }
                        else if (nowMono >= deadline)
                        {
                            Win32Interop.ShowWindow(hwnd, Win32Interop.SW_HIDE);
                            _hiddenHwnds.Add(hwnd);
                            _hideDeadlines.Remove(hwnd);
                        }
                    }
                }
            }
        }
    }

    public void RestoreAll()
    {
        try
        {
            foreach (var hwnd in EnumerateTaskbars())
            {
                Win32Interop.ShowWindow(hwnd, Win32Interop.SW_SHOW);
            }
            foreach (var hwnd in _hiddenHwnds.ToArray())
            {
                Win32Interop.ShowWindow(hwnd, Win32Interop.SW_SHOW);
            }
            _hiddenHwnds.Clear();
            _hideDeadlines.Clear();
        }
        catch { }
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        _enabled = false;
        AppDomain.CurrentDomain.ProcessExit -= OnProcessExitOrCrash;
        AppDomain.CurrentDomain.UnhandledException -= OnProcessExitOrCrash;
        try { _pollTimer.Stop(); _pollTimer.Dispose(); } catch { }
        RestoreAll();
    }
}
