#!/usr/bin/env python3
"""
Plastinka Local AI Forced Aligner Service v2
- Uses Meta MMS-300M-1130 INT8 ONNX (~340MB, 1130+ languages, zero PyTorch bloat)
- PROGRESSIVE STREAMING alignment (`/align_stream` NDJSON):
  Aligns chunks sequentially starting from the current playback position so the
  first AI word-synced lines appear live on screen in ~5-8 seconds (~3.5x faster than realtime)!
- Dynamic calibrated <star> wildcard (`max_lp - 0.32`) absorbs long instrumental intros/solos cleanly
- Line-windowed alignment for synced LRC (zero global drift!) + full-song alignment for plain/remixes
- Multi-band envelope FFT cross-correlation against live WASAPI clip for Spotify/Yandex offset lock
- Idle auto-unload so RAM drops back to ~30MB when not aligning
"""

import argparse
import ctypes
import gc
import json
import math
import os
import re
import sys
import tempfile
import threading
import time
import unicodedata
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import av
import numpy as np
import onnxruntime as ort
import uroman as ur
import yt_dlp

SAMPLE_RATE = 16_000
FRAME_RATIO = 320  # 20ms per frame at 16 kHz
SECS_PER_FRAME = FRAME_RATIO / SAMPLE_RATE
CHUNK_SEC = 12.0
OVERLAP_SEC = 1.0
CTC_ONSET_LEAD_MS = 45.0  # Compensates systematic CTC emission spike delay (~40-60ms after vocal attack)
IDLE_UNLOAD_SEC = 120  # Free ONNX session after 2 min idle so RAM/VRAM drops back immediately!

_model_lock = threading.Lock()
_align_lock = threading.Lock()
_session: Optional[ort.InferenceSession] = None
_session_device_mode: str = ""
_active_device_label: str = "CPU"
_default_device_mode: str = "gpu"  # "gpu" | "auto" | "cpu"
_vocab: Dict[str, int] = {}
_blank_id: int = 0
_uroman_inst: Optional[ur.Uroman] = None
_last_used_mono: float = 0.0
_model_dir: Path = Path(".")
_tmp_dir: Path = Path(".")
_generation_id: int = 0
_busy: bool = False


def log(msg: str) -> None:
    try:
        sys.stderr.write(f"[aligner] {msg}\n")
        sys.stderr.flush()
    except Exception:
        pass


def pick_best_dml_adapter() -> Tuple[int, str, int]:
    """
    Enumerates Windows DXGI adapters via built-in dxgi.dll (zero dependencies) so hybrid laptops
    (e.g. Intel UHD + NVIDIA/AMD) automatically pick the discrete GPU instead of weak device_id=0!
    Returns (device_id, adapter_name, dedicated_vram_mb).
    """
    if sys.platform != "win32":
        return 0, "GPU", 0
    try:
        from ctypes import wintypes

        class LUID(ctypes.Structure):
            _fields_ = [("LowPart", wintypes.DWORD), ("HighPart", wintypes.LONG)]

        class DXGI_ADAPTER_DESC1(ctypes.Structure):
            _fields_ = [
                ("Description", wintypes.WCHAR * 128),
                ("VendorId", wintypes.UINT),
                ("DeviceId", wintypes.UINT),
                ("SubSysId", wintypes.UINT),
                ("Revision", wintypes.UINT),
                ("DedicatedVideoMemory", ctypes.c_size_t),
                ("DedicatedSystemMemory", ctypes.c_size_t),
                ("SharedSystemMemory", ctypes.c_size_t),
                ("AdapterLuid", LUID),
                ("Flags", wintypes.UINT),
            ]

        class GUID(ctypes.Structure):
            _fields_ = [
                ("Data1", ctypes.c_uint32),
                ("Data2", ctypes.c_uint16),
                ("Data3", ctypes.c_uint16),
                ("Data4", ctypes.c_ubyte * 8),
            ]

        dxgi = ctypes.windll.dxgi
        iid = GUID(0x770AAE78, 0xF26F, 0x4DBA, (ctypes.c_ubyte * 8)(0xA8, 0x29, 0x25, 0x3C, 0x83, 0xD1, 0xB3, 0x87))
        factory = ctypes.c_void_p()
        if dxgi.CreateDXGIFactory1(ctypes.byref(iid), ctypes.byref(factory)) != 0 or not factory.value:
            return 0, "GPU", 0

        vtbl = ctypes.cast(ctypes.cast(factory, ctypes.POINTER(ctypes.c_void_p)).contents, ctypes.POINTER(ctypes.c_void_p))
        enum_adapters1 = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, wintypes.UINT, ctypes.POINTER(ctypes.c_void_p))(vtbl[12])
        release_f = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(vtbl[2])

        best_idx, best_score, best_name, best_vram = 0, -1, "GPU", 0
        idx = 0
        while True:
            adapter = ctypes.c_void_p()
            if enum_adapters1(factory, idx, ctypes.byref(adapter)) != 0 or not adapter.value:
                break
            avtbl = ctypes.cast(ctypes.cast(adapter, ctypes.POINTER(ctypes.c_void_p)).contents, ctypes.POINTER(ctypes.c_void_p))
            get_desc1 = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(DXGI_ADAPTER_DESC1))(avtbl[10])
            release_a = ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(avtbl[2])
            desc = DXGI_ADAPTER_DESC1()
            if get_desc1(adapter, ctypes.byref(desc)) == 0:
                is_sw = bool(desc.Flags & 2)
                vram_mb = int(desc.DedicatedVideoMemory // (1024 * 1024))
                if not is_sw:
                    # Prefer discrete NVIDIA (0x10DE) / AMD (0x1002) / high-VRAM Arc GPUs over small iGPUs
                    score = vram_mb + (1000 if desc.VendorId in (0x10DE, 0x1002) and vram_mb >= 512 else 0)
                    if score > best_score:
                        best_score = score
                        best_idx = idx
                        best_name = desc.Description.strip()
                        best_vram = vram_mb
            release_a(adapter)
            idx += 1
        release_f(factory)
        return best_idx, best_name, best_vram
    except Exception:
        return 0, "GPU", 0


def ensure_model_loaded(device_mode: Optional[str] = None) -> Tuple[ort.InferenceSession, Dict[str, int], int, ur.Uroman]:
    global _session, _session_device_mode, _active_device_label, _vocab, _blank_id, _uroman_inst, _last_used_mono
    req_mode = (device_mode or _default_device_mode or "gpu").strip().lower()
    if req_mode not in ("gpu", "auto", "cpu"):
        req_mode = "gpu"

    with _model_lock:
        _last_used_mono = time.monotonic()
        if _uroman_inst is None:
            _uroman_inst = ur.Uroman()
        if _session is not None and _session_device_mode == req_mode:
            return _session, _vocab, _blank_id, _uroman_inst

        if _session is not None:
            _session = None
            gc.collect()

        model_path = _model_dir / "model.q8.onnx"
        vocab_path = _model_dir / "vocab.json"
        if not model_path.exists():
            raise FileNotFoundError(f"Missing ONNX model: {model_path}")

        _vocab = json.loads(vocab_path.read_text(encoding="utf-8"))
        _blank_id = int(_vocab.get("<blank>", 0))

        available = set(ort.get_available_providers())
        t0 = time.monotonic()

        want_gpu = req_mode in ("gpu", "auto")
        if want_gpu:
            # 1. NVIDIA CUDA (if onnxruntime-gpu + CUDA installed)
            if "CUDAExecutionProvider" in available:
                try:
                    opts = ort.SessionOptions()
                    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                    opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
                    _session = ort.InferenceSession(str(model_path), sess_options=opts, providers=["CUDAExecutionProvider", "CPUExecutionProvider"])
                    _session_device_mode = req_mode
                    _active_device_label = "GPU (CUDA)"
                    log(f"Loaded {model_path.name} on CUDA GPU in {time.monotonic() - t0:.2f}s")
                    return _session, _vocab, _blank_id, _uroman_inst
                except Exception as ex:
                    log(f"CUDA init failed, trying DirectML/CPU: {ex}")

            # 2. Windows DirectML (works on NVIDIA, AMD, and Intel DX12 GPUs — auto-picks discrete GPU via DXGI!)
            if "DmlExecutionProvider" in available:
                dev_id, dev_name, vram_mb = pick_best_dml_adapter()
                # In 'auto' mode, skip weak <512MB integrated GPUs (CPU is 2x faster than Intel UHD 620!)
                if req_mode == "gpu" or vram_mb >= 512:
                    try:
                        opts = ort.SessionOptions()
                        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                        opts.enable_mem_pattern = False
                        opts.enable_cpu_mem_arena = False
                        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
                        _session = ort.InferenceSession(
                            str(model_path),
                            sess_options=opts,
                            providers=[("DmlExecutionProvider", {"device_id": dev_id}), "CPUExecutionProvider"],
                        )
                        _session_device_mode = req_mode
                        _active_device_label = f"GPU ({dev_name})"
                        log(f"Loaded {model_path.name} on DirectML #{dev_id} ({dev_name}, {vram_mb}MB VRAM) in {time.monotonic() - t0:.2f}s")
                        return _session, _vocab, _blank_id, _uroman_inst
                    except Exception as ex:
                        log(f"DirectML init failed, falling back to CPU: {ex}")
                else:
                    log(f"Auto mode skipped integrated GPU ({dev_name}, {vram_mb}MB VRAM) -> using CPU")

            # 3. macOS Apple Silicon CoreML
            if "CoreMLExecutionProvider" in available:
                try:
                    opts = ort.SessionOptions()
                    opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
                    _session = ort.InferenceSession(str(model_path), sess_options=opts, providers=["CoreMLExecutionProvider", "CPUExecutionProvider"])
                    _session_device_mode = req_mode
                    _active_device_label = "GPU (CoreML)"
                    log(f"Loaded {model_path.name} on CoreML in {time.monotonic() - t0:.2f}s")
                    return _session, _vocab, _blank_id, _uroman_inst
                except Exception as ex:
                    log(f"CoreML init failed, falling back to CPU: {ex}")

        # CPU Execution Provider (safe universal fallback)
        opts = ort.SessionOptions()
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        opts.enable_cpu_mem_arena = True
        opts.enable_mem_pattern = True
        opts.intra_op_num_threads = 3
        opts.inter_op_num_threads = 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL

        _session = ort.InferenceSession(
            str(model_path),
            sess_options=opts,
            providers=["CPUExecutionProvider"],
        )
        _session_device_mode = req_mode
        _active_device_label = "CPU"
        log(f"Loaded {model_path.name} on CPU in {time.monotonic() - t0:.2f}s (threads={opts.intra_op_num_threads})")
        return _session, _vocab, _blank_id, _uroman_inst


def unload_model() -> None:
    global _session
    with _model_lock:
        if _session is not None:
            _session = None
            gc.collect()
            log("Unloaded ONNX session to reclaim RAM")


def idle_reaper_loop() -> None:
    while True:
        time.sleep(30)
        if _session is not None and not _busy and (time.monotonic() - _last_used_mono) > IDLE_UNLOAD_SEC:
            unload_model()


# =============================================================================
# Audio Download (yt-dlp, IPv4 forced) & Fast Decoding (PyAV)
# =============================================================================

def download_audio_file(
    video_id: str,
    title: str,
    artist: str,
    duration_sec: float,
    work_dir: Path,
    allow_search: bool = True,
) -> Optional[Path]:
    out_tpl = str(work_dir / "audio.%(ext)s")
    ydl_opts: Dict[str, Any] = {
        "format": "worstaudio[abr>=48]/bestaudio[abr<=96]/bestaudio/best",
        "outtmpl": out_tpl,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "cachedir": False,
        "concurrent_fragment_downloads": 3,
        "socket_timeout": 15,
        "retries": 4,
        "fragment_retries": 4,
        "source_address": "0.0.0.0",  # Force IPv4 to avoid flaky IPv6 TLS handshake timeouts
    }

    target_url: Optional[str] = None
    if video_id and re.fullmatch(r"[A-Za-z0-9_-]{8,16}", video_id.strip()):
        target_url = f"https://www.youtube.com/watch?v={video_id.strip()}"
    elif allow_search and title:
        query = f"{artist} {title} official audio".strip() if artist else f"{title} audio"
        try:
            probe_opts = {
                "quiet": True,
                "no_warnings": True,
                "extract_flat": True,
                "noplaylist": True,
                "socket_timeout": 12,
                "retries": 3,
                "source_address": "0.0.0.0",
            }
            with yt_dlp.YoutubeDL(probe_opts) as ydl:
                info = ydl.extract_info(f"ytsearch4:{query}", download=False)
                entries = (info or {}).get("entries") or []
                best_entry = None
                best_diff = 1e9
                for e in entries:
                    if not e or not e.get("id"):
                        continue
                    dur = float(e.get("duration") or 0)
                    if duration_sec > 15 and dur > 15:
                        diff = abs(dur - duration_sec)
                        if diff < best_diff:
                            best_diff = diff
                            best_entry = e
                    elif best_entry is None:
                        best_entry = e
                if best_entry and (duration_sec <= 15 or best_diff <= 14.0):
                    target_url = f"https://www.youtube.com/watch?v={best_entry['id']}"
        except Exception as ex:
            log(f"ytsearch probe failed: {ex}")

    if not target_url:
        return None

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([target_url])
        files = sorted(work_dir.glob("audio.*"), key=lambda p: p.stat().st_size, reverse=True)
        for f in files:
            if f.suffix.lower() not in (".part", ".ytdl") and f.stat().st_size > 8_000:
                return f
    except Exception as ex:
        log(f"yt-dlp download failed ({target_url}): {ex}")
    return None


def decode_audio_16k_mono(audio_path: Path) -> np.ndarray:
    """Fast in-process FFmpeg decode via PyAV directly to 16 kHz mono float32."""
    chunks: List[np.ndarray] = []
    with av.open(str(audio_path)) as container:
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise ValueError("No audio stream found")
        resampler = av.audio.resampler.AudioResampler(
            format="fltp", layout="mono", rate=SAMPLE_RATE
        )
        for frame in container.decode(stream):
            for out_frame in resampler.resample(frame):
                arr = out_frame.to_ndarray()
                if arr.ndim == 2:
                    arr = arr[0]
                chunks.append(np.ascontiguousarray(arr, dtype=np.float32))
        for out_frame in resampler.resample(None):
            arr = out_frame.to_ndarray()
            if arr.ndim == 2:
                arr = arr[0]
            chunks.append(np.ascontiguousarray(arr, dtype=np.float32))

    if not chunks:
        raise ValueError("Decoded audio is empty")
    return np.concatenate(chunks, axis=0)


# =============================================================================
# Acoustic Offset Lock (Shazam-style Multi-Band Envelope FFT Cross-Correlation)
# =============================================================================

def load_wav_mono(wav_path: Path) -> Tuple[np.ndarray, int]:
    with wave.open(str(wav_path), "rb") as wf:
        sr = wf.getframerate()
        nch = wf.getnchannels()
        sw = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())
    if sw == 2:
        data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    elif sw == 4:
        data = np.frombuffer(raw, dtype=np.int32).astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported wav sample width: {sw}")
    if nch > 1:
        data = data.reshape(-1, nch).mean(axis=1)
    return data, sr


def compute_multiband_envelope(samples: np.ndarray, sr: int, hop_ms: float = 20.0) -> np.ndarray:
    hop = max(1, int(round(sr * hop_ms / 1000.0)))
    win = hop * 2
    n_frames = max(0, (len(samples) - win) // hop + 1)
    if n_frames < 10:
        return np.zeros((0, 4), dtype=np.float32)

    idx = np.arange(win)[None, :] + np.arange(n_frames)[:, None] * hop
    frames = samples[idx] * np.hanning(win)[None, :]
    spec = np.abs(np.fft.rfft(frames, axis=1)) ** 2
    freqs = np.fft.rfftfreq(win, d=1.0 / sr)

    bands = [(60, 220), (220, 750), (750, 2200), (2200, min(3900, sr * 0.48))]
    env = np.empty((n_frames, len(bands)), dtype=np.float32)
    for bi, (f0, f1) in enumerate(bands):
        mask = (freqs >= f0) & (freqs < f1)
        if not np.any(mask):
            env[:, bi] = 0.0
        else:
            env[:, bi] = np.log1p(spec[:, mask].mean(axis=1) * 50.0)
    env -= env.mean(axis=0, keepdims=True)
    std = env.std(axis=0, keepdims=True) + 1e-6
    return env / std


def estimate_acoustic_offset_ms(
    yt_samples_16k: np.ndarray,
    live_wav_path: Path,
    live_clip_start_pos_ms: float,
) -> Tuple[float, float]:
    try:
        clip, clip_sr = load_wav_mono(live_wav_path)
        if len(clip) < clip_sr * 2:
            return 0.0, 0.0

        hop_ms = 20.0
        env_clip = compute_multiband_envelope(clip, clip_sr, hop_ms)
        env_yt = compute_multiband_envelope(yt_samples_16k, SAMPLE_RATE, hop_ms)
        if len(env_clip) < 50 or len(env_yt) <= len(env_clip) + 10:
            return 0.0, 0.0

        expected_frame = int(round(live_clip_start_pos_ms / hop_ms))
        search_rad = int(round(28_000 / hop_ms))
        lo = max(0, expected_frame - search_rad)
        hi = min(len(env_yt) - len(env_clip), expected_frame + search_rad)
        if hi <= lo:
            lo = 0
            hi = len(env_yt) - len(env_clip)

        sub_yt = env_yt[lo : hi + len(env_clip)]
        n_fft = 1 << int(math.ceil(math.log2(len(sub_yt) + len(env_clip))))

        corr_sum = np.zeros(hi - lo + 1, dtype=np.float64)
        for b in range(env_clip.shape[1]):
            a = sub_yt[:, b]
            q = env_clip[:, b]
            fa = np.fft.rfft(a, n=n_fft)
            fq = np.fft.rfft(q[::-1], n=n_fft)
            c = np.fft.irfft(fa * fq, n=n_fft)[len(q) - 1 : len(q) - 1 + (hi - lo + 1)]
            q_norm = math.sqrt(float(np.dot(q, q)) + 1e-8)
            a_sq = np.concatenate(([0.0], np.cumsum(a.astype(np.float64) ** 2)))
            a_win = a_sq[len(q) : len(q) + (hi - lo + 1)] - a_sq[: hi - lo + 1]
            a_norm = np.sqrt(np.maximum(a_win, 1e-8))
            corr_sum += c / (a_norm * q_norm)

        corr = corr_sum / env_clip.shape[1]
        best_idx = int(np.argmax(corr))
        best_corr = float(corr[best_idx])

        mask = np.ones_like(corr, dtype=bool)
        mask[max(0, best_idx - 15) : min(len(corr), best_idx + 16)] = False
        second_best = float(corr[mask].max()) if np.any(mask) else 0.0

        if best_corr < 0.42 or (best_corr - second_best) < 0.08:
            return 0.0, best_corr

        matched_yt_pos_ms = (lo + best_idx) * hop_ms
        shift_ms = live_clip_start_pos_ms - matched_yt_pos_ms
        if abs(shift_ms) > 25_000:
            return 0.0, best_corr
        return shift_ms, best_corr
    except Exception as ex:
        log(f"Offset estimation error: {ex}")
        return 0.0, 0.0


# =============================================================================
# Fast Chunked ONNX Emission Generator (supports partial slice ranges!)
# =============================================================================

def _norm_wav(x: np.ndarray) -> np.ndarray:
    mean = float(x.mean())
    std = math.sqrt(float(((x - mean) ** 2).mean()) + 1e-7)
    return ((x - mean) / std).astype(np.float32)


def emphasize_vocals_bandpass(samples: np.ndarray, sr: int = SAMPLE_RATE) -> np.ndarray:
    """
    Ultra-fast (~20ms) FFT vocal-formant bandpass (170 Hz - 4600 Hz):
    Strips booming 808/kick sub-bass and harsh hi-hat/cymbal hiss that mask vocals in rap/rock/metal
    without needing a heavy 10-second neural stem separator!
    """
    n = len(samples)
    if n < 1024:
        return samples
    spec = np.fft.rfft(samples)
    freqs = np.fft.rfftfreq(n, d=1.0 / sr)
    # Smooth raised-cosine roll-off below 170 Hz and above 4600 Hz
    gain = np.ones_like(freqs, dtype=np.float32)
    low_mask = freqs < 170.0
    gain[low_mask] = 0.15 + 0.85 * np.clip((freqs[low_mask] - 80.0) / 90.0, 0.0, 1.0) ** 2
    high_mask = freqs > 4600.0
    gain[high_mask] = 0.20 + 0.80 * np.clip((6200.0 - freqs[high_mask]) / 1600.0, 0.0, 1.0) ** 2
    spec *= gain
    return np.fft.irfft(spec, n=n).astype(np.float32)


def _run_chunk(session: ort.InferenceSession, norm_seg: np.ndarray) -> np.ndarray:
    inp = norm_seg[np.newaxis, :]
    mask = np.ones_like(inp, dtype=np.int64)
    (raw_logits,) = session.run(["logits"], {"input_values": inp, "attention_mask": mask})
    return raw_logits[0]


def _log_softmax_2d(logits: np.ndarray) -> np.ndarray:
    m = logits.max(axis=-1, keepdims=True)
    ls = np.log(np.exp(logits - m).sum(axis=-1, keepdims=True))
    return (logits - m - ls).astype(np.float32)


def append_star_column(log_probs: np.ndarray, star_penalty: float = 0.55) -> np.ndarray:
    """
    Appends a calibrated <star> wildcard column:
    - Windowed Mode A uses 0.55 so <star> never eats rising vocal onsets.
    - Global Mode B uses 0.40 so instrumental gaps between lines are cleanly absorbed without progressive drift!
    """
    star_col = (log_probs.max(axis=-1, keepdims=True) - star_penalty).astype(np.float32)
    return np.concatenate([log_probs, star_col], axis=1)


def compute_emissions_range(
    session: ort.InferenceSession,
    samples: np.ndarray,
    start_sec: float,
    end_sec: float,
    gen_id: int,
    star_penalty: float = 0.55,
) -> Tuple[np.ndarray, int]:
    """
    Runs MMS-300M INT8 ONNX ONLY over [start_sec, end_sec] in fast 12s overlapping chunks.
    Returns (lp_with_star [T_sub, 32], start_frame_offset).
    """
    n = len(samples)
    s0 = max(0, int(round(start_sec * SAMPLE_RATE)))
    s1 = min(n, int(round(end_sec * SAMPLE_RATE)))
    if s1 - s0 < FRAME_RATIO * 4:
        return np.zeros((0, 32), dtype=np.float32), s0 // FRAME_RATIO

    chunk_samples = int(CHUNK_SEC * SAMPLE_RATE)
    overlap_samples = int(OVERLAP_SEC * SAMPLE_RATE)
    step_samples = chunk_samples - 2 * overlap_samples

    start_frame = int(round(s0 / FRAME_RATIO))
    if (s1 - s0) <= chunk_samples + overlap_samples:
        win_start = max(0, s0 - overlap_samples)
        win_end = min(n, s1 + overlap_samples)
        lp = _log_softmax_2d(_run_chunk(session, _norm_wav(samples[win_start:win_end])))
        l_trim = int(round((s0 - win_start) / FRAME_RATIO))
        r_keep = min(len(lp), int(round((s1 - win_start) / FRAME_RATIO)))
        return append_star_column(lp[l_trim:r_keep], star_penalty), start_frame

    parts: List[np.ndarray] = []
    pos = s0
    while pos < s1:
        if gen_id != _generation_id:
            raise InterruptedError("Superseded by newer track")
        win_start = max(0, pos - overlap_samples)
        win_end = min(n, min(s1, pos + step_samples) + overlap_samples)
        seg = samples[win_start:win_end]
        if len(seg) < FRAME_RATIO * 2:
            break
        lp = _log_softmax_2d(_run_chunk(session, _norm_wav(seg)))
        l_trim = int(round((pos - win_start) / FRAME_RATIO))
        r_keep = min(len(lp), int(round((min(s1, pos + step_samples) - win_start) / FRAME_RATIO)))
        if r_keep > l_trim:
            parts.append(lp[l_trim:r_keep])
        pos += step_samples
        # Brief 8ms CPU yield between chunks so desktop audio & UI stay silky smooth
        time.sleep(0.008)

    if not parts:
        return np.zeros((0, 32), dtype=np.float32), start_frame
    return append_star_column(np.concatenate(parts, axis=0), star_penalty), start_frame


# =============================================================================
# Multilingual Romanization + Vectorized CTC Forced Alignment
# =============================================================================

def romanize_word(word: str, vocab: Dict[str, int], urom: ur.Uroman) -> str:
    low = word.lower().replace("\u2019", "'").replace("`", "'")
    if re.fullmatch(r"[a-z']+", low):
        return "".join(c for c in low if c in vocab and not c.startswith("<"))

    rom = urom.romanize_string(word)
    rom = unicodedata.normalize("NFKD", rom.lower())
    rom = "".join(c for c in rom if unicodedata.category(c) != "Mn")
    rom = rom.replace("\u2019", "'")
    return "".join(c for c in rom if c in vocab and not c.startswith("<"))


def ctc_viterbi_vectorized(
    log_probs: np.ndarray,
    targets: List[int],
    blank_id: int,
    star_id: int,
) -> Tuple[np.ndarray, np.ndarray]:
    T = log_probs.shape[0]
    L = len(targets)
    if T == 0 or L == 0:
        raise ValueError("Empty emissions or targets")

    S = L * 2 + 1
    states = np.empty(S, dtype=np.int32)
    states[0::2] = blank_id
    states[1::2] = targets

    can_skip = np.zeros(S, dtype=bool)
    if S > 2:
        can_skip[2:] = (states[2:] != blank_id) & (states[2:] != states[:-2])
        can_skip[2:] |= (states[1:-1] == star_id)

    NEG_INF = -1e30
    prev = np.full(S, NEG_INF, dtype=np.float32)
    bp = np.zeros((T, S), dtype=np.int32)

    prev[0] = log_probs[0, states[0]]
    bp[0, 0] = 0
    if S > 1:
        prev[1] = log_probs[0, states[1]]
        bp[0, 1] = 1
        if S > 2 and states[1] == star_id:
            prev[2] = log_probs[0, states[2]]
            bp[0, 2] = 2

    idx_all = np.arange(S, dtype=np.int32)
    idx_m1 = np.maximum(0, idx_all - 1)
    idx_m2 = np.maximum(0, idx_all - 2)

    for t in range(1, T):
        emit = log_probs[t, states]

        s0 = prev
        s1 = np.empty_like(prev)
        s1[0] = NEG_INF
        s1[1:] = prev[:-1]

        s2 = np.full_like(prev, NEG_INF)
        if S > 2:
            s2[2:] = np.where(can_skip[2:], prev[:-2], NEG_INF)

        best_val = s0
        best_idx = idx_all

        m1 = s1 > best_val
        best_val = np.where(m1, s1, best_val)
        best_idx = np.where(m1, idx_m1, best_idx)

        m2 = s2 > best_val
        best_val = np.where(m2, s2, best_val)
        best_idx = np.where(m2, idx_m2, best_idx)

        prev = best_val + emit
        bp[t] = best_idx

    last_s = S - 1
    if S > 1 and prev[S - 2] > prev[S - 1]:
        last_s = S - 2

    path = np.empty(T, dtype=np.int32)
    path[T - 1] = last_s
    for t in range(T - 1, 0, -1):
        path[t - 1] = bp[t, path[t]]

    scores = log_probs[np.arange(T), states[path]]
    return path, scores


def count_vowels(text: str) -> int:
    return sum(1 for c in text.lower() if c in "aeiouyäöüаеёиоуыэюя")


def align_token_groups(
    lp_with_star: np.ndarray,
    word_groups: List[Tuple[str, str]],
    vocab: Dict[str, int],
    blank_id: int,
    star_id: int,
    frame_offset: int = 0,
    insert_boundary_stars: bool = True,
    star_between_indices: Optional[set] = None,
) -> Optional[List[Dict[str, Any]]]:
    targets: List[int] = []
    word_state_ranges: List[Optional[Tuple[int, int]]] = []

    if insert_boundary_stars:
        targets.append(star_id)

    for wi, (orig_w, rom_w) in enumerate(word_groups):
        if star_between_indices and wi in star_between_indices and (not targets or targets[-1] != star_id):
            targets.append(star_id)
        if not rom_w:
            word_state_ranges.append(None)
            continue
        start_tok = len(targets)
        for ch in rom_w:
            tid = vocab.get(ch)
            if tid is not None:
                targets.append(tid)
        end_tok = len(targets)
        if end_tok > start_tok:
            word_state_ranges.append((start_tok, end_tok))
        else:
            word_state_ranges.append(None)

    if insert_boundary_stars and (not targets or targets[-1] != star_id):
        targets.append(star_id)

    repeats = sum(1 for i in range(1, len(targets)) if targets[i] == targets[i - 1])
    if len(targets) == 0 or lp_with_star.shape[0] < len(targets) + repeats + 2:
        return None

    path, scores = ctc_viterbi_vectorized(lp_with_star, targets, blank_id, star_id)

    first_f = np.full(len(targets), -1, dtype=np.int32)
    last_f = np.full(len(targets), -1, dtype=np.int32)
    score_sum = np.zeros(len(targets), dtype=np.float64)
    score_cnt = np.zeros(len(targets), dtype=np.int32)

    for f_idx, s_val in enumerate(path):
        if s_val % 2 == 1:
            t_idx = int(s_val // 2)
            if first_f[t_idx] < 0:
                first_f[t_idx] = f_idx
            last_f[t_idx] = f_idx
            score_sum[t_idx] += float(scores[f_idx])
            score_cnt[t_idx] += 1

    results: List[Dict[str, Any]] = []
    for wi, (orig_w, _) in enumerate(word_groups):
        rng = word_state_ranges[wi]
        if rng is None:
            results.append({"text": orig_w, "timeMs": -1.0, "endMs": -1.0, "score": 0.0})
            continue
        ts, te = rng
        w_first = -1
        w_last = -1
        s_acc = 0.0
        c_acc = 0
        for ti in range(ts, te):
            if first_f[ti] >= 0:
                if w_first < 0 or first_f[ti] < w_first:
                    w_first = int(first_f[ti])
                if last_f[ti] > w_last:
                    w_last = int(last_f[ti])
                s_acc += float(score_sum[ti])
                c_acc += int(score_cnt[ti])
        if w_first < 0 or c_acc == 0:
            results.append({"text": orig_w, "timeMs": -1.0, "endMs": -1.0, "score": 0.0})
            continue

        raw_start_ms = (frame_offset + w_first) * SECS_PER_FRAME * 1000.0
        raw_end_ms = (frame_offset + w_last + 1) * SECS_PER_FRAME * 1000.0
        # Compensate systematic CTC acoustic spike lag (~45ms) so highlights hit right on vocal attack!
        start_ms = max(0.0, raw_start_ms - CTC_ONSET_LEAD_MS)
        end_ms = max(start_ms + 60.0, raw_end_ms - CTC_ONSET_LEAD_MS * 0.45)
        conf = math.exp(max(-20.0, s_acc / c_acc))
        results.append({
            "text": orig_w,
            "timeMs": round(start_ms, 1),
            "endMs": round(end_ms, 1),
            "score": round(conf, 4),
        })

    for i, item in enumerate(results):
        if item["timeMs"] < 0:
            prev_end = results[i - 1]["endMs"] if i > 0 and results[i - 1]["endMs"] >= 0 else -1.0
            next_start = -1.0
            for j in range(i + 1, len(results)):
                if results[j]["timeMs"] >= 0:
                    next_start = results[j]["timeMs"]
                    break
            if prev_end >= 0 and next_start >= prev_end:
                item["timeMs"] = prev_end
                item["endMs"] = max(prev_end + 80.0, min(next_start, prev_end + 280.0))
            elif prev_end >= 0:
                item["timeMs"] = prev_end
                item["endMs"] = prev_end + 200.0
            elif next_start >= 0:
                item["timeMs"] = max(0.0, next_start - 200.0)
                item["endMs"] = next_start
            else:
                item["timeMs"] = frame_offset * SECS_PER_FRAME * 1000.0
                item["endMs"] = item["timeMs"] + 200.0

    for i, item in enumerate(results):
        dur = item["endMs"] - item["timeMs"]
        syl = max(1, count_vowels(item["text"]))
        max_sane = max(550.0, syl * 460.0 + 240.0)
        if dur > max_sane:
            item["endMs"] = round(item["timeMs"] + max_sane, 1)
        if i + 1 < len(results) and results[i + 1]["timeMs"] > item["timeMs"]:
            gap = results[i + 1]["timeMs"] - item["endMs"]
            if 0 < gap < 120:
                item["endMs"] = results[i + 1]["timeMs"]
            elif item["endMs"] > results[i + 1]["timeMs"]:
                item["endMs"] = max(item["timeMs"] + 55.0, results[i + 1]["timeMs"])

    return results


def align_song(
    req: Dict[str, Any],
    gen_id: int,
    on_partial: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> Dict[str, Any]:
    t0 = time.monotonic()

    video_id = str(req.get("videoId") or "").strip()
    title = str(req.get("title") or "").strip()
    artist = str(req.get("artist") or "").strip()
    duration_sec = float(req.get("durationSec") or 0)
    current_pos_ms = float(req.get("currentPosMs") or 0.0)
    synced = bool(req.get("synced"))
    in_lines = req.get("lines") or []
    plain_lyrics = str(req.get("plainLyrics") or "").strip()
    live_wav_str = str(req.get("liveWavPath") or "").strip()
    live_clip_start_pos_ms = float(req.get("liveClipStartPosMs") or 0.0)
    allow_search = bool(req.get("allowSearch", True))

    if not in_lines and not plain_lyrics:
        return {"ok": False, "error": "No lyrics text provided"}

    # Overlap cold ONNX model load in parallel with network audio download (saves 2-3.5s on cold start!)
    req_device = str(req.get("device") or _default_device_mode or "gpu").strip().lower()
    model_box: Dict[str, Any] = {}
    def _preload_model() -> None:
        try:
            model_box["res"] = ensure_model_loaded(req_device)
        except Exception as e:
            model_box["err"] = e

    load_thread = threading.Thread(target=_preload_model, daemon=True)
    load_thread.start()

    work_dir = Path(tempfile.mkdtemp(prefix="job_", dir=str(_tmp_dir)))
    try:
        audio_file = download_audio_file(video_id, title, artist, duration_sec, work_dir, allow_search)
        if audio_file is None:
            return {"ok": False, "error": "Audio download failed"}
        if gen_id != _generation_id:
            return {"ok": False, "error": "Cancelled"}

        t_dl = time.monotonic() - t0
        samples = decode_audio_16k_mono(audio_file)
        audio_dur_sec = len(samples) / SAMPLE_RATE
        audio_dur_ms = audio_dur_sec * 1000.0
        try:
            audio_file.unlink(missing_ok=True)
        except Exception:
            pass

        load_thread.join()
        if "err" in model_box:
            raise model_box["err"]
        session, vocab, blank_id, urom = model_box["res"]

        offset_ms = 0.0
        offset_corr = 0.0
        if not video_id and live_wav_str and Path(live_wav_str).exists():
            offset_ms, offset_corr = estimate_acoustic_offset_ms(
                samples, Path(live_wav_str), live_clip_start_pos_ms
            )
            log(f"Acoustic offset lock: shift={offset_ms:+.0f}ms (corr={offset_corr:.3f})")

        confs: List[float] = []
        t_inf = 0.0
        mode = "windowed"
        orig_lrc_for_guard: Optional[List[Dict[str, Any]]] = None

        if synced and len(in_lines) >= 3:
            # --- MODE A: PLAYBACK-PRIORITY STREAMING LINE-WINDOWED ALIGNMENT! ---
            # Compact ~10s blocks (1 single ONNX call per block -> ZERO chunk-overlap waste!),
            # ordered starting RIGHT AT current playback position so live words snap on screen in ~3-5s!
            lrc_to_yt_shift = -offset_ms
            out_lines: List[Dict[str, Any]] = [
                {
                    "timeMs": float(ln.get("timeMs") or 0.0),
                    "endMs": float(ln.get("endMs") or (float(ln.get("timeMs") or 0.0) + 2500.0)),
                    "text": re.sub(r"\s+", " ", str(ln.get("text") or "")).strip(),
                    "words": ln.get("words") or [],
                }
                for ln in in_lines
            ]

            blocks: List[List[int]] = []
            cur_block: List[int] = []
            block_start_ms = -1.0
            for idx, ln in enumerate(out_lines):
                if not ln["text"]:
                    continue
                t_ms = ln["timeMs"] + lrc_to_yt_shift
                max_span = 9_600.0
                if not cur_block:
                    cur_block = [idx]
                    block_start_ms = t_ms
                elif (t_ms - block_start_ms) <= max_span and (t_ms - (out_lines[cur_block[-1]]["timeMs"] + lrc_to_yt_shift)) <= 6_500.0:
                    cur_block.append(idx)
                else:
                    blocks.append(cur_block)
                    cur_block = [idx]
                    block_start_ms = t_ms
            if cur_block:
                blocks.append(cur_block)

            # Reorder blocks: start from the block currently playing right now, sweep forward, then backfill earlier blocks!
            start_blk = 0
            if current_pos_ms > 2000.0 and len(blocks) > 1:
                for b_idx, blk in enumerate(blocks):
                    blk_end_t = out_lines[blk[-1]]["endMs"]
                    if blk_end_t >= current_pos_ms - 500.0:
                        start_blk = b_idx
                        break
            ordered_block_indices = list(range(start_blk, len(blocks))) + list(range(0, start_blk))

            upgraded_count = 0
            star_id = 31

            for step_i, bi in enumerate(ordered_block_indices):
                blk = blocks[bi]
                if gen_id != _generation_id:
                    return {"ok": False, "error": "Cancelled"}

                first_t = out_lines[blk[0]]["timeMs"] + lrc_to_yt_shift
                last_idx = blk[-1]
                next_after = (
                    out_lines[last_idx + 1]["timeMs"] + lrc_to_yt_shift
                    if last_idx + 1 < len(out_lines)
                    else min(audio_dur_ms, out_lines[last_idx]["timeMs"] + lrc_to_yt_shift + 7500.0)
                )
                blk_s0 = max(0.0, (first_t - 1500.0) / 1000.0)
                blk_s1 = min(audio_dur_sec, (min(next_after + 750.0, out_lines[last_idx]["timeMs"] + lrc_to_yt_shift + 10500.0)) / 1000.0)
                if blk_s1 - blk_s0 < 0.6:
                    continue

                # Fast per-block vocal bandpass only on the slice we need (avoids huge full-song FFT!)
                pad_s0 = max(0, int(round(max(0.0, blk_s0 - OVERLAP_SEC) * SAMPLE_RATE)))
                pad_s1 = min(len(samples), int(round(min(audio_dur_sec, blk_s1 + OVERLAP_SEC) * SAMPLE_RATE)))
                slice_vocal = emphasize_vocals_bandpass(samples[pad_s0:pad_s1], SAMPLE_RATE)

                ti0 = time.monotonic()
                lp_blk, rel_base_frame = compute_emissions_range(
                    session,
                    slice_vocal,
                    blk_s0 - pad_s0 / SAMPLE_RATE,
                    blk_s1 - pad_s0 / SAMPLE_RATE,
                    gen_id,
                )
                base_frame = int(round(pad_s0 / FRAME_RATIO)) + rel_base_frame
                t_inf += time.monotonic() - ti0
                if lp_blk.shape[0] < 10:
                    continue
                star_id = lp_blk.shape[1] - 1

                prev_aligned_end_ms = (
                    out_lines[blk[0] - 1]["endMs"] + lrc_to_yt_shift
                    if blk[0] > 0
                    else 0.0
                )

                for li in blk:
                    text = out_lines[li]["text"]
                    if not text:
                        continue
                    orig_tokens = text.split(" ")
                    word_groups = [(tok, romanize_word(tok, vocab, urom)) for tok in orig_tokens]

                    lrc_start = out_lines[li]["timeMs"] + lrc_to_yt_shift
                    next_lrc = (
                        out_lines[li + 1]["timeMs"] + lrc_to_yt_shift
                        if li + 1 < len(out_lines)
                        else min(audio_dur_ms, lrc_start + 7500.0)
                    )
                    win_start_ms = max(blk_s0 * 1000.0, max(prev_aligned_end_ms - 140.0, lrc_start - 1450.0))
                    win_end_ms = min(blk_s1 * 1000.0, max(win_start_ms + 800.0, min(next_lrc + 650.0, lrc_start + 11500.0)))

                    f0 = max(0, int(math.floor(win_start_ms / 1000.0 / SECS_PER_FRAME)) - base_frame)
                    f1 = min(lp_blk.shape[0], int(math.ceil(win_end_ms / 1000.0 / SECS_PER_FRAME)) - base_frame)
                    if f1 - f0 < 8:
                        continue

                    aligned_words = align_token_groups(
                        lp_blk[f0:f1],
                        word_groups,
                        vocab,
                        blank_id,
                        star_id,
                        frame_offset=base_frame + f0,
                        insert_boundary_stars=True,
                    )
                    if not aligned_words:
                        continue

                    scored = [w["score"] for w in aligned_words if w["score"] > 0]
                    line_conf = sum(scored) / len(scored) if scored else 0.0
                    ai_start = aligned_words[0]["timeMs"]
                    ai_end = aligned_words[-1]["endMs"]
                    ai_span = ai_end - ai_start
                    line_syls = max(1, count_vowels(text))
                    max_line_span = max(3600.0, line_syls * 430.0 + 950.0)
                    max_inner_gap = 0.0
                    for wi in range(len(aligned_words) - 1):
                        g = aligned_words[wi + 1]["timeMs"] - aligned_words[wi]["endMs"]
                        if g > max_inner_gap:
                            max_inner_gap = g

                    shift_from_lrc = abs(ai_start - lrc_start)
                    sane_timing = (
                        ai_span >= max(180.0, len(aligned_words) * 55.0)
                        and ai_span <= max_line_span
                        and max_inner_gap <= 1550.0
                        and (shift_from_lrc <= 750.0 or line_conf >= 0.14)
                    )

                    if line_conf >= 0.024 and sane_timing:
                        upgraded_count += 1
                        confs.append(line_conf)
                        final_words = [
                            {
                                "timeMs": round(max(0.0, w["timeMs"] + offset_ms), 1),
                                "endMs": round(max(0.0, w["endMs"] + offset_ms), 1),
                                "text": w["text"],
                            }
                            for w in aligned_words
                        ]
                        prev_aligned_end_ms = aligned_words[-1]["endMs"]
                        out_lines[li] = {
                            "timeMs": final_words[0]["timeMs"],
                            "endMs": final_words[-1]["endMs"],
                            "text": text,
                            "words": final_words,
                        }
                    else:
                        prev_aligned_end_ms = max(prev_aligned_end_ms, out_lines[li]["endMs"] + lrc_to_yt_shift)

                # Enforce strict non-overlapping monotonic line boundaries
                for j in range(1, len(out_lines)):
                    if out_lines[j]["timeMs"] < out_lines[j - 1]["endMs"] - 80.0 and out_lines[j]["timeMs"] > out_lines[j - 1]["timeMs"]:
                        out_lines[j - 1]["endMs"] = max(out_lines[j - 1]["timeMs"] + 200.0, out_lines[j]["timeMs"])

                # Stream partial upgrade right away after each vocal block so screen locks in ~3-5s!
                if on_partial is not None and upgraded_count >= 2 and step_i < len(ordered_block_indices) - 1:
                    on_partial({
                        "ok": True,
                        "partial": True,
                        "progress": round((step_i + 1) / len(ordered_block_indices), 2),
                        "lines": out_lines,
                        "offsetAppliedMs": round(offset_ms, 1),
                    })

                if step_i == 0 and len(blk) >= 3 and upgraded_count == 0:
                    log("First active block missed completely (likely music video intro offset) -> falling back to global alignment")
                    break

            avg_conf = (sum(confs) / len(confs)) if confs else 0.0
            if upgraded_count < max(2, len(out_lines) // 4):
                log(f"Mode A coverage low ({upgraded_count}/{len(out_lines)}), running Mode B global fallback...")
                orig_lrc_for_guard = [ln for ln in in_lines if str(ln.get("text") or "").strip()]
                plain_lyrics = "\n".join(ln["text"] for ln in out_lines if ln["text"])
                synced = False

        if not (synced and len(in_lines) >= 3):
            # --- MODE B: FULL-SONG GLOBAL ALIGNMENT FOR PLAIN LYRICS / REMIXES / MUSIC VIDEOS ---
            mode = "global"
            vocal_samples = emphasize_vocals_bandpass(samples, SAMPLE_RATE)
            raw_lines = [re.sub(r"\s+", " ", ln).strip() for ln in plain_lyrics.splitlines()]
            clean_lines = [
                ln for ln in raw_lines
                if ln and not re.fullmatch(r"[\[\(].{1,36}[\]\)]", ln)
            ]
            if len(clean_lines) < 3:
                return {"ok": False, "error": "Too few lyric lines for global alignment"}

            ti0 = time.monotonic()
            # Slightly softer star penalty (0.40) in global mode so instrumental breaks are cleanly absorbed!
            lp_star, _ = compute_emissions_range(session, vocal_samples, 0.0, audio_dur_sec, gen_id, star_penalty=0.40)
            t_inf = time.monotonic() - ti0
            star_id = lp_star.shape[1] - 1

            all_groups: List[Tuple[str, str]] = []
            line_word_slices: List[Tuple[str, int, int]] = []
            star_breaks: set = set()

            for ln in clean_lines:
                toks = ln.split(" ")
                s_idx = len(all_groups)
                if s_idx > 0:
                    star_breaks.add(s_idx)
                for tok in toks:
                    all_groups.append((tok, romanize_word(tok, vocab, urom)))
                line_word_slices.append((ln, s_idx, len(all_groups)))

            aligned_all = align_token_groups(
                lp_star,
                all_groups,
                vocab,
                blank_id,
                star_id,
                frame_offset=0,
                insert_boundary_stars=True,
                star_between_indices=star_breaks,
            )
            if not aligned_all:
                return {"ok": False, "error": "Global CTC alignment failed"}

            scored = [w["score"] for w in aligned_all if w["score"] > 0]
            avg_conf = (sum(scored) / len(scored)) if scored else 0.0
            if avg_conf < 0.035:
                return {"ok": False, "error": f"Global alignment confidence too low ({avg_conf:.3f})"}

            out_lines = []
            for ln_text, ws, we in line_word_slices:
                slice_w = aligned_all[ws:we]
                if not slice_w:
                    continue
                final_words = [
                    {
                        "timeMs": round(max(0.0, w["timeMs"] + offset_ms), 1),
                        "endMs": round(max(0.0, w["endMs"] + offset_ms), 1),
                        "text": w["text"],
                    }
                    for w in slice_w
                ]
                out_lines.append({
                    "timeMs": final_words[0]["timeMs"],
                    "endMs": final_words[-1]["endMs"],
                    "text": ln_text,
                    "words": final_words,
                })

            # Post-pass: if any single line in global mode stretched absurdly across a long instrumental intro (>11s),
            # locally re-align that single line tightly right before the next line!
            for li in range(len(out_lines)):
                ln = out_lines[li]
                span = ln["endMs"] - ln["timeMs"]
                if span > 11_000.0 and len(ln["words"]) <= 14:
                    next_s = out_lines[li + 1]["timeMs"] if li + 1 < len(out_lines) else audio_dur_ms
                    prev_e = out_lines[li - 1]["endMs"] if li > 0 else 0.0
                    re_s0 = max(prev_e, next_s - 9500.0)
                    f0 = max(0, int(math.floor(re_s0 / 1000.0 / SECS_PER_FRAME)))
                    f1 = min(lp_star.shape[0], int(math.ceil((next_s + 300.0) / 1000.0 / SECS_PER_FRAME)))
                    if f1 - f0 >= 25:
                        toks = ln["text"].split(" ")
                        wg = [(tok, romanize_word(tok, vocab, urom)) for tok in toks]
                        re_w = align_token_groups(lp_star[f0:f1], wg, vocab, blank_id, star_id, frame_offset=f0, insert_boundary_stars=True)
                        if re_w:
                            fw = [
                                {
                                    "timeMs": round(max(0.0, w["timeMs"] + offset_ms), 1),
                                    "endMs": round(max(0.0, w["endMs"] + offset_ms), 1),
                                    "text": w["text"],
                                }
                                for w in re_w
                            ]
                            out_lines[li] = {"timeMs": fw[0]["timeMs"], "endMs": fw[-1]["endMs"], "text": ln["text"], "words": fw}

            # Drift Sanity Guard when falling back from already-synced LRC:
            # A genuine music-video intro offset is nearly constant across the song (low shift variance),
            # whereas mismatched/corrupted global alignment drifts progressively (+1s -> +4s -> high variance!).
            if orig_lrc_for_guard and len(orig_lrc_for_guard) == len(out_lines) and len(out_lines) >= 6:
                shifts = np.array(
                    [out_lines[i]["timeMs"] - float(orig_lrc_for_guard[i].get("timeMs") or 0.0) for i in range(len(out_lines))],
                    dtype=np.float64,
                )
                med = float(np.median(shifts))
                mad = float(np.median(np.abs(shifts - med)))
                # If global alignment drifted inconsistently across lines (MAD > 1250ms) and confidence isn't very high,
                # abort rather than overwriting clean LRC with a badly drifting track!
                if mad > 1250.0 and avg_conf < 0.22:
                    log(f"Rejecting drifted Mode B fallback (med={med:+.0f}ms mad={mad:.0f}ms conf={avg_conf:.3f})")
                    return {"ok": False, "error": "Global alignment drifted vs synced LRC"}

        elapsed = time.monotonic() - t0
        log(
            f"Aligned '{artist} - {title}' [{mode}] lines={len(out_lines)} "
            f"conf={avg_conf:.3f} dl={t_dl:.1f}s onnx={t_inf:.1f}s total={elapsed:.1f}s"
        )
        return {
            "ok": True,
            "partial": False,
            "progress": 1.0,
            "lines": out_lines,
            "avgConfidence": round(avg_conf, 4),
            "offsetAppliedMs": round(offset_ms, 1),
            "offsetCorr": round(offset_corr, 4),
            "elapsedSec": round(elapsed, 2),
            "mode": mode,
            "deviceLabel": _active_device_label,
        }
    except InterruptedError:
        return {"ok": False, "error": "Cancelled"}
    except Exception as ex:
        log(f"align_song exception: {ex}")
        return {"ok": False, "error": str(ex)}
    finally:
        try:
            for p in work_dir.glob("*"):
                p.unlink(missing_ok=True)
            work_dir.rmdir()
        except Exception:
            pass


# =============================================================================
# Local HTTP Server (supports both `/align` JSON and `/align_stream` NDJSON!)
# =============================================================================

class AlignHandler(BaseHTTPRequestHandler):
    def log_message(self, fmt: str, *args: Any) -> None:
        pass

    def _send_json(self, code: int, obj: Dict[str, Any]) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, {
                "ok": True,
                "modelLoaded": _session is not None,
                "busy": _busy,
                "deviceLabel": _active_device_label,
                "providers": ort.get_available_providers(),
            })
            return
        self._send_json(404, {"ok": False})

    def do_POST(self) -> None:
        global _generation_id, _busy
        if self.path == "/unload":
            unload_model()
            self._send_json(200, {"ok": True})
            return

        if self.path in ("/align", "/align_stream"):
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                req = json.loads(raw.decode("utf-8"))
            except Exception:
                self._send_json(400, {"ok": False, "error": "Invalid JSON"})
                return

            _generation_id += 1
            my_gen = _generation_id

            if self.path == "/align_stream":
                self.send_response(200)
                self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
                self.send_header("Cache-Control", "no-cache")
                self.end_headers()

                def emit_ndjson(obj: Dict[str, Any]) -> None:
                    try:
                        line = (json.dumps(obj, ensure_ascii=False) + "\n").encode("utf-8")
                        self.wfile.write(line)
                        self.wfile.flush()
                    except Exception:
                        pass

                with _align_lock:
                    if my_gen != _generation_id:
                        emit_ndjson({"ok": False, "error": "Cancelled"})
                        return
                    _busy = True
                    try:
                        final_res = align_song(req, my_gen, on_partial=emit_ndjson)
                    finally:
                        _busy = False
                emit_ndjson(final_res)
                return

            with _align_lock:
                if my_gen != _generation_id:
                    self._send_json(200, {"ok": False, "error": "Cancelled"})
                    return
                _busy = True
                try:
                    result = align_song(req, my_gen)
                finally:
                    _busy = False
            self._send_json(200, result)
            return

        self._send_json(404, {"ok": False})


def main() -> None:
    global _model_dir, _tmp_dir, _default_device_mode
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=47829)
    ap.add_argument("--model-dir", required=True)
    ap.add_argument("--tmp-dir", required=True)
    ap.add_argument("--device", default="gpu", choices=["gpu", "auto", "cpu"])
    args = ap.parse_args()

    _model_dir = Path(args.model_dir)
    _tmp_dir = Path(args.tmp_dir)
    _default_device_mode = args.device
    _tmp_dir.mkdir(parents=True, exist_ok=True)

    for old in _tmp_dir.glob("job_*"):
        try:
            for p in old.glob("*"):
                p.unlink(missing_ok=True)
            old.rmdir()
        except Exception:
            pass

    threading.Thread(target=idle_reaper_loop, daemon=True).start()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), AlignHandler)
    log(f"Listening on http://127.0.0.1:{args.port}")
    server.serve_forever()


if __name__ == "__main__":
    main()
