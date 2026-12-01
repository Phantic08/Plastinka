namespace Plastinka.Host.Native;

/// <summary>
/// Attaches a borderless window behind Windows desktop icons across Windows 10,
/// Windows 11 22H2/23H2 (sibling WorkerW), and Windows 11 24H2/25H2 (26100/26200+ raised desktop),
/// AND shields both Wallpaper and Overlay surfaces from Win+D / 3-finger Show Desktop minimization.
/// </summary>
public static class DesktopWallpaperManager
{
    public readonly record struct WallpaperTarget(
        IntPtr ParentHwnd,
        IntPtr InsertAfterHwnd,
        IntPtr DefViewHwnd,
        IntPtr DefViewHostHwnd,
        bool IsWin11RaisedDesktop);

    private static (IntPtr siblingWorkerW, IntPtr defView, IntPtr defViewHost) FindExistingWorkerW(IntPtr progman)
    {
        IntPtr siblingWorkerW = IntPtr.Zero;
        IntPtr foundDefView = IntPtr.Zero;
        IntPtr foundHost = IntPtr.Zero;

        Win32Interop.EnumWindows((topHandle, _) =>
        {
            var shellView = Win32Interop.FindWindowEx(topHandle, IntPtr.Zero, "SHELLDLL_DefView", null);
            if (shellView != IntPtr.Zero)
            {
                foundDefView = shellView;
                foundHost = topHandle;

                // CRITICAL: On Windows 11 24H2/25H2 (Raised Desktop), SHELLDLL_DefView stays INSIDE Progman
                // (`topHandle == progman`). Never treat an unrelated hidden top-level WorkerW behind Progman
                // as a Strategy 1 wallpaper host — on Win11 24H2+, Progman covers anything behind it!
                if (topHandle != progman)
                {
                    var candidate = Win32Interop.FindWindowEx(IntPtr.Zero, topHandle, "WorkerW", null);
                    if (candidate != IntPtr.Zero && Win32Interop.IsWindowVisible(candidate))
                    {
                        siblingWorkerW = candidate;
                    }
                }
                return false;
            }
            return true;
        }, IntPtr.Zero);

        return (siblingWorkerW, foundDefView, foundHost);
    }

    public static WallpaperTarget ResolveDesktopHost()
    {
        var progman = Win32Interop.FindWindow("Progman", null);
        if (progman == IntPtr.Zero)
            return new WallpaperTarget(IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, false);

        var (siblingWorkerW, defView, defViewHost) = FindExistingWorkerW(progman);

        // If neither classic sibling WorkerW nor raised-desktop child WorkerW is initialized yet,
        // send the 0x052C split message to Progman once.
        var existingChildWorkerW = Win32Interop.FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);
        if (siblingWorkerW == IntPtr.Zero && existingChildWorkerW == IntPtr.Zero)
        {
            Win32Interop.SendMessageTimeout(
                progman, 0x052C, new IntPtr(0x0000000D), new IntPtr(0x00000001),
                Win32Interop.SMTO_NORMAL, 1000, out _);
            Win32Interop.SendMessageTimeout(
                progman, 0x052C, IntPtr.Zero, IntPtr.Zero,
                Win32Interop.SMTO_NORMAL, 1000, out _);

            (siblingWorkerW, defView, defViewHost) = FindExistingWorkerW(progman);
        }

        // Strategy 1 (Win10 / Win11 <= 23H2): visible sibling WorkerW behind the WorkerW hosting SHELLDLL_DefView
        if (siblingWorkerW != IntPtr.Zero)
        {
            return new WallpaperTarget(siblingWorkerW, IntPtr.Zero, defView, defViewHost, false);
        }

        // Strategy 2 (Win11 24H2 / 25H2, builds 26100/26200+):
        // Progman hosts SHELLDLL_DefView (icons, top) and child WorkerW (static wallpaper, bottom).
        // Mounting directly inside Progman immediately AFTER SHELLDLL_DefView puts our window
        // strictly BEHIND icons and ABOVE the static wallpaper!
        var defViewInProgman = Win32Interop.FindWindowEx(progman, IntPtr.Zero, "SHELLDLL_DefView", null);
        var childWorkerW = Win32Interop.FindWindowEx(progman, IntPtr.Zero, "WorkerW", null);

        if (defViewInProgman != IntPtr.Zero)
        {
            return new WallpaperTarget(progman, defViewInProgman, defViewInProgman, progman, true);
        }

        if (childWorkerW != IntPtr.Zero)
        {
            return new WallpaperTarget(childWorkerW, IntPtr.Zero, defView, defViewHost, true);
        }

        return new WallpaperTarget(progman, IntPtr.Zero, defView, defViewHost, false);
    }

    public static bool AttachToDesktop(IntPtr windowHandle, Rectangle screenBounds)
    {
        var target = ResolveDesktopHost();
        if (target.ParentHwnd == IntPtr.Zero)
            return false;

        bool needsReparent = Win32Interop.GetParent(windowHandle) != target.ParentHwnd;

        // When returning from floating/topmost Edit Mode or Overlay Mode, briefly hide the native HWND
        // BEFORE swapping WS_POPUP -> WS_CHILD + WS_EX_LAYERED + SetParent so Win11 24H2/25H2 DComp
        // rebinds the existing WebView2 visual cleanly in ~15ms with ZERO reload and ZERO lost icons!
        if (needsReparent)
        {
            Win32Interop.ShowWindow(windowHandle, Win32Interop.SW_HIDE);

            if (Win32Interop.GetParent(windowHandle) == IntPtr.Zero)
            {
                Win32Interop.SetWindowPos(
                    windowHandle,
                    Win32Interop.HWND_NOTOPMOST,
                    0, 0, 0, 0,
                    Win32Interop.SWP_NOMOVE | Win32Interop.SWP_NOSIZE | Win32Interop.SWP_NOACTIVATE);
                // Clear any owner link (e.g. Progman owner from overlay mode) before SetParent!
                Win32Interop.SetWindowLongPtr(windowHandle, Win32Interop.GWLP_HWNDPARENT, IntPtr.Zero);
            }
        }

        // Configure extended styles & layered alpha BEFORE SetParent/WS_CHILD for Win11 DComp stability
        var exStyle = (uint)Win32Interop.GetWindowLongPtr(windowHandle, Win32Interop.GWL_EXSTYLE).ToInt64();
        exStyle &= ~(Win32Interop.WS_EX_APPWINDOW | Win32Interop.WS_EX_TOPMOST);
        exStyle |= Win32Interop.WS_EX_TOOLWINDOW | Win32Interop.WS_EX_NOACTIVATE;

        if (target.IsWin11RaisedDesktop)
            exStyle |= Win32Interop.WS_EX_LAYERED;
        else
            exStyle &= ~Win32Interop.WS_EX_LAYERED;

        Win32Interop.SetWindowLongPtr(windowHandle, Win32Interop.GWL_EXSTYLE, new IntPtr(exStyle));

        if (target.IsWin11RaisedDesktop)
            Win32Interop.SetLayeredWindowAttributes(windowHandle, 0, 255, Win32Interop.LWA_ALPHA);

        var style = (uint)Win32Interop.GetWindowLongPtr(windowHandle, Win32Interop.GWL_STYLE).ToInt64();
        style &= ~Win32Interop.WS_POPUP;
        style |= Win32Interop.WS_CHILD | Win32Interop.WS_VISIBLE | Win32Interop.WS_CLIPSIBLINGS;
        Win32Interop.SetWindowLongPtr(windowHandle, Win32Interop.GWL_STYLE, new IntPtr(style));

        if (needsReparent)
        {
            Win32Interop.SetParent(windowHandle, target.ParentHwnd);
        }

        var pt = new Win32Interop.POINT { X = screenBounds.Left, Y = screenBounds.Top };
        Win32Interop.ScreenToClient(target.ParentHwnd, ref pt);

        var insertAfter = target.InsertAfterHwnd != IntPtr.Zero ? target.InsertAfterHwnd : Win32Interop.HWND_TOP;
        Win32Interop.SetWindowPos(
            windowHandle,
            insertAfter,
            pt.X,
            pt.Y,
            screenBounds.Width,
            screenBounds.Height,
            Win32Interop.SWP_NOACTIVATE | Win32Interop.SWP_SHOWWINDOW | Win32Interop.SWP_FRAMECHANGED);

        // On Win11 24H2/25H2 Raised Desktop, guarantee SHELLDLL_DefView (icons) stays above our wallpaper child
        if (target.IsWin11RaisedDesktop && target.DefViewHwnd != IntPtr.Zero)
        {
            Win32Interop.SetWindowPos(
                target.DefViewHwnd,
                Win32Interop.HWND_TOP,
                0, 0, 0, 0,
                Win32Interop.SWP_NOMOVE | Win32Interop.SWP_NOSIZE | Win32Interop.SWP_NOACTIVATE);
        }

        // On Win10 / Win11 <= 23H2, ensure the sibling WorkerW stays behind the SHELLDLL_DefView host
        if (!target.IsWin11RaisedDesktop && target.DefViewHostHwnd != IntPtr.Zero && target.DefViewHostHwnd != target.ParentHwnd)
        {
            Win32Interop.SetWindowPos(
                target.ParentHwnd,
                target.DefViewHostHwnd,
                0, 0, 0, 0,
                Win32Interop.SWP_NOMOVE | Win32Interop.SWP_NOSIZE | Win32Interop.SWP_NOACTIVATE);
        }

        Win32Interop.ShowWindow(windowHandle, Win32Interop.SW_SHOWNOACTIVATE);

        if (target.DefViewHwnd != IntPtr.Zero)
        {
            Win32Interop.InvalidateRect(target.DefViewHwnd, IntPtr.Zero, false);
        }

        return true;
    }

    public static void DetachToFloatingMode(IntPtr windowHandle, Rectangle screenBounds, bool topmost)
    {
        Win32Interop.SetParent(windowHandle, IntPtr.Zero);

        var style = (uint)Win32Interop.GetWindowLongPtr(windowHandle, Win32Interop.GWL_STYLE).ToInt64();
        style &= ~Win32Interop.WS_CHILD;
        style |= Win32Interop.WS_POPUP | Win32Interop.WS_VISIBLE;
        Win32Interop.SetWindowLongPtr(windowHandle, Win32Interop.GWL_STYLE, new IntPtr(style));

        var exStyle = (uint)Win32Interop.GetWindowLongPtr(windowHandle, Win32Interop.GWL_EXSTYLE).ToInt64();
        exStyle &= ~(Win32Interop.WS_EX_APPWINDOW | Win32Interop.WS_EX_LAYERED);
        if (!topmost)
            exStyle &= ~Win32Interop.WS_EX_TOPMOST;
        exStyle |= Win32Interop.WS_EX_TOOLWINDOW;
        if (topmost)
            exStyle &= ~Win32Interop.WS_EX_NOACTIVATE;
        else
            exStyle |= Win32Interop.WS_EX_NOACTIVATE;

        Win32Interop.SetWindowLongPtr(windowHandle, Win32Interop.GWL_EXSTYLE, new IntPtr(exStyle));

        // Rainmeter / Desktop Widget trick: owning an overlay window to Progman prevents
        // Win+D and 3-finger touchpad swipe-down ("Show Desktop") from minimizing it!
        if (!topmost)
        {
            var progman = Win32Interop.FindWindow("Progman", null);
            if (progman != IntPtr.Zero)
                Win32Interop.SetWindowLongPtr(windowHandle, Win32Interop.GWLP_HWNDPARENT, progman);
        }
        else
        {
            Win32Interop.SetWindowLongPtr(windowHandle, Win32Interop.GWLP_HWNDPARENT, IntPtr.Zero);
        }

        var zOrder = topmost ? Win32Interop.HWND_TOPMOST : Win32Interop.HWND_BOTTOM;
        var flags = Win32Interop.SWP_SHOWWINDOW | Win32Interop.SWP_FRAMECHANGED;
        if (!topmost) flags |= Win32Interop.SWP_NOACTIVATE;

        Win32Interop.SetWindowPos(
            windowHandle,
            zOrder,
            screenBounds.Left,
            screenBounds.Top,
            screenBounds.Width,
            screenBounds.Height,
            flags);
    }

    private static readonly uint CurrentProcessId = (uint)Environment.ProcessId;

    internal static bool IsPointOverDesktop(Win32Interop.POINT pt)
    {
        var hwnd = Win32Interop.WindowFromPoint(pt);
        if (hwnd == IntPtr.Zero) return false;

        // If Windows is already delivering the click directly to our own window, never double-dispatch via CDP!
        Win32Interop.GetWindowThreadProcessId(hwnd, out uint pid);
        if (pid == CurrentProcessId) return false;

        var cls = Win32Interop.GetWindowClassName(hwnd);
        if (cls is "SysListView32" or "SHELLDLL_DefView" or "Progman" or "WorkerW" or "FolderView")
            return true;

        // Windows 11 24H2/25H2 may host DesktopWindowContentBridge / DirectUIHWND under Progman/WorkerW
        var root = Win32Interop.GetAncestor(hwnd, Win32Interop.GA_ROOT);
        if (root != IntPtr.Zero && root != hwnd)
        {
            var rootCls = Win32Interop.GetWindowClassName(root);
            if (rootCls is "Progman" or "WorkerW")
                return true;
        }

        return false;
    }
}
