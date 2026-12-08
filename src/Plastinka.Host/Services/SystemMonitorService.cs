using System.Runtime.InteropServices;
using Plastinka.Host.Models;
using Plastinka.Host.Native;

namespace Plastinka.Host.Services;

/// <summary>
/// Samples CPU & RAM utilization (only when enabled) and detects per-monitor occlusion
/// (D3D exclusive fullscreen, borderless fullscreen, and maximized opaque windows)
/// so hidden wallpaper surfaces on dual monitors pause at 0% GPU/CPU.
/// </summary>
public sealed class SystemMonitorService : IDisposable
{
    private readonly System.Threading.Timer _timer;
    private long _prevIdle, _prevKernel, _prevUser;
    private bool _hasBaseline;
    private volatile bool _autoPauseEnabled = true;
    private volatile bool _statsEnabled;
    private HashSet<string> _lastOccluded = new(StringComparer.OrdinalIgnoreCase);

    public event Action<SystemStatsDto>? StatsUpdated;
    public event Action<IReadOnlySet<string>>? OccludedMonitorsChanged;

    public SystemMonitorService()
    {
        _timer = new System.Threading.Timer(_ =>
        {
            try { Sample(); } catch { }
        }, null, 1200, 1200);
    }

    public void SetAutoPauseEnabled(bool enabled)
    {
        _autoPauseEnabled = enabled;
        if (!enabled && _lastOccluded.Count > 0)
        {
            _lastOccluded = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            OccludedMonitorsChanged?.Invoke(_lastOccluded);
        }
    }

    public void SetStatsEnabled(bool enabled)
    {
        _statsEnabled = enabled;
    }

    private void Sample()
    {
        var occluded = _autoPauseEnabled
            ? DetectOccludedMonitors()
            : new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        if (!occluded.SetEquals(_lastOccluded))
        {
            _lastOccluded = occluded;
            OccludedMonitorsChanged?.Invoke(occluded);
        }

        if (!_statsEnabled)
            return;

        int cpu = SampleCpuPercent();
        var (ramPct, usedGb, totalGb) = SampleMemory();

        StatsUpdated?.Invoke(new SystemStatsDto
        {
            CpuPercent = cpu,
            RamPercent = ramPct,
            RamUsedGb = Math.Round(usedGb, 1),
            RamTotalGb = Math.Round(totalGb, 1),
            IsPausedForFullscreen = occluded.Count > 0
        });
    }

    private int SampleCpuPercent()
    {
        if (!Win32Interop.GetSystemTimes(out long idle, out long kernel, out long user))
            return 0;

        if (!_hasBaseline)
        {
            _prevIdle = idle;
            _prevKernel = kernel;
            _prevUser = user;
            _hasBaseline = true;
            return 0;
        }

        long dIdle = idle - _prevIdle;
        long dKernel = kernel - _prevKernel;
        long dUser = user - _prevUser;

        _prevIdle = idle;
        _prevKernel = kernel;
        _prevUser = user;

        long total = dKernel + dUser;
        if (total <= 0) return 0;

        double usage = (double)(total - dIdle) * 100.0 / total;
        return Math.Clamp((int)Math.Round(usage), 0, 100);
    }

    private static (int Percent, double UsedGb, double TotalGb) SampleMemory()
    {
        var mem = new Win32Interop.MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<Win32Interop.MEMORYSTATUSEX>() };
        if (!Win32Interop.GlobalMemoryStatusEx(ref mem))
            return (0, 0, 0);

        double totalGb = mem.ullTotalPhys / (1024.0 * 1024.0 * 1024.0);
        double usedGb = (mem.ullTotalPhys - mem.ullAvailPhys) / (1024.0 * 1024.0 * 1024.0);
        return ((int)mem.dwMemoryLoad, usedGb, totalGb);
    }

    private static HashSet<string> DetectOccludedMonitors()
    {
        var screens = Screen.AllScreens;
        var occluded = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        if (screens.Length == 0) return occluded;

        // D3D exclusive fullscreen game: pause ALL monitors to free GPU/VRAM for the game
        if (Win32Interop.SHQueryUserNotificationState(out int state) == 0 && state == 3)
        {
            foreach (var s in screens) occluded.Add(s.DeviceName);
            return occluded;
        }

        uint selfPid = (uint)Environment.ProcessId;
        Win32Interop.EnumWindows((hwnd, _) =>
        {
            if (occluded.Count >= screens.Length)
                return false;

            if (!Win32Interop.IsWindowVisible(hwnd) || Win32Interop.IsIconic(hwnd))
                return true;

            Win32Interop.GetWindowThreadProcessId(hwnd, out uint pid);
            if (pid == selfPid || pid == 0)
                return true;

            // Skip DWM-cloaked windows (suspended UWP apps & windows on other virtual desktops)
            if (Win32Interop.DwmGetWindowAttribute(hwnd, Win32Interop.DWMWA_CLOAKED, out int cloaked, sizeof(int)) == 0 && cloaked != 0)
                return true;

            uint exStyle = (uint)Win32Interop.GetWindowLongPtr(hwnd, Win32Interop.GWL_EXSTYLE).ToInt64();
            if ((exStyle & (Win32Interop.WS_EX_TOOLWINDOW | Win32Interop.WS_EX_TRANSPARENT)) != 0)
                return true;

            // Skip semi-transparent overlays (e.g. NVIDIA overlay, GameBar, translucent widgets)
            if ((exStyle & Win32Interop.WS_EX_LAYERED) != 0 &&
                Win32Interop.GetLayeredWindowAttributes(hwnd, out uint _, out byte alpha, out uint flags) &&
                (flags & Win32Interop.LWA_ALPHA) != 0 &&
                alpha < 220)
            {
                return true;
            }

            if (!Win32Interop.GetWindowRect(hwnd, out var rect) || rect.Width < 320 || rect.Height < 200)
                return true;

            var cls = Win32Interop.GetWindowClassName(hwnd);
            if (cls is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd"
                or "SHELLDLL_DefView" or "Windows.UI.Core.CoreWindow" or "EdgeUiInputTopWndClass"
                or "NativeHWNDHost" or "DummyDWMListenerWindow")
            {
                return true;
            }

            foreach (var s in screens)
            {
                if (occluded.Contains(s.DeviceName)) continue;

                var wa = s.WorkingArea;
                long waArea = (long)Math.Max(1, wa.Width) * Math.Max(1, wa.Height);
                int ix0 = Math.Max(rect.Left, wa.Left);
                int iy0 = Math.Max(rect.Top, wa.Top);
                int ix1 = Math.Min(rect.Right, wa.Right);
                int iy1 = Math.Min(rect.Bottom, wa.Bottom);
                if (ix1 > ix0 && iy1 > iy0)
                {
                    long inter = (long)(ix1 - ix0) * (iy1 - iy0);
                    if (inter * 100 >= waArea * 96)
                    {
                        occluded.Add(s.DeviceName);
                    }
                }
            }

            return occluded.Count < screens.Length;
        }, IntPtr.Zero);

        return occluded;
    }

    public void Dispose()
    {
        _timer.Dispose();
    }
}
