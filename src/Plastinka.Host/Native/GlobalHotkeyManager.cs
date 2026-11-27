namespace Plastinka.Host.Native;

public sealed class GlobalHotkeyWindow : NativeWindow, IDisposable
{
    public const int HOTKEY_EDIT_MODE = 1001;
    public const int HOTKEY_SPOTLIGHT = 1002;
    public const int HOTKEY_NEXT_PRESET = 1003;

    public event Action<int>? HotkeyPressed;

    public GlobalHotkeyWindow()
    {
        CreateHandle(new CreateParams());

        // Ctrl + Shift + A -> Toggle Interactive / Customizer Mode
        Win32Interop.RegisterHotKey(Handle, HOTKEY_EDIT_MODE,
            Win32Interop.MOD_CONTROL | Win32Interop.MOD_SHIFT | Win32Interop.MOD_NOREPEAT,
            (uint)Keys.A);

        // Ctrl + Shift + Space -> Spotlight Track Search
        Win32Interop.RegisterHotKey(Handle, HOTKEY_SPOTLIGHT,
            Win32Interop.MOD_CONTROL | Win32Interop.MOD_SHIFT | Win32Interop.MOD_NOREPEAT,
            (uint)Keys.Space);

        // Ctrl + Shift + P -> Next Visual Preset
        Win32Interop.RegisterHotKey(Handle, HOTKEY_NEXT_PRESET,
            Win32Interop.MOD_CONTROL | Win32Interop.MOD_SHIFT | Win32Interop.MOD_NOREPEAT,
            (uint)Keys.P);
    }

    protected override void WndProc(ref Message m)
    {
        if (m.Msg == Win32Interop.WM_HOTKEY)
        {
            HotkeyPressed?.Invoke(m.WParam.ToInt32());
        }
        base.WndProc(ref m);
    }

    public void Dispose()
    {
        if (Handle != IntPtr.Zero)
        {
            Win32Interop.UnregisterHotKey(Handle, HOTKEY_EDIT_MODE);
            Win32Interop.UnregisterHotKey(Handle, HOTKEY_SPOTLIGHT);
            Win32Interop.UnregisterHotKey(Handle, HOTKEY_NEXT_PRESET);
            DestroyHandle();
        }
    }
}
