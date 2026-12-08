using System.Globalization;
using System.Text.Json;
using Plastinka.Host.Models;
using Plastinka.Host.Native;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Plastinka.Host.UI;

/// <summary>
/// Full-monitor borderless WebView2 desktop surface immune to Win+D / 3-finger swipe minimization
/// and Virtual Desktop switches. Also computes exact Taskbar Safe Area insets for the UI.
/// </summary>
public sealed class DesktopSurfaceForm : Form
{
    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    private readonly WebView2 _webView;
    private readonly string _uiDistPath;
    private readonly string? _devUrl;
    private readonly CoreWebView2Environment _webViewEnv;
    private readonly Queue<DesktopMouseEvent> _mouseQueue = new();
    private bool _drainingMouse;
    private bool _leftMouseDown;

    private volatile bool _webViewReady;
    private volatile bool _closing;
    private volatile bool _isSuspended;
    private volatile bool _desiredSuspended;
    private int _suspendSeq;
    private string _currentMode = "wallpaper"; // "wallpaper" | "overlay" | "edit"
    private double _cachedDpiScale = 1.0;
    private int _cachedOriginX;
    private int _cachedOriginY;
    private bool _geometryValid;

    public Screen TargetScreen { get; private set; }
    public string MonitorId { get; }
    public int MonitorIndex { get; private set; }
    public bool IsPrimaryAudioHost { get; }
    public bool IsSuspended => _isSuspended || _desiredSuspended;

    public event Action<DesktopSurfaceForm, ClientCommand>? CommandReceived;
    public event Action<DesktopSurfaceForm>? SurfaceReady;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            cp.ExStyle |= (int)Win32Interop.WS_EX_TOOLWINDOW;
            return cp;
        }
    }

    public DesktopSurfaceForm(
        Screen screen,
        int monitorIndex,
        string monitorId,
        bool isPrimaryAudioHost,
        CoreWebView2Environment webViewEnv,
        string uiDistPath,
        string? devUrl)
    {
        TargetScreen = screen;
        MonitorIndex = monitorIndex;
        MonitorId = monitorId;
        IsPrimaryAudioHost = isPrimaryAudioHost;
        _webViewEnv = webViewEnv;
        _uiDistPath = uiDistPath;
        _devUrl = devUrl;

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        MinimizeBox = false;
        MaximizeBox = false;
        StartPosition = FormStartPosition.Manual;
        Bounds = screen.Bounds;
        BackColor = Color.FromArgb(6, 7, 11);
        DoubleBuffered = true;
        Text = $"Plastinka Desktop [{monitorIndex + 1}]";

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(6, 7, 11)
        };
        Controls.Add(_webView);

        FormClosing += (_, _) =>
        {
            _closing = true;
            _webViewReady = false;
        };

        Move += (_, _) => _geometryValid = false;
        Resize += (_, _) => _geometryValid = false;
        DpiChanged += (_, _) => _geometryValid = false;
        Load += async (_, _) => await InitializeWebViewAsync();
    }

    private void EnsureCachedGeometry()
    {
        if (_geometryValid) return;
        _cachedDpiScale = GetMonitorDpiScale();
        _cachedOriginX = TargetScreen.Bounds.Left;
        _cachedOriginY = TargetScreen.Bounds.Top;
        if (IsHandleCreated && Win32Interop.GetWindowRect(Handle, out var rect) && rect.Width > 0 && rect.Height > 0)
        {
            _cachedOriginX = rect.Left;
            _cachedOriginY = rect.Top;
        }
        _geometryValid = true;
    }

    /// <summary>
    /// Blocks Windows Win+D / 3-finger touchpad swipe-down from minimizing our desktop surface.
    /// </summary>
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Win32Interop.WM_SYSCOMMAND)
        {
            int cmd = m.WParam.ToInt32() & 0xFFF0;
            if (cmd == Win32Interop.SC_MINIMIZE)
            {
                return; // Never minimize the desktop layer!
            }
        }
        base.WndProc(ref m);
    }

    private double GetMonitorDpiScale()
    {
        uint dpi = 0;
        try
        {
            if (IsHandleCreated) dpi = Win32Interop.GetDpiForWindow(Handle);
        }
        catch { }
        if (dpi < 96) dpi = (uint)Math.Max(96, DeviceDpi);
        return Math.Max(1.0, dpi / 96.0);
    }

    public object GetSafeAreaLogicalPixels()
    {
        double scale = GetMonitorDpiScale();
        var b = TargetScreen.Bounds;
        var w = TargetScreen.WorkingArea;
        return new
        {
            top = Math.Max(0, Math.Round((w.Top - b.Top) / scale)),
            left = Math.Max(0, Math.Round((w.Left - b.Left) / scale)),
            right = Math.Max(0, Math.Round((b.Right - w.Right) / scale)),
            bottom = Math.Max(0, Math.Round((b.Bottom - w.Bottom) / scale))
        };
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            await _webView.EnsureCoreWebView2Async(_webViewEnv);
            if (_closing || IsDisposed) return;

            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreDevToolsEnabled = !string.IsNullOrEmpty(_devUrl);

            core.WebMessageReceived += (_, e) =>
            {
                try
                {
                    var cmd = JsonSerializer.Deserialize<ClientCommand>(e.WebMessageAsJson, JsonOpts);
                    if (cmd is not null)
                        CommandReceived?.Invoke(this, cmd);
                }
                catch { }
            };

            var query = $"?mode=surface&monitorId={Uri.EscapeDataString(MonitorId)}&monitorIndex={MonitorIndex}&primaryAudio={(IsPrimaryAudioHost ? "1" : "0")}";

            if (!string.IsNullOrEmpty(_devUrl))
            {
                core.Navigate(_devUrl.TrimEnd('/') + "/" + query);
            }
            else
            {
                core.SetVirtualHostNameToFolderMapping(
                    "plastinka.local",
                    _uiDistPath,
                    CoreWebView2HostResourceAccessKind.Allow);
                core.Navigate("https://plastinka.local/index.html" + query);
            }

            _webViewReady = true;
            _geometryValid = false;
            ApplySurfaceMode(_currentMode);
            if (_desiredSuspended)
                SetWebViewSuspended(true);
            SurfaceReady?.Invoke(this);
        }
        catch (Exception ex)
        {
            Program.LogError("DesktopSurfaceForm.InitializeWebViewAsync", ex);
        }
    }

    public void UpdateScreen(Screen screen, int? newMonitorIndex = null)
    {
        TargetScreen = screen;
        if (newMonitorIndex.HasValue)
        {
            MonitorIndex = newMonitorIndex.Value;
            Text = $"Рабочий стол [{MonitorIndex + 1}]";
        }
        _geometryValid = false;
        ApplySurfaceMode(_currentMode);
        SendEnvelope("safeArea", GetSafeAreaLogicalPixels());
    }

    /// <summary>
    /// Verifies surface health after Win+D (3-finger swipe down) or Virtual Desktop swipe (Win+Ctrl+Left/Right).
    /// Instantly restores visibility & desktop parenting without ever restarting the app.
    /// </summary>
    public void EnsureDesktopHealth(bool forceReattach = false)
    {
        if (_closing || IsDisposed || !IsHandleCreated || _currentMode == "edit") return;
        if (InvokeRequired)
        {
            try { BeginInvoke(() => EnsureDesktopHealth(forceReattach)); } catch { }
            return;
        }

        try
        {
            bool minimized = WindowState == FormWindowState.Minimized || Win32Interop.IsIconic(Handle);
            bool hidden = !Visible || !Win32Interop.IsWindowVisible(Handle);
            bool detached = _currentMode == "wallpaper" && Win32Interop.GetParent(Handle) == IntPtr.Zero;

            if (forceReattach || minimized || hidden || detached)
            {
                if (WindowState == FormWindowState.Minimized)
                    WindowState = FormWindowState.Normal;

                ApplySurfaceMode(_currentMode);

                if (_webViewReady && !_webView.IsDisposed)
                {
                    _webView.Width = Math.Max(100, ClientSize.Width - 1);
                    _webView.Width = ClientSize.Width;
                    Invalidate(true);
                }
            }
        }
        catch (Exception ex)
        {
            Program.LogError("DesktopSurfaceForm.EnsureDesktopHealth", ex);
        }
    }

    public void ApplySurfaceMode(string mode)
    {
        string prevMode = _currentMode;
        _currentMode = mode;
        if (_closing || IsDisposed || !IsHandleCreated) return;

        if (InvokeRequired)
        {
            try { BeginInvoke(() => ApplySurfaceMode(mode)); } catch { }
            return;
        }

        try
        {
            switch (mode)
            {
                case "edit":
                    DesktopWallpaperManager.DetachToFloatingMode(Handle, TargetScreen.Bounds, topmost: true);
                    Activate();
                    _webView.Focus();
                    break;

                case "overlay":
                    DesktopWallpaperManager.DetachToFloatingMode(Handle, TargetScreen.Bounds, topmost: false);
                    break;

                default: // "wallpaper"
                    bool ok = DesktopWallpaperManager.AttachToDesktop(Handle, TargetScreen.Bounds);
                    if (!ok)
                    {
                        DesktopWallpaperManager.DetachToFloatingMode(Handle, TargetScreen.Bounds, topmost: false);
                    }
                    break;
            }

            _geometryValid = false;
            // Gently nudge WebView2 DComp visual tree when changing window parenting (instant, zero reload!)
            if (prevMode != mode && _webViewReady && !_webView.IsDisposed && ClientSize.Width > 100)
            {
                _webView.Width = ClientSize.Width - 1;
                _webView.Width = ClientSize.Width;
                Invalidate(true);
            }
        }
        catch (Exception ex)
        {
            Program.LogError("DesktopSurfaceForm.ApplySurfaceMode", ex);
        }
    }

    public void SendEnvelope(string type, object? payload)
    {
        if (!_webViewReady || _closing || IsDisposed || !IsHandleCreated)
            return;

        string json;
        try
        {
            json = JsonSerializer.Serialize(new HostEnvelope { Type = type, Payload = payload }, JsonOpts);
        }
        catch
        {
            return;
        }

        if (InvokeRequired)
        {
            try { BeginInvoke(PostJsonOnUiThread, json); } catch { }
        }
        else
        {
            PostJsonOnUiThread(json);
        }
    }

    /// <summary>Must only be called from the UI thread (used by batched BroadcastAll).</summary>
    public void PostJsonDirectOnUi(string json) => PostJsonOnUiThread(json);

    /// <summary>Must only be called from the UI thread (used by batched spectrum delivery).</summary>
    public void PostRawDirectOnUi(string message)
    {
        if (_isSuspended || _desiredSuspended) return;
        PostRawOnUiThread(message);
    }

    public static string SerializeEnvelope(string type, object? payload)
        => JsonSerializer.Serialize(new HostEnvelope { Type = type, Payload = payload }, JsonOpts);

    private void PostJsonOnUiThread(string json)
    {
        if (_closing || IsDisposed || !_webViewReady || _webView.IsDisposed)
            return;

        try { _webView.CoreWebView2?.PostWebMessageAsJson(json); } catch { }
    }

    private void PostRawOnUiThread(string message)
    {
        if (_closing || IsDisposed || !_webViewReady || _webView.IsDisposed)
            return;

        try { _webView.CoreWebView2?.PostWebMessageAsString(message); } catch { }
    }

    public async void SetWebViewSuspended(bool suspend)
    {
        _desiredSuspended = suspend;
        int seq = Interlocked.Increment(ref _suspendSeq);
        if (!_webViewReady || _closing || IsDisposed || _webView.IsDisposed) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(() => ApplySuspendOnUi(suspend, seq)); } catch { }
            return;
        }
        await ApplySuspendOnUiAsync(suspend, seq);
    }

    private async void ApplySuspendOnUi(bool suspend, int seq)
        => await ApplySuspendOnUiAsync(suspend, seq);

    private async Task ApplySuspendOnUiAsync(bool suspend, int seq)
    {
        if (_closing || IsDisposed || !_webViewReady || _webView.IsDisposed) return;
        if (seq != Volatile.Read(ref _suspendSeq)) return;
        try
        {
            var core = _webView.CoreWebView2;
            if (core is null) return;
            if (suspend)
            {
                if (_isSuspended) return;
                bool ok = await core.TrySuspendAsync();
                // Guard against race: if Resume() was requested while TrySuspendAsync() was awaiting, resume immediately!
                if (!_desiredSuspended || seq != Volatile.Read(ref _suspendSeq))
                {
                    if (!_closing && !IsDisposed && !_webView.IsDisposed)
                    {
                        try { core.Resume(); } catch { }
                    }
                    _isSuspended = false;
                }
                else
                {
                    _isSuspended = ok;
                }
            }
            else
            {
                core.Resume();
                _isSuspended = false;
            }
        }
        catch { }
    }

    public void ForwardDesktopMouse(DesktopMouseEvent evt)
    {
        if (!_webViewReady || _closing || _isSuspended || _desiredSuspended || _currentMode != "wallpaper" || IsDisposed || !IsHandleCreated)
            return;

        if (!TargetScreen.Bounds.Contains(evt.ScreenX, evt.ScreenY))
            return;

        try { BeginInvoke(() => EnqueueMouseOnUiThread(evt)); } catch { }
    }

    private void EnqueueMouseOnUiThread(DesktopMouseEvent evt)
    {
        if (_closing || IsDisposed || !_webViewReady || _webView.IsDisposed)
            return;

        // Avoid backlog of move events while NEVER dropping clicks or wheel events!
        if (evt.Kind == "move" && _mouseQueue.Count > 1)
            return;

        // Prioritize clicks immediately by dropping stale pending move events ahead of them
        if (evt.Kind is "down" or "up" && _mouseQueue.Count > 0)
        {
            int count = _mouseQueue.Count;
            for (int i = 0; i < count; i++)
            {
                var queued = _mouseQueue.Dequeue();
                if (queued.Kind != "move")
                    _mouseQueue.Enqueue(queued);
            }
        }

        _mouseQueue.Enqueue(evt);
        if (!_drainingMouse)
            _ = DrainMouseQueueAsync();
    }

    private async Task DrainMouseQueueAsync()
    {
        _drainingMouse = true;
        try
        {
            while (_mouseQueue.Count > 0 && !_closing && !IsDisposed && _webViewReady && !_webView.IsDisposed)
            {
                var evt = _mouseQueue.Dequeue();
                var core = _webView.CoreWebView2;
                if (core is null) break;

                EnsureCachedGeometry();
                double localX = (evt.ScreenX - _cachedOriginX) / _cachedDpiScale;
                double localY = (evt.ScreenY - _cachedOriginY) / _cachedDpiScale;

                try
                {
                    if (evt.Kind == "down")
                    {
                        if (evt.Button == "left") _leftMouseDown = true;
                        int buttons = evt.Button == "right" ? 2 : 1;
                        // Ensure Blink updates hover target right before mousePressed
                        string moveJson = string.Create(CultureInfo.InvariantCulture,
                            $"{{\"type\":\"mouseMoved\",\"x\":{localX:F1},\"y\":{localY:F1},\"button\":\"none\",\"buttons\":0}}");
                        await core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", moveJson);

                        string downJson = string.Create(CultureInfo.InvariantCulture,
                            $"{{\"type\":\"mousePressed\",\"x\":{localX:F1},\"y\":{localY:F1},\"button\":\"{evt.Button}\",\"buttons\":{buttons},\"clickCount\":1}}");
                        await core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", downJson);
                    }
                    else if (evt.Kind == "up")
                    {
                        if (evt.Button == "left") _leftMouseDown = false;
                        string upJson = string.Create(CultureInfo.InvariantCulture,
                            $"{{\"type\":\"mouseReleased\",\"x\":{localX:F1},\"y\":{localY:F1},\"button\":\"{evt.Button}\",\"buttons\":0,\"clickCount\":1}}");
                        await core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", upJson);
                    }
                    else if (evt.Kind == "move")
                    {
                        int buttons = _leftMouseDown ? 1 : 0;
                        string btn = _leftMouseDown ? "left" : "none";
                        string moveJson = string.Create(CultureInfo.InvariantCulture,
                            $"{{\"type\":\"mouseMoved\",\"x\":{localX:F1},\"y\":{localY:F1},\"button\":\"{btn}\",\"buttons\":{buttons}}}");
                        await core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", moveJson);
                    }
                    else if (evt.Kind == "wheel")
                    {
                        string wheelJson = string.Create(CultureInfo.InvariantCulture,
                            $"{{\"type\":\"mouseWheel\",\"x\":{localX:F1},\"y\":{localY:F1},\"deltaX\":0,\"deltaY\":{-evt.WheelDelta}}}");
                        await core.CallDevToolsProtocolMethodAsync("Input.dispatchMouseEvent", wheelJson);
                    }
                }
                catch { }
            }
        }
        finally
        {
            _drainingMouse = false;
        }
    }
}
