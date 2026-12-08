using System.Diagnostics;
using System.Runtime.InteropServices;

namespace Plastinka.Host.Native;

public readonly record struct DesktopMouseEvent(
    string Kind, // "move" | "down" | "up" | "wheel"
    string Button, // "none" | "left" | "right"
    int ScreenX,
    int ScreenY,
    int WheelDelta);

/// <summary>
/// Non-intrusive global mouse hook that forwards pointer hover, clicks, and wheel events
/// to wallpaper-embedded WebView2 surfaces only when the cursor is over the Windows desktop.
/// Never swallows Windows desktop events so icons and selection rectangles stay intact.
/// </summary>
public sealed class DesktopMouseHook : IDisposable
{
    private IntPtr _hookId = IntPtr.Zero;
    private Win32Interop.LowLevelMouseProc? _proc;
    private long _lastMoveTicks;
    private bool _leftDown;

    public bool Enabled { get; set; } = true;
    public event Action<DesktopMouseEvent>? MouseEvent;

    public void Start()
    {
        if (_hookId != IntPtr.Zero) return;

        _proc = HookCallback;
        using var curProcess = Process.GetCurrentProcess();
        using var curModule = curProcess.MainModule;
        var moduleHandle = Win32Interop.GetModuleHandle(curModule?.ModuleName);
        _hookId = Win32Interop.SetWindowsHookEx(Win32Interop.WH_MOUSE_LL, _proc, moduleHandle, 0);
    }

    private IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
    {
        if (nCode >= 0 && Enabled)
        {
            int msg = wParam.ToInt32();
            if (msg is Win32Interop.WM_MOUSEMOVE
                or Win32Interop.WM_LBUTTONDOWN
                or Win32Interop.WM_LBUTTONUP
                or Win32Interop.WM_RBUTTONDOWN
                or Win32Interop.WM_RBUTTONUP
                or Win32Interop.WM_MOUSEWHEEL)
            {
                var info = Marshal.PtrToStructure<Win32Interop.MSLLHOOKSTRUCT>(lParam);

                if (msg == Win32Interop.WM_LBUTTONDOWN) _leftDown = true;
                else if (msg == Win32Interop.WM_LBUTTONUP) _leftDown = false;

                bool shouldProcess = true;
                if (msg == Win32Interop.WM_MOUSEMOVE)
                {
                    var now = Environment.TickCount64;
                    int minInterval = _leftDown ? 16 : 36; // ~60 Hz while dragging, ~28 Hz idle hover
                    if (now - _lastMoveTicks < minInterval)
                        shouldProcess = false;
                    else
                        _lastMoveTicks = now;
                }

                if (shouldProcess && DesktopWallpaperManager.IsPointOverDesktop(info.pt))
                {
                    var evt = msg switch
                    {
                        Win32Interop.WM_MOUSEMOVE => new DesktopMouseEvent("move", "none", info.pt.X, info.pt.Y, 0),
                        Win32Interop.WM_LBUTTONDOWN => new DesktopMouseEvent("down", "left", info.pt.X, info.pt.Y, 0),
                        Win32Interop.WM_LBUTTONUP => new DesktopMouseEvent("up", "left", info.pt.X, info.pt.Y, 0),
                        Win32Interop.WM_RBUTTONDOWN => new DesktopMouseEvent("down", "right", info.pt.X, info.pt.Y, 0),
                        Win32Interop.WM_RBUTTONUP => new DesktopMouseEvent("up", "right", info.pt.X, info.pt.Y, 0),
                        Win32Interop.WM_MOUSEWHEEL => new DesktopMouseEvent("wheel", "none", info.pt.X, info.pt.Y, (short)((info.mouseData >> 16) & 0xFFFF)),
                        _ => default
                    };

                    if (!string.IsNullOrEmpty(evt.Kind))
                    {
                        MouseEvent?.Invoke(evt);
                    }
                }
            }
        }

        return Win32Interop.CallNextHookEx(_hookId, nCode, wParam, lParam);
    }

    public void Dispose()
    {
        if (_hookId != IntPtr.Zero)
        {
            Win32Interop.UnhookWindowsHookEx(_hookId);
            _hookId = IntPtr.Zero;
        }
        _proc = null;
    }
}
