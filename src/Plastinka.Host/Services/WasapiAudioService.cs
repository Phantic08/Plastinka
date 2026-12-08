using System.Globalization;
using System.Text;
using Microsoft.Win32;
using NAudio.CoreAudioApi;
using NAudio.Dsp;
using NAudio.Wave;

namespace Plastinka.Host.Services;

/// <summary>
/// Ultra-low-latency, self-healing WASAPI Loopback audio analyzer:
/// - Custom LowLatencyLoopbackCapture with 16ms WASAPI buffer (8ms capture cycle)
/// - Auto-recovers when Windows switches default audio device (headphones/Bluetooth) or wakes from sleep!
/// - NaN/Infinity immune filter state so long multi-hour sessions NEVER lose the beat pulse!
/// </summary>
public sealed class WasapiAudioService : IDisposable
{
    private const int FftSize = 512; // 10.6ms window at 48kHz
    private const int FftM = 9;      // 2^9 = 512
    private const int BandCount = 24;
    private const int FingerprintRate = 8000;
    private const int FingerprintSeconds = 6;
    private const int FingerprintCapacity = FingerprintRate * FingerprintSeconds; // 48,000 floats (~192 KB)

    private sealed class LowLatencyLoopbackCapture : WasapiCapture
    {
        public LowLatencyLoopbackCapture(MMDevice device, int bufferMs = 16)
            : base(device, useEventSync: false, audioBufferMillisecondsLength: bufferMs)
        {
        }

        protected override AudioClientStreamFlags GetAudioClientStreamFlags()
            => AudioClientStreamFlags.Loopback | base.GetAudioClientStreamFlags();
    }

    private WasapiCapture? _capture;
    private string _activeDeviceId = "";
    private readonly float[] _ringBuffer = new float[FftSize];
    private int _ringPos;
    private readonly float[] _fpRing = new float[FingerprintCapacity];
    private int _fpWritePos;
    private int _fpCount;
    private double _fpDecimAcc;
    private float _fpDecimSum;
    private int _fpDecimN;
    private long _fpLastWriteUnixMs;
    private long _fpClearedMonoMs;
    private readonly object _bufLock = new();
    private readonly object _captureLock = new();

    private readonly float[] _smoothedBands = new float[BandCount];
    private readonly float[] _hannWindow = new float[FftSize];
    private readonly int[] _bandBinStart = new int[BandCount];
    private readonly int[] _bandBinEnd = new int[BandCount];
    private readonly float[] _bandTilt = new float[BandCount];
    private readonly Complex[] _fftBuffer = new Complex[FftSize];
    private readonly StringBuilder _sb = new(256);
    private readonly System.Threading.Timer _silenceDecayTimer;

    private int _sampleRate = 48000;
    private float _lpState;           // 1-pole low-pass filter state (~135Hz)
    private float _subEnvFast;        // Fast kick envelope
    private float _subEnvSlow = 0.04f;// Slow baseline tracker
    private float _beatImpulse;
    private float _liveBass;
    private float _liveMid;
    private float _liveTreble;
    private long _lastDataTicks;
    private long _lastEmitTicks;
    private long _lastHealthCheckTicks;
    private int _silentTicks;
    private volatile bool _decaySlowMode;
    private volatile bool _ecoMode;
    private volatile bool _fingerprintEnabled = true;
    private volatile bool _paused;
    private volatile bool _disposed;

    public event Action<string>? CompactSpectrumUpdated;

    public WasapiAudioService()
    {
        for (int i = 0; i < FftSize; i++)
            _hannWindow[i] = (float)FastFourierTransform.HannWindow(i, FftSize);
        for (int b = 0; b < BandCount; b++)
            _bandTilt[b] = 1f + (b / (float)BandCount) * 0.28f;
        RebuildBandLut(_sampleRate);

        _silenceDecayTimer = new System.Threading.Timer(_ =>
        {
            try { TickSilenceDecayAndWatchdog(); } catch { }
        }, null, Timeout.Infinite, Timeout.Infinite);
        SystemEvents.PowerModeChanged += OnPowerModeChanged;
    }

    private void RebuildBandLut(int sampleRate)
    {
        int sr = Math.Max(8000, sampleRate);
        int halfBins = FftSize / 2;
        double minFreq = 45.0;
        double maxFreq = Math.Min(14500.0, sr * 0.45);
        double binHz = (double)sr / FftSize;
        for (int b = 0; b < BandCount; b++)
        {
            double f0 = minFreq * Math.Pow(maxFreq / minFreq, (double)b / BandCount);
            double f1 = minFreq * Math.Pow(maxFreq / minFreq, (double)(b + 1) / BandCount);
            int s = Math.Clamp((int)Math.Floor(f0 / binHz), 1, halfBins - 1);
            int e = Math.Clamp((int)Math.Ceiling(f1 / binHz), s, halfBins - 1);
            _bandBinStart[b] = s;
            _bandBinEnd[b] = e;
        }
    }

    public void Start()
    {
        StartCapture();
        _decaySlowMode = false;
        _silenceDecayTimer.Change(60, 60);
    }

    public void SetPaused(bool paused)
    {
        _paused = paused;
    }

    public void SetEcoMode(bool eco) => _ecoMode = eco;

    public void SetFingerprintEnabled(bool enabled)
    {
        _fingerprintEnabled = enabled;
        if (!enabled) ClearFingerprintRing();
    }

    /// <summary>
    /// Wipes the acoustic fingerprint ring buffer on track switches or pause/resume so the AI offset matcher
    /// never mixes previous-track audio with the newly started song.
    /// </summary>
    public void ClearFingerprintRing()
    {
        lock (_bufLock)
        {
            _fpCount = 0;
            _fpWritePos = 0;
            _fpDecimAcc = 0;
            _fpDecimSum = 0f;
            _fpDecimN = 0;
            _fpLastWriteUnixMs = 0;
            _fpClearedMonoMs = Environment.TickCount64;
        }
    }

    public long MsSinceFingerprintCleared => Math.Max(0, Environment.TickCount64 - Volatile.Read(ref _fpClearedMonoMs));

    public double FingerprintBufferedSeconds
    {
        get
        {
            lock (_bufLock) { return (double)_fpCount / FingerprintRate; }
        }
    }

    /// <summary>
    /// Captures the last N seconds (up to 6s) of 8 kHz mono system audio for acoustic offset matching
    /// (used to auto-lock Spotify/Yandex playback against downloaded YouTube audio within ±20ms!).
    /// </summary>
    public bool TryWriteRecentWav(string wavPath, double seconds, out long clipEndUnixMs, out double actualSeconds)
    {
        clipEndUnixMs = 0;
        actualSeconds = 0;
        float[] copy;
        lock (_bufLock)
        {
            int want = Math.Clamp((int)(seconds * FingerprintRate), FingerprintRate, FingerprintCapacity);
            int avail = Math.Min(_fpCount, want);
            if (avail < FingerprintRate * 2) return false;

            copy = new float[avail];
            int start = (_fpWritePos - avail + FingerprintCapacity) % FingerprintCapacity;
            int firstPart = Math.Min(avail, FingerprintCapacity - start);
            Array.Copy(_fpRing, start, copy, 0, firstPart);
            if (firstPart < avail)
                Array.Copy(_fpRing, 0, copy, firstPart, avail - firstPart);

            clipEndUnixMs = _fpLastWriteUnixMs;
            actualSeconds = (double)avail / FingerprintRate;
        }

        // Check signal energy so we don't try matching total silence (0.0022 allows quiet Spotify intros!)
        double sumSq = 0;
        for (int i = 0; i < copy.Length; i++) sumSq += copy[i] * copy[i];
        if (Math.Sqrt(sumSq / copy.Length) < 0.0022) return false;

        try
        {
            using var writer = new WaveFileWriter(wavPath, new WaveFormat(FingerprintRate, 16, 1));
            writer.WriteSamples(copy, 0, copy.Length);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private void PushFingerprintSampleLocked(float mono)
    {
        double ratio = Math.Max(1.0, (double)_sampleRate / FingerprintRate);
        _fpDecimSum += mono;
        _fpDecimN++;
        _fpDecimAcc += 1.0;
        if (_fpDecimAcc >= ratio)
        {
            _fpDecimAcc -= ratio;
            float avg = _fpDecimN > 0 ? _fpDecimSum / _fpDecimN : mono;
            _fpRing[_fpWritePos] = avg;
            _fpWritePos = (_fpWritePos + 1) % FingerprintCapacity;
            if (_fpCount < FingerprintCapacity) _fpCount++;
            _fpDecimSum = 0f;
            _fpDecimN = 0;
        }
    }

    private void OnPowerModeChanged(object? sender, PowerModeChangedEventArgs e)
    {
        if (_disposed) return;
        if (e.Mode == PowerModes.Resume)
        {
            Task.Delay(1500).ContinueWith(_ =>
            {
                if (!_disposed) StartCapture();
            });
        }
    }

    private void StartCapture()
    {
        lock (_captureLock)
        {
            if (_disposed) return;
            try
            {
                StopCaptureLocked();
                var dev = WasapiLoopbackCapture.GetDefaultLoopbackCaptureDevice();
                _activeDeviceId = dev.ID;
                try
                {
                    _capture = new LowLatencyLoopbackCapture(dev, 16);
                }
                catch
                {
                    try { _capture = new LowLatencyLoopbackCapture(WasapiLoopbackCapture.GetDefaultLoopbackCaptureDevice(), 24); }
                    catch { _capture = new WasapiLoopbackCapture(); }
                }

                lock (_bufLock)
                {
                    _lpState = 0f;
                    _subEnvFast = 0f;
                    _subEnvSlow = 0.04f;
                    _beatImpulse = 0f;
                    Array.Clear(_ringBuffer);
                    _fpCount = 0;
                    _fpWritePos = 0;
                    _fpDecimAcc = 0;
                    _fpDecimSum = 0f;
                    _fpDecimN = 0;
                }

                _sampleRate = _capture.WaveFormat.SampleRate;
                RebuildBandLut(_sampleRate);
                _capture.DataAvailable += OnDataAvailable;
                _capture.RecordingStopped += OnRecordingStopped;
                _capture.StartRecording();
            }
            catch
            {
                _capture = null;
                _activeDeviceId = "";
            }
        }
    }

    private void StopCaptureLocked()
    {
        if (_capture is null) return;
        try
        {
            _capture.DataAvailable -= OnDataAvailable;
            _capture.RecordingStopped -= OnRecordingStopped;
            _capture.StopRecording();
            _capture.Dispose();
        }
        catch { }
        _capture = null;
    }

    private void OnRecordingStopped(object? sender, StoppedEventArgs e)
    {
        if (_disposed) return;
        Task.Delay(1200).ContinueWith(_ =>
        {
            if (!_disposed) StartCapture();
        });
    }

    private void OnDataAvailable(object? sender, WaveInEventArgs e)
    {
        if (e.BytesRecorded <= 0 || _capture is null) return;
        bool visualsPaused = _paused;
        if (visualsPaused && !_fingerprintEnabled) return;

        var fmt = _capture.WaveFormat;
        int channels = Math.Max(1, fmt.Channels);
        int bytesPerSample = fmt.BitsPerSample / 8;
        int frameBytes = channels * bytesPerSample;
        if (frameBytes <= 0) return;

        int frames = e.BytesRecorded / frameBytes;
        if (frames <= 0) return;

        // When wallpaper visuals are paused (e.g. maximized Spotify window while switching songs),
        // only feed the ultra-light 8 kHz mono acoustic ring buffer (skip FFT & UI IPC completely!).
        if (visualsPaused)
        {
            lock (_bufLock)
            {
                if (fmt.Encoding == WaveFormatEncoding.IeeeFloat && bytesPerSample == 4)
                {
                    for (int f = 0; f < frames; f++)
                    {
                        float sum = 0f;
                        int baseOff = f * frameBytes;
                        for (int ch = 0; ch < channels; ch++)
                        {
                            float s = BitConverter.ToSingle(e.Buffer, baseOff + ch * 4);
                            if (float.IsFinite(s)) sum += s;
                        }
                        PushFingerprintSampleLocked(Math.Clamp(sum / channels, -2f, 2f));
                    }
                }
                else if (bytesPerSample == 2)
                {
                    for (int f = 0; f < frames; f++)
                    {
                        float sum = 0f;
                        int baseOff = f * frameBytes;
                        for (int ch = 0; ch < channels; ch++)
                            sum += BitConverter.ToInt16(e.Buffer, baseOff + ch * 2) / 32768f;
                        PushFingerprintSampleLocked(Math.Clamp(sum / channels, -2f, 2f));
                    }
                }
                _fpLastWriteUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
            return;
        }

        // 1-pole low-pass coefficient for ~135 Hz kick isolation directly in time domain
        float lpAlpha = Math.Clamp(2f * MathF.PI * 135f / Math.Max(8000, _sampleRate), 0.005f, 0.25f);
        // Only measure RMS on the newest tail (up to 512 samples = ~10ms) so transients are never smeared!
        int measureStart = Math.Max(0, frames - FftSize);
        int measuredFrames = Math.Max(1, frames - measureStart);
        float subSumSq = 0f;

        bool recordFp = _fingerprintEnabled;
        string? packetToEmit = null;
        bool wakeDecayTimer = false;

        lock (_bufLock)
        {
            if (!float.IsFinite(_lpState)) _lpState = 0f;
            if (!float.IsFinite(_subEnvFast)) _subEnvFast = 0f;
            if (!float.IsFinite(_subEnvSlow)) _subEnvSlow = 0.04f;
            if (!float.IsFinite(_beatImpulse)) _beatImpulse = 0f;

            if (fmt.Encoding == WaveFormatEncoding.IeeeFloat && bytesPerSample == 4)
            {
                for (int f = 0; f < frames; f++)
                {
                    float sum = 0f;
                    int baseOff = f * frameBytes;
                    for (int ch = 0; ch < channels; ch++)
                    {
                        float s = BitConverter.ToSingle(e.Buffer, baseOff + ch * 4);
                        if (float.IsFinite(s)) sum += s;
                    }
                    float mono = Math.Clamp(sum / channels, -2f, 2f);

                    _lpState += lpAlpha * (mono - _lpState);
                    if (f >= measureStart)
                        subSumSq += _lpState * _lpState;

                    _ringBuffer[_ringPos] = mono;
                    _ringPos = (_ringPos + 1) & (FftSize - 1);
                    if (recordFp) PushFingerprintSampleLocked(mono);
                }
            }
            else if (bytesPerSample == 2)
            {
                for (int f = 0; f < frames; f++)
                {
                    float sum = 0f;
                    int baseOff = f * frameBytes;
                    for (int ch = 0; ch < channels; ch++)
                        sum += BitConverter.ToInt16(e.Buffer, baseOff + ch * 2) / 32768f;
                    float mono = Math.Clamp(sum / channels, -2f, 2f);

                    _lpState += lpAlpha * (mono - _lpState);
                    if (f >= measureStart)
                        subSumSq += _lpState * _lpState;

                    _ringBuffer[_ringPos] = mono;
                    _ringPos = (_ringPos + 1) & (FftSize - 1);
                    if (recordFp) PushFingerprintSampleLocked(mono);
                }
            }
            if (recordFp) _fpLastWriteUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            float subRms = float.IsFinite(subSumSq) ? MathF.Sqrt(Math.Max(0f, subSumSq) / measuredFrames) : 0f;

            // Pinpoint kick transient detector (~10ms window!)
            _subEnvFast = subRms > _subEnvFast ? subRms : _subEnvFast * 0.66f + subRms * 0.34f;
            _subEnvSlow = _subEnvSlow * 0.91f + subRms * 0.09f;

            float delta = Math.Max(0f, _subEnvFast - Math.Max(0.022f, _subEnvSlow * 1.18f));
            float kickHit = Math.Clamp(delta * 5.6f, 0f, 1f);

            if (kickHit > _beatImpulse)
                _beatImpulse = kickHit;
            else
                _beatImpulse *= 0.70f;

            _lastDataTicks = Environment.TickCount64;
            _silentTicks = 0;
            if (_decaySlowMode)
            {
                _decaySlowMode = false;
                wakeDecayTimer = true;
            }

            long elapsed = _lastDataTicks - _lastEmitTicks;
            int minInterval = _ecoMode ? 48 : 32;  // ~21 Hz eco / ~31 Hz normal (saves >50% UI IPC vs 45-83 Hz)
            int kickInterval = _ecoMode ? 34 : 20;
            if (elapsed >= minInterval || (kickHit > 0.38f && elapsed >= kickInterval))
            {
                _lastEmitTicks = _lastDataTicks;
                packetToEmit = ComputeFftAndBuildPacketLocked();
            }
        }

        if (wakeDecayTimer && !_disposed)
        {
            try { _silenceDecayTimer.Change(60, 60); } catch { }
        }
        if (packetToEmit is not null)
            CompactSpectrumUpdated?.Invoke(packetToEmit);
    }

    private string? ComputeFftAndBuildPacketLocked()
    {
        if (CompactSpectrumUpdated is null) return null;

        for (int i = 0; i < FftSize; i++)
        {
            float sample = _ringBuffer[(_ringPos + i) & (FftSize - 1)];
            _fftBuffer[i].X = sample * _hannWindow[i];
            _fftBuffer[i].Y = 0f;
        }

        FastFourierTransform.FFT(true, FftM, _fftBuffer);

        float bassSum = 0f, midSum = 0f, trebleSum = 0f, peak = 0f;

        for (int b = 0; b < BandCount; b++)
        {
            int binStart = _bandBinStart[b];
            int binEnd = _bandBinEnd[b];

            float maxMagSq = 0f;
            for (int k = binStart; k <= binEnd; k++)
            {
                float re = _fftBuffer[k].X;
                float im = _fftBuffer[k].Y;
                float magSq = re * re + im * im;
                if (magSq > maxMagSq) maxMagSq = magSq;
            }

            float db = 20f * MathF.Log10(MathF.Sqrt(maxMagSq) + 1e-6f);
            float norm = Math.Clamp(((db + 58f) / 44f) * _bandTilt[b], 0f, 1f);
            norm = MathF.Pow(norm, 1.25f);

            // Instant attack (0.85) so visuals NEVER lag behind drums, crisp release (0.35)
            float prev = _smoothedBands[b];
            float alpha = norm > prev ? 0.85f : 0.35f;
            float val = prev + (norm - prev) * alpha;
            _smoothedBands[b] = val;

            if (val > peak) peak = val;
            if (b < 4) bassSum += val;
            else if (b < 14) midSum += val;
            else trebleSum += val;
        }

        _liveBass = Math.Clamp(Math.Max(bassSum / 4f, _subEnvFast * 2.8f), 0f, 1f);
        _liveMid = Math.Clamp(midSum / 10f, 0f, 1f);
        _liveTreble = Math.Clamp(trebleSum / 10f, 0f, 1f);

        return BuildCompactPacketLocked(_liveBass, Math.Clamp(_beatImpulse, 0f, 1f), _liveMid, _liveTreble, peak < 0.008f && _liveBass < 0.01f);
    }

    private void TickSilenceDecayAndWatchdog()
    {
        if (_disposed) return;

        long now = Environment.TickCount64;
        // Every 4 seconds, check if default audio output changed (headphones/Bluetooth/sleep) or capture died
        if (now - _lastHealthCheckTicks >= 4000)
        {
            _lastHealthCheckTicks = now;
            try
            {
                bool needsRestart = _capture is null || _capture.CaptureState != CaptureState.Capturing;
                if (!needsRestart)
                {
                    using var curDev = WasapiLoopbackCapture.GetDefaultLoopbackCaptureDevice();
                    if (!string.Equals(curDev.ID, _activeDeviceId, StringComparison.OrdinalIgnoreCase))
                        needsRestart = true;
                }
                if (needsRestart)
                    StartCapture();
            }
            catch { }
        }

        if (_paused) return;
        if (now - _lastDataTicks <= 100) return;

        string? packetToEmit = null;
        bool enterSlowMode = false;

        lock (_bufLock)
        {
            bool any = false;
            for (int i = 0; i < BandCount; i++)
            {
                _smoothedBands[i] *= 0.65f;
                if (_smoothedBands[i] < 0.006f) _smoothedBands[i] = 0f;
                else any = true;
            }
            _beatImpulse *= 0.6f;
            _liveBass *= 0.65f;
            _liveMid *= 0.65f;
            _liveTreble *= 0.65f;
            if (_beatImpulse < 0.008f) _beatImpulse = 0f;
            if (_liveBass < 0.008f) _liveBass = 0f;

            if (!any && _beatImpulse == 0f && _liveBass == 0f)
            {
                _silentTicks++;
                if (_silentTicks > 2)
                {
                    if (!_decaySlowMode)
                    {
                        _decaySlowMode = true;
                        enterSlowMode = true;
                    }
                }
                else
                {
                    packetToEmit = BuildCompactPacketLocked(_liveBass, _beatImpulse, _liveMid, _liveTreble, true);
                }
            }
            else
            {
                _silentTicks = 0;
                packetToEmit = BuildCompactPacketLocked(_liveBass, _beatImpulse, _liveMid, _liveTreble, false);
            }
        }

        if (enterSlowMode && !_disposed)
        {
            try { _silenceDecayTimer.Change(1000, 1000); } catch { }
        }
        if (packetToEmit is not null)
            CompactSpectrumUpdated?.Invoke(packetToEmit);
    }

    private string? BuildCompactPacketLocked(float bass, float beat, float mid, float treble, bool isSilent)
    {
        if (CompactSpectrumUpdated is null) return null;

        _sb.Clear();
        _sb.Append("s|");
        _sb.Append(bass.ToString("0.###", CultureInfo.InvariantCulture)).Append('|');
        _sb.Append(beat.ToString("0.###", CultureInfo.InvariantCulture)).Append('|');
        _sb.Append(mid.ToString("0.###", CultureInfo.InvariantCulture)).Append('|');
        _sb.Append(treble.ToString("0.###", CultureInfo.InvariantCulture)).Append('|');
        _sb.Append(isSilent ? '1' : '0').Append('|');
        for (int i = 0; i < BandCount; i++)
        {
            if (i > 0) _sb.Append(',');
            _sb.Append((int)MathF.Round(_smoothedBands[i] * 255f));
        }

        return _sb.ToString();
    }

    public void Dispose()
    {
        _disposed = true;
        SystemEvents.PowerModeChanged -= OnPowerModeChanged;
        _silenceDecayTimer.Dispose();
        lock (_captureLock)
        {
            StopCaptureLocked();
        }
    }
}
