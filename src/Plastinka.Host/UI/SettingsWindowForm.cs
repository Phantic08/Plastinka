using System.Runtime.InteropServices;
using System.Text.Json;
using Plastinka.Host.Models;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace Plastinka.Host.UI;

/// <summary>
/// Compact, hide-to-tray Control & Settings window (760x585) rendered via WebView2 with native dark titlebar.
/// Opens on startup so the user immediately sees what is playing on the device, can configure presets/monitors,
/// and can hide it to the system tray anytime while the live desktop stays running.
/// </summary>
public sealed class SettingsWindowForm : Form
{
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    private readonly WebView2 _webView;
    private readonly CoreWebView2Environment _webViewEnv;
    private readonly string _uiDistPath;
    private readonly string? _devUrl;
    private readonly Icon _smallIcon;
    private readonly Icon _bigIcon;

    private volatile bool _webViewReady;
    private volatile bool _allowClose;
    private volatile bool _desiredSuspended;
    private volatile bool _isSuspended;
    private int _suspendSeq;

    public event Action<SettingsWindowForm, ClientCommand>? CommandReceived;
    public event Action<SettingsWindowForm>? Ready;
    public event Action? HiddenToTray;
    public event Action? MinimizedToTaskbar;

    public SettingsWindowForm(
        CoreWebView2Environment webViewEnv,
        string uiDistPath,
        string? devUrl)
    {
        _webViewEnv = webViewEnv;
        _uiDistPath = uiDistPath;
        _devUrl = devUrl;
        _smallIcon = Program.LoadEmbeddedIcon(24);
        _bigIcon = Program.LoadEmbeddedIcon(48);

        Text = "Plastinka";
        Icon = _bigIcon;
        Width = 760;
        Height = 585;
        MinimumSize = new Size(640, 480);
        StartPosition = FormStartPosition.CenterScreen;
        BackColor = Color.FromArgb(13, 14, 17);
        ForeColor = Color.White;
        FormBorderStyle = FormBorderStyle.Sizable;
        MaximizeBox = false;
        ShowInTaskbar = true;

        _webView = new WebView2
        {
            Dock = DockStyle.Fill,
            DefaultBackgroundColor = Color.FromArgb(13, 14, 17)
        };
        Controls.Add(_webView);

        HandleCreated += (_, _) =>
        {
            int dark = 1;
            try { DwmSetWindowAttribute(Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref dark, sizeof(int)); } catch { }
            try
            {
                Plastinka.Host.Native.Win32Interop.SendMessage(Handle, Plastinka.Host.Native.Win32Interop.WM_SETICON, Plastinka.Host.Native.Win32Interop.ICON_SMALL, _smallIcon.Handle);
                Plastinka.Host.Native.Win32Interop.SendMessage(Handle, Plastinka.Host.Native.Win32Interop.WM_SETICON, Plastinka.Host.Native.Win32Interop.ICON_BIG, _bigIcon.Handle);
            }
            catch { }
        };

        FormClosing += (_, e) =>
        {
            if (!_allowClose && e.CloseReason == CloseReason.UserClosing)
            {
                e.Cancel = true;
                HideToTray();
            }
        };

        Resize += (_, _) =>
        {
            if (WindowState == FormWindowState.Minimized)
            {
                SetWebViewSuspended(true);
                MinimizedToTaskbar?.Invoke();
            }
            else if (Visible)
            {
                SetWebViewSuspended(false);
            }
        };

        Load += async (_, _) => await InitializeWebViewAsync();
    }

    private async Task InitializeWebViewAsync()
    {
        try
        {
            await _webView.EnsureCoreWebView2Async(_webViewEnv);
            if (IsDisposed) return;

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

            var query = "?mode=settings";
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
            Ready?.Invoke(this);
        }
        catch (Exception ex)
        {
            Program.LogError("SettingsWindowForm.InitializeWebViewAsync", ex);
        }
    }

    public void ShowAndFocus()
    {
        if (IsDisposed) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(ShowAndFocus); } catch { }
            return;
        }

        if (!Visible) Show();
        if (WindowState == FormWindowState.Minimized)
            WindowState = FormWindowState.Normal;
        SetWebViewSuspended(false);
        BringToFront();
        bool prevTopMost = TopMost;
        try
        {
            // Momentary TopMost toggle reliably lifts the window above Explorer when reopened via Plastinka.exe
            TopMost = true;
            Activate();
            Plastinka.Host.Native.Win32Interop.SetForegroundWindow(Handle);
        }
        catch { }
        finally
        {
            TopMost = prevTopMost;
        }
    }

    /// <summary>
    /// Temporarily hides the Settings window during widget Edit Mode WITHOUT disposing WebView2
    /// or collapsing into the system tray, so exiting Edit Mode restores it in 0ms!
    /// </summary>
    public void TemporaryHide()
    {
        if (IsDisposed) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(TemporaryHide); } catch { }
            return;
        }
        Hide();
        SetWebViewSuspended(true);
    }

    public void HideToTray()
    {
        if (IsDisposed) return;
        if (InvokeRequired)
        {
            try { BeginInvoke(HideToTray); } catch { }
            return;
        }
        Hide();
        SetWebViewSuspended(true);
        HiddenToTray?.Invoke();
    }

    private async void SetWebViewSuspended(bool suspend)
    {
        _desiredSuspended = suspend;
        int seq = Interlocked.Increment(ref _suspendSeq);
        if (!_webViewReady || IsDisposed || _webView.IsDisposed) return;
        try
        {
            var core = _webView.CoreWebView2;
            if (core is null) return;
            if (suspend)
            {
                if (_isSuspended) return;
                bool ok = await core.TrySuspendAsync();
                if (!_desiredSuspended || seq != Volatile.Read(ref _suspendSeq))
                {
                    if (!IsDisposed && !_webView.IsDisposed)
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

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            try { _smallIcon.Dispose(); } catch { }
            try { _bigIcon.Dispose(); } catch { }
        }
        base.Dispose(disposing);
    }

    public void ForceClose()
    {
        _allowClose = true;
        _webViewReady = false;
        if (!IsDisposed)
        {
            try { Close(); } catch { }
        }
    }

    public void SendEnvelope(string type, object? payload)
    {
        if (!_webViewReady || IsDisposed || !IsHandleCreated)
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

    private void PostJsonOnUiThread(string json)
    {
        if (IsDisposed || !_webViewReady || _webView.IsDisposed) return;
        try { _webView.CoreWebView2?.PostWebMessageAsJson(json); } catch { }
    }
}
