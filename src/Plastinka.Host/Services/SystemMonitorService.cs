using System.Runtime.InteropServices;
using Plastinka.Host.Models;
using Plastinka.Host.Native;

namespace Plastinka.Host.Services;

/// <summary>
/// Samples CPU & RAM utilization and detects fullscreen games/apps for 0% GPU/CPU Auto-Pause mode.
/// </summary>
public sealed class SystemMonitorService : IDisposable
{
    private readonly System.Threading.Timer _timer;
    private long _prevIdle, _prevKernel, _prevUser;
    private bool _hasBaseline;
    private bool _autoPauseEnabled = true;
    private bool _lastPausedState;

    public event Action<SystemStatsDto>? StatsUpdated;
    public event Action<bool>? FullscreenPauseChanged;

    public SystemMonitorService()
    {
        _timer = new System.Threading.Timer(_ =>
        {
            try { Sample(); } catch { }
        }, null, 1500, 1500);
    }

    public void SetAutoPauseEnabled(bool enabled)
    {
        _autoPauseEnabled = enabled;
        if (!enabled && _lastPausedState)
        {
            _lastPausedState = false;
            FullscreenPauseChanged?.Invoke(false);
        }
    }

    private void Sample()
    {
        int cpu = SampleCpuPercent();
        var (ramPct, usedGb, totalGb) = SampleMemory();
        bool isFullscreen = _autoPauseEnabled && DetectFullscreenForeignApp();

        if (isFullscreen != _lastPausedState)
        {
            _lastPausedState = isFullscreen;
            FullscreenPauseChanged?.Invoke(isFullscreen);
        }

        StatsUpdated?.Invoke(new SystemStatsDto
        {
            CpuPercent = cpu,
            RamPercent = ramPct,
            RamUsedGb = Math.Round(usedGb, 1),
            RamTotalGb = Math.Round(totalGb, 1),
            IsPausedForFullscreen = isFullscreen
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

    private static bool DetectFullscreenForeignApp()
    {
        // Fast check for D3D exclusive fullscreen games (QUNS_RUNNING_D3D_FULL_SCREEN = 3)
        if (Win32Interop.SHQueryUserNotificationState(out int state) == 0 && state == 3)
            return true;

        var fg = Win32Interop.GetForegroundWindow();
        if (fg == IntPtr.Zero || !Win32Interop.IsWindowVisible(fg)) return false;

        // Never pause when user is interacting with Plastinka itself or Windows Desktop/Shell/Overlays
        Win32Interop.GetWindowThreadProcessId(fg, out uint pid);
        if (pid == (uint)Environment.ProcessId) return false;

        // Ignore transparent/tool overlay windows (NVIDIA overlay, GameBar, tooltips)
        var exStyle = (uint)Win32Interop.GetWindowLongPtr(fg, Win32Interop.GWL_EXSTYLE).ToInt64();
        if ((exStyle & (Win32Interop.WS_EX_TOOLWINDOW | Win32Interop.WS_EX_TRANSPARENT)) != 0)
            return false;

        var cls = Win32Interop.GetWindowClassName(fg);
        if (cls is "Progman" or "WorkerW" or "Shell_TrayWnd" or "Shell_SecondaryTrayWnd" or "SHELLDLL_DefView" or "Windows.UI.Core.CoreWindow")
            return false;

        if (!Win32Interop.GetWindowRect(fg, out var rect)) return false;

        var screen = Screen.FromHandle(fg);
        // True borderless fullscreen coverage on that monitor
        bool coversFull = rect.Left <= screen.Bounds.Left + 2
            && rect.Top <= screen.Bounds.Top + 2
            && rect.Right >= screen.Bounds.Right - 2
            && rect.Bottom >= screen.Bounds.Bottom - 2;

        return coversFull;
    }

    public void Dispose()
    {
        _timer.Dispose();
    }
}
