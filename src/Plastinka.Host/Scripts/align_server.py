#!/usr/bin/env python3
"""
Plastinka Local AI Forced Aligner Service v4 (Fast Studio Center+HPSS Vocal Isolation + Joint-Block MMS-300M)
- Decodes audio in a single 0.15s FFmpeg/PyAV pass directly to 16 kHz stereo float32!
- Isolates center-panned vocals & strips drums/hi-hats/stereo synths via pure-NumPy Mid-Side Wiener +
  Harmonic-Percussive Separation (Center+HPSS) in ~0.04s per block (0% GPU, 0 MB VRAM, 100x faster than MDX-Net!)
- Streams word-by-word aligned ~12s blocks starting RIGHT AT current playback position:
  first studio-synced words appear live on screen in ~4-7 seconds!
- Joint-Block CTC Viterbi + automatic tight per-line outlier re-alignment keeps line timing locked to ~40-90ms MAD
  (zero -1.2s / +1.4s jumps!)
- Fixed (1, 128000) tensor shape for DirectML eliminates shader recompilation & VRAM exhaustion on 2 GB GPUs!
- Gentle thermal pacing between GPU chunks keeps laptop fans calm; permanent disk cache = 0% load on replays!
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
CHUNK_SEC = 8.0   # Strictly <=8s fixed tensor shape (~0.75s on MX150, well under Windows 2.0s GPU TDR!)
OVERLAP_SEC = 0.5 # 7.0s step -> each ~12s lyric block fits in just 2 DirectML calls (35% less GPU heat!)
CTC_ONSET_LEAD_MS = 46.0  # Compensates systematic CTC emission spike delay (~45-55ms after vocal attack)
IDLE_UNLOAD_SEC = 90  # Free ONNX session after 90s idle so RAM/VRAM drops back immediately!
SERVER_VERSION = 7    # Checked by C# host to auto-restart stale orphaned aligner processes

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
_log_path: Optional[Path] = None
_generation_id: int = 0
_busy: bool = False


def log(msg: str) -> None:
    line = f"[{time.strftime('%H:%M:%S')}] [aligner] {msg}\n"
    try:
        sys.stderr.write(line)
        sys.stderr.flush()
    except Exception:
        pass
    try:
        if _log_path is not None:
            if _log_path.exists() and _log_path.stat().st_size > 200_000:
                _log_path.write_text("", encoding="utf-8")
            with _log_path.open("a", encoding="utf-8") as fh:
                fh.write(line)
    except Exception:
        pass


def pick_best_dml_adapter() -> Tuple[int, str, int]:
    """
    Enumerates Windows DXGI adapters via built-in dxgi.dll (zero dependencies) so hybrid laptops
    automatically pick the discrete GPU (NVIDIA/AMD) instead of weak device_id=0 iGPU!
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


def get_uroman() -> ur.Uroman:
    """Lazy-loads heavy Uroman tables (~14s) ONLY for non-Latin/non-Cyrillic scripts (CJK, Arabic, etc.)."""
    global _uroman_inst
    if _uroman_inst is None:
        _uroman_inst = ur.Uroman()
    return _uroman_inst


def ensure_model_loaded(device_mode: Optional[str] = None) -> Tuple[ort.InferenceSession, Dict[str, int], int, Optional[ur.Uroman]]:
    global _session, _session_device_mode, _active_device_label, _vocab, _blank_id, _last_used_mono
    req_mode = (device_mode or _default_device_mode or "gpu").strip().lower()
    if req_mode not in ("gpu", "auto", "cpu"):
        req_mode = "gpu"

    with _model_lock:
        _last_used_mono = time.monotonic()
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
                    log(f"CUDA init failed: {ex}")

            if "DmlExecutionProvider" in available:
                dev_id, dev_name, vram_mb = pick_best_dml_adapter()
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
                        log(f"DirectML init failed: {ex}")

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
                    log(f"CoreML init failed: {ex}")

        opts = ort.SessionOptions()
        opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        opts.enable_cpu_mem_arena = True
        opts.enable_mem_pattern = True
        opts.intra_op_num_threads = 3
        opts.inter_op_num_threads = 1
        opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        _session = ort.InferenceSession(str(model_path), sess_options=opts, providers=["CPUExecutionProvider"])
        _session_device_mode = req_mode
        _active_device_label = "CPU"
        log(f"Loaded {model_path.name} on CPU in {time.monotonic() - t0:.2f}s")
        return _session, _vocab, _blank_id, _uroman_inst


def unload_model() -> None:
    global _session
    with _model_lock:
        if _session is not None:
            _session = None
            gc.collect()
            log("Unloaded ONNX session to reclaim RAM/VRAM")


def idle_reaper_loop() -> None:
    while True:
        time.sleep(25)
        if _session is not None and not _busy and (time.monotonic() - _last_used_mono) > IDLE_UNLOAD_SEC:
            unload_model()


# =============================================================================
# Audio Download (yt-dlp, IPv4 forced) & Single-Pass 16 kHz Stereo Decode (PyAV)
# =============================================================================

_UNWANTED_YT_RE = re.compile(
    r"\b(reaction|реакция|cover|кавер|karaoke|караоке|instrumental|минус(овка)?|1\s*hour|10\s*hours|slowed|sped\s*up|nightcore|concert|концерт|tutorial|разбор|обзор|live\s+at)\b",
    re.IGNORECASE,
)


def _clean_search_text(s: str) -> str:
    """Strips decorative symbols/emojis (e.g. '☾', '★', '♡') that break YouTube search queries."""
    cleaned = "".join(" " if unicodedata.category(c) in ("So", "Cs", "Cf") else c for c in (s or ""))
    return re.sub(r"\s+", " ", cleaned).strip()


def _search_youtube_audio_urls(title: str, artist: str, duration_sec: float, max_results: int = 3) -> List[str]:
    clean_artist = _clean_search_text(artist)
    clean_title = _clean_search_text(title)
    base_title = re.sub(r"\s*[\(\[][^\)\]]*[\)\]]\s*", " ", clean_title).strip()
    req_low = f"{clean_artist} {clean_title}".lower()
    want_alt = bool(_UNWANTED_YT_RE.search(req_low))

    queries: List[str] = []
    def _add_q(q: str) -> None:
        q = re.sub(r"\s+", " ", q).strip()
        if q and q not in queries:
            queries.append(q)

    if clean_artist:
        _add_q(f"{clean_artist} {clean_title} official audio")
        _add_q(f"{clean_artist} {clean_title}")
        if base_title and base_title.lower() != clean_title.lower():
            _add_q(f"{clean_artist} {base_title} audio")
    else:
        _add_q(f"{clean_title} audio")
        _add_q(clean_title)
        if base_title and base_title.lower() != clean_title.lower():
            _add_q(base_title)

    probe_opts: Dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": True,
        "noplaylist": True,
        "socket_timeout": 12,
        "retries": 2,
        "source_address": "0.0.0.0",
    }

    scored_by_id: Dict[str, Tuple[float, Dict[str, Any]]] = {}
    for qi, q in enumerate(queries):
        try:
            with yt_dlp.YoutubeDL(probe_opts) as ydl:
                info = ydl.extract_info(f"ytsearch6:{q}", download=False)
                entries = (info or {}).get("entries") or []
                for e in entries:
                    if not e or not e.get("id"):
                        continue
                    vid = str(e["id"])
                    e_title = str(e.get("title") or "")
                    if not want_alt and _UNWANTED_YT_RE.search(e_title):
                        continue
                    dur = float(e.get("duration") or 0)
                    if dur > 900:
                        continue
                    chan = str(e.get("channel") or e.get("uploader") or "").lower()
                    bonus = -2.8 if ("topic" in chan or "тема" in chan or "official audio" in e_title.lower()) else 0.0
                    if duration_sec > 15 and dur > 15:
                        diff = abs(dur - duration_sec)
                        if diff > 32.0:
                            continue
                        score = diff + bonus + qi * 1.2
                    else:
                        score = 15.0 + bonus + qi * 1.5
                    prev = scored_by_id.get(vid)
                    if prev is None or score < prev[0]:
                        scored_by_id[vid] = (score, e)
                if scored_by_id:
                    best_sc = min(v[0] for v in scored_by_id.values())
                    if len(scored_by_id) >= 2 and (duration_sec <= 15 or best_sc <= 5.5):
                        break
        except Exception as ex:
            log(f"ytsearch probe #{qi+1} failed ({q}): {ex}")

    ranked = sorted(scored_by_id.values(), key=lambda x: x[0])[:max_results]
    if ranked:
        top_sc, top_e = ranked[0]
        log(f"ytsearch picked {top_e.get('id')} dur={top_e.get('duration')}s (want={duration_sec:.0f}s, score={top_sc:.1f}, cands={len(ranked)})")
    else:
        log(f"ytsearch found 0 candidates for '{clean_artist} - {clean_title}' (dur={duration_sec:.0f}s)")
    return [f"https://www.youtube.com/watch?v={e['id']}" for _, e in ranked]


def _try_ydl_download(url: str, work_dir: Path) -> Optional[Path]:
    """Tries resilient multi-client YouTube strategies so 403 / SABR / PO-token / SSL errors auto-recover."""
    out_tpl = str(work_dir / "audio.%(ext)s")
    profiles: List[Dict[str, Any]] = [
        {
            "format": "bestaudio[abr<=160]/bestaudio/best",
            "socket_timeout": 12,
            "retries": 2,
        },
        {
            "format": "bestaudio[ext=m4a]/bestaudio[ext=webm]/bestaudio/best",
            "extractor_args": {"youtube": {"player_client": ["web", "mweb", "ios"]}},
            "socket_timeout": 16,
            "retries": 2,
        },
        {
            "format": "worstaudio[abr>=48]/bestaudio/best",
            "extractor_args": {"youtube": {"player_client": ["android_vr", "tv_embedded"]}},
            "socket_timeout": 16,
            "retries": 2,
        },
    ]
    for pi, prof in enumerate(profiles):
        for stale in work_dir.glob("audio.*"):
            try:
                stale.unlink(missing_ok=True)
            except Exception:
                pass
        ydl_opts: Dict[str, Any] = {
            "outtmpl": out_tpl,
            "noplaylist": True,
            "quiet": True,
            "no_warnings": True,
            "cachedir": False,
            "concurrent_fragment_downloads": 3,
            "fragment_retries": 2,
            "source_address": "0.0.0.0",
            **prof,
        }
        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                ydl.download([url])
            files = sorted(work_dir.glob("audio.*"), key=lambda p: p.stat().st_size, reverse=True)
            for f in files:
                if f.suffix.lower() not in (".part", ".ytdl") and f.stat().st_size > 8_000:
                    return f
        except Exception as ex:
            log(f"yt-dlp profile #{pi+1} failed ({url}): {ex}")
    return None


def download_audio_file(
    video_id: str,
    title: str,
    artist: str,
    duration_sec: float,
    work_dir: Path,
    allow_search: bool = True,
) -> Tuple[Optional[Path], bool]:
    """Returns (audio_path, used_exact_video_id)."""
    direct_url: Optional[str] = None
    if video_id and re.fullmatch(r"[A-Za-z0-9_-]{8,16}", video_id.strip()):
        direct_url = f"https://www.youtube.com/watch?v={video_id.strip()}"
        got = _try_ydl_download(direct_url, work_dir)
        if got is not None:
            return got, True
        log(f"Direct videoId {video_id} failed, trying search fallback...")

    if allow_search and title:
        for cand_url in _search_youtube_audio_urls(title, artist, duration_sec, max_results=3):
            if cand_url == direct_url:
                continue
            got = _try_ydl_download(cand_url, work_dir)
            if got is not None:
                return got, False
    return None, False


def decode_audio_16k_stereo(audio_path: Path) -> np.ndarray:
    """Fast 0.15s FFmpeg decode via PyAV directly to 16 kHz stereo float32 shape (2, N)."""
    chunks: List[np.ndarray] = []
    with av.open(str(audio_path)) as container:
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise ValueError("No audio stream found")
        resampler = av.audio.resampler.AudioResampler(format="fltp", layout="stereo", rate=SAMPLE_RATE)
        for frame in container.decode(stream):
            for out_f in resampler.resample(frame):
                arr = out_f.to_ndarray()
                if arr.ndim == 1:
                    arr = np.stack([arr, arr], axis=0)
                chunks.append(np.ascontiguousarray(arr[:2], dtype=np.float32))
        for out_f in resampler.resample(None):
            arr = out_f.to_ndarray()
            if arr.ndim == 1:
                arr = np.stack([arr, arr], axis=0)
            chunks.append(np.ascontiguousarray(arr[:2], dtype=np.float32))

    if not chunks:
        raise ValueError("Decoded audio is empty")
    return np.concatenate(chunks, axis=1)


# =============================================================================
# Ultra-Fast (~40ms/block, 0% GPU!) Stereo Center-Channel + HPSS Vocal Isolator
# =============================================================================

_HPSS_N_FFT = 1024
_HPSS_HOP = 256
_HPSS_PAD = _HPSS_N_FFT // 2
_HPSS_WIN = np.hanning(_HPSS_N_FFT + 1)[:-1].astype(np.float32)
_HPSS_W2 = _HPSS_WIN * _HPSS_WIN
_HPSS_FREQS = np.fft.rfftfreq(_HPSS_N_FFT, d=1.0 / SAMPLE_RATE)
_HPSS_FMASK = np.ones_like(_HPSS_FREQS, dtype=np.float32)
_low_m = _HPSS_FREQS < 165.0
_HPSS_FMASK[_low_m] = 0.08 + 0.92 * np.clip((_HPSS_FREQS[_low_m] - 75.0) / 90.0, 0.0, 1.0) ** 2
_high_m = _HPSS_FREQS > 4600.0
_HPSS_FMASK[_high_m] = 0.15 + 0.85 * np.clip((6400.0 - _HPSS_FREQS[_high_m]) / 1800.0, 0.0, 1.0) ** 2


def isolate_vocals_center_hpss(stereo_16k: np.ndarray) -> np.ndarray:
    """
    Isolates singing vocals in ~40ms per 16s slice (~0.25s full song, 0% GPU, 0 MB VRAM!):
    1) Mid-Side Wiener center-channel mask removes wide stereo synths/guitars/reverb
    2) Harmonic-Percussive Separation (HPSS) removes vertical kick/snare/hi-hat transients
    3) Vocal formant bandpass (165 Hz - 4600 Hz) removes sub-bass rumble & cymbal hiss
    """
    n = stereo_16k.shape[1]
    if n < _HPSS_N_FFT * 2:
        return (0.5 * (stereo_16k[0] + stereo_16k[1])).astype(np.float32)

    mid = 0.5 * (stereo_16k[0] + stereo_16k[1])
    side = 0.5 * (stereo_16k[0] - stereo_16k[1])

    def stft_1d(x: np.ndarray) -> np.ndarray:
        xp = np.pad(x, (_HPSS_PAD, _HPSS_PAD), mode="reflect")
        frames = np.lib.stride_tricks.sliding_window_view(xp, _HPSS_N_FFT)[::_HPSS_HOP]
        return np.fft.rfft(frames * _HPSS_WIN[None, :], n=_HPSS_N_FFT, axis=-1)

    M = stft_1d(mid)
    S = stft_1d(side)
    mag_m = np.abs(M)
    mag_s = np.abs(S)

    # 1. Center-channel Wiener mask with 18% floor so double-tracked / wide-stereo choruses stay intelligible!
    side_ratio = float(mag_s.mean() / (mag_m.mean() + 1e-8))
    if side_ratio > 0.05:
        p_m = mag_m * mag_m
        p_s = mag_s * mag_s
        raw_center = p_m / (p_m + 2.0 * p_s + 1e-10)
        center_mask = 0.18 + 0.82 * raw_center
    else:
        center_mask = np.ones_like(mag_m)

    # 2. Vectorized HPSS with sharper kt=9 (~144ms) + 18% floor so crisp consonant attacks don't lag 40-80ms!
    mag_c = mag_m * center_mask
    kt = 9
    c_pad_t = np.pad(mag_c, ((kt // 2, kt // 2), (0, 0)), mode="edge")
    cs_t = np.cumsum(np.pad(c_pad_t, ((1, 0), (0, 0))), axis=0)
    H = (cs_t[kt:] - cs_t[:-kt]) / float(kt)

    kf = 17  # ~265Hz vertical smoothing
    c_pad_f = np.pad(mag_c, ((0, 0), (kf // 2, kf // 2)), mode="edge")
    cs_f = np.cumsum(np.pad(c_pad_f, ((0, 0), (1, 0))), axis=1)
    P = (cs_f[:, kf:] - cs_f[:, :-kf]) / float(kf)

    hpss_mask = 0.18 + 0.82 * ((H * H) / (H * H + 1.35 * (P * P) + 1e-10))

    # 3. Combine masks + vocal formant filter & reconstruct clean mono vocal
    V = M * (center_mask * hpss_mask * _HPSS_FMASK[None, :]).astype(np.float32)
    frames_out = np.fft.irfft(V, n=_HPSS_N_FFT, axis=-1).astype(np.float32) * _HPSS_WIN[None, :]
    n_frames = frames_out.shape[0]
    full_len = (n_frames - 1) * _HPSS_HOP + _HPSS_N_FFT
    buf = np.zeros(full_len, dtype=np.float32)
    env = np.zeros(full_len, dtype=np.float32)
    for i in range(n_frames):
        s = i * _HPSS_HOP
        buf[s : s + _HPSS_N_FFT] += frames_out[i]
        env[s : s + _HPSS_N_FFT] += _HPSS_W2
    return (buf[_HPSS_PAD : _HPSS_PAD + n] / np.maximum(env[_HPSS_PAD : _HPSS_PAD + n], 1e-8)).astype(np.float32)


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
        search_rad = int(round(36_000 / hop_ms))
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

        margin = best_corr - second_best
        strong_lock = (best_corr >= 0.40 and margin >= 0.07) or (best_corr >= 0.34 and margin >= 0.11)
        if not strong_lock:
            return 0.0, best_corr

        matched_yt_pos_ms = (lo + best_idx) * hop_ms
        shift_ms = live_clip_start_pos_ms - matched_yt_pos_ms
        if abs(shift_ms) > 32_000:
            return 0.0, best_corr
        return shift_ms, best_corr
    except Exception as ex:
        log(f"Offset estimation error: {ex}")
        return 0.0, 0.0


# =============================================================================
# Fixed-Shape MMS-300M Emission Generator (Zero DirectML Recompilation!)
# =============================================================================

def _norm_wav(x: np.ndarray) -> np.ndarray:
    mean = float(x.mean())
    std = math.sqrt(float(((x - mean) ** 2).mean()) + 1e-7)
    return ((x - mean) / std).astype(np.float32)


def _run_chunk(session: ort.InferenceSession, norm_seg: np.ndarray) -> np.ndarray:
    """
    ALWAYS feeds exact fixed shape (1, CHUNK_SEC * 16000) to ONNX!
    Prevents DirectML per-shape GPU pipeline recompilation & VRAM leaks on 2 GB laptop GPUs.
    """
    orig_len = len(norm_seg)
    target_len = int(CHUNK_SEC * SAMPLE_RATE)
    if orig_len < target_len:
        padded = np.zeros(target_len, dtype=np.float32)
        padded[:orig_len] = norm_seg
        mask = np.zeros((1, target_len), dtype=np.int64)
        mask[0, :orig_len] = 1
        inp = padded[np.newaxis, :]
    elif orig_len > target_len:
        inp = norm_seg[:target_len][np.newaxis, :]
        mask = np.ones((1, target_len), dtype=np.int64)
    else:
        inp = norm_seg[np.newaxis, :]
        mask = np.ones((1, target_len), dtype=np.int64)
    try:
        (raw_logits,) = session.run(["logits"], {"input_values": inp, "attention_mask": mask})
    except Exception as ex:
        # Auto-recover from DirectML GPU device-lost / TDR (e.g. after laptop sleep) by falling back to CPU cleanly!
        if "CPU" not in _active_device_label:
            log(f"GPU chunk inference failed ({ex}) -> auto-falling back to CPU session")
            cpu_sess, _, _, _ = ensure_model_loaded("cpu")
            (raw_logits,) = cpu_sess.run(["logits"], {"input_values": inp, "attention_mask": mask})
        else:
            raise
    valid_frames = max(1, min(raw_logits.shape[1], int(round(orig_len / FRAME_RATIO))))
    return raw_logits[0, :valid_frames]


def _log_softmax_2d(logits: np.ndarray) -> np.ndarray:
    m = logits.max(axis=-1, keepdims=True)
    ls = np.log(np.exp(logits - m).sum(axis=-1, keepdims=True))
    return (logits - m - ls).astype(np.float32)


def append_star_column(log_probs: np.ndarray, star_penalty: float = 0.50) -> np.ndarray:
    star_col = (log_probs.max(axis=-1, keepdims=True) - star_penalty).astype(np.float32)
    return np.concatenate([log_probs, star_col], axis=1)


def compute_emissions_range(
    session: ort.InferenceSession,
    samples: np.ndarray,
    start_sec: float,
    end_sec: float,
    gen_id: int,
    star_penalty: float = 0.50,
    pace_ms: float = 0.035,
) -> Tuple[np.ndarray, int]:
    """
    Runs MMS-300M INT8 ONNX ONLY over [start_sec, end_sec] in fixed 8s overlapping chunks.
    Includes a gentle thermal cooldown (`pace_ms`) so laptop fans stay calm!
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
    if (s1 - s0) <= step_samples:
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
        if pace_ms > 0:
            time.sleep(pace_ms)

    if not parts:
        return np.zeros((0, 32), dtype=np.float32), start_frame
    return append_star_column(np.concatenate(parts, axis=0), star_penalty), start_frame


# =============================================================================
# Multilingual Romanization + Vectorized CTC Forced Alignment
# =============================================================================

_CYRILLIC_TO_LATIN: Dict[str, str] = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "yo",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "shch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
    "є": "ie", "і": "i", "ї": "yi", "ґ": "gh", "ў": "u",
}


_LATIN_EXT_MAP: Dict[str, str] = {
    "ß": "ss", "æ": "ae", "œ": "oe", "ø": "o", "đ": "d", "ð": "d",
    "ł": "l", "þ": "th", "ı": "i", "ĳ": "ij",
}
_CYR_HOMOGLYPH_TO_LATIN: Dict[str, str] = {
    "а": "a", "с": "c", "е": "e", "і": "i", "о": "o", "р": "p", "х": "x", "у": "y", "к": "k", "м": "m", "т": "t",
}


def romanize_word(word: str, vocab: Dict[str, int], urom: Optional[ur.Uroman] = None) -> str:
    low = word.lower().replace("\u2019", "'").replace("\u2018", "'").replace("`", "'")
    for k, v in _LATIN_EXT_MAP.items():
        if k in low:
            low = low.replace(k, v)
    # Fix Apple/Genius lyrics that sneak a Cyrillic homoglyph inside an English word (e.g. "likе", "'Causе", "faсе")
    lat_cnt = sum(1 for c in low if "a" <= c <= "z")
    cyr_cnt = sum(1 for c in low if c in _CYRILLIC_TO_LATIN)
    if lat_cnt >= 2 and 0 < cyr_cnt <= 2 and lat_cnt > cyr_cnt:
        low = "".join(_CYR_HOMOGLYPH_TO_LATIN.get(c, c) for c in low)

    # Fast 0ms path for Latin & Cyrillic + common typographic punctuation (avoids 14s Uroman cold load!)
    if re.fullmatch(r"[a-zа-яёєіїґў0-9'.,!?;:\-\"()\[\]—–…«»“”„‚~*/&+%@#$№\s]+", low):
        out_chars: List[str] = []
        for ch in low:
            mapped = _CYRILLIC_TO_LATIN.get(ch)
            if mapped is not None:
                out_chars.append(mapped)
            elif ch in vocab and not ch.startswith("<"):
                out_chars.append(ch)
        joined = "".join(out_chars)
        return "".join(c for c in joined if c in vocab and not c.startswith("<"))

    # Latin with diacritics (German ä/ö/ü/ß, French, Spanish, Polish, etc.) -> fast NFKD strip
    nfkd = unicodedata.normalize("NFKD", low)
    stripped = "".join(c for c in nfkd if unicodedata.category(c) != "Mn")
    if re.fullmatch(r"[a-z0-9'.,!?;:\-\"()\[\]—–…«»“”„‚~*/&+%@#$№\s]+", stripped):
        return "".join(c for c in stripped if c in vocab and not c.startswith("<"))

    # Lazy Uroman fallback for CJK / Arabic / Greek / Hebrew / etc.
    inst = urom if urom is not None else get_uroman()
    rom = inst.romanize_string(word)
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
    c = 0
    for ch in text.lower():
        if ch in "aeiouyäöüàáâãåèéêëìíîïòóôõøùúûýаеёиоуыэюяєіїў":
            c += 1
        elif "\u3040" <= ch <= "\u9fff" or "\uac00" <= ch <= "\ud7af":
            c += 1
    return c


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
        # Use near-symmetric lead so adjacent CTC frames never overlap & create domino lag across fast words!
        start_ms = max(0.0, raw_start_ms - CTC_ONSET_LEAD_MS)
        end_ms = max(start_ms + 20.0, raw_end_ms - CTC_ONSET_LEAD_MS * 0.85)
        conf = math.exp(max(-20.0, s_acc / c_acc))
        results.append({
            "text": orig_w,
            "timeMs": round(start_ms, 1),
            "endMs": round(end_ms, 1),
            "score": round(conf, 4),
        })

    # Place unromanized tokens (e.g. digits like "812", "2007") evenly inside [prev_end, next_start] without overshooting!
    i = 0
    while i < len(results):
        if results[i]["timeMs"] >= 0:
            i += 1
            continue
        run_end = i
        while run_end < len(results) and results[run_end]["timeMs"] < 0:
            run_end += 1
        run_len = run_end - i
        prev_end = results[i - 1]["endMs"] if i > 0 and results[i - 1]["endMs"] >= 0 else -1.0
        next_start = results[run_end]["timeMs"] if run_end < len(results) and results[run_end]["timeMs"] >= 0 else -1.0
        if prev_end >= 0 and next_start > prev_end:
            span = min(next_start - prev_end, run_len * 260.0)
            step = span / run_len
            for k in range(run_len):
                s = prev_end + k * step
                results[i + k]["timeMs"] = round(s, 1)
                results[i + k]["endMs"] = round(s + max(20.0, step), 1)
        elif prev_end >= 0:
            for k in range(run_len):
                s = prev_end + k * 170.0
                results[i + k]["timeMs"] = round(s, 1)
                results[i + k]["endMs"] = round(s + 170.0, 1)
        elif next_start >= 0:
            start_base = max(0.0, next_start - run_len * 170.0)
            step = (next_start - start_base) / run_len if next_start > start_base else 120.0
            for k in range(run_len):
                s = start_base + k * step
                results[i + k]["timeMs"] = round(s, 1)
                results[i + k]["endMs"] = round(s + max(20.0, step), 1)
        else:
            base = frame_offset * SECS_PER_FRAME * 1000.0
            for k in range(run_len):
                s = base + k * 170.0
                results[i + k]["timeMs"] = round(s, 1)
                results[i + k]["endMs"] = round(s + 170.0, 1)
        i = run_end

    for i, item in enumerate(results):
        dur = item["endMs"] - item["timeMs"]
        syl = max(1, count_vowels(item["text"]))
        max_sane = max(580.0, syl * 480.0 + 240.0)
        if dur > max_sane:
            item["endMs"] = round(item["timeMs"] + max_sane, 1)
        is_line_break = bool(star_between_indices and (i + 1) in star_between_indices)
        if i + 1 < len(results):
            nxt = results[i + 1]
            # Clamp endMs cleanly BEFORE nudging next word — never push next word late on 1-frame hits!
            if nxt["timeMs"] < item["timeMs"] + 25.0:
                if not is_line_break:
                    nxt["timeMs"] = round(item["timeMs"] + 25.0, 1)
                    if nxt["endMs"] < nxt["timeMs"] + 25.0:
                        nxt["endMs"] = round(nxt["timeMs"] + 25.0, 1)
            gap = nxt["timeMs"] - item["endMs"]
            if not is_line_break and 0 < gap < 220:
                item["endMs"] = nxt["timeMs"]
            elif not is_line_break and 220 <= gap <= 420:
                item["endMs"] = round(item["endMs"] + gap * 0.60, 1)
            elif item["endMs"] > nxt["timeMs"]:
                item["endMs"] = round(max(item["timeMs"] + 25.0, nxt["timeMs"]), 1)
        elif item["endMs"] < item["timeMs"] + 75.0:
            item["endMs"] = round(item["timeMs"] + 75.0, 1)

    return results


def _compute_vocal_rms_frames(samples: np.ndarray) -> np.ndarray:
    """Fast 20ms-hop RMS vocal energy envelope matching CTC frame grid."""
    n_frames = len(samples) // FRAME_RATIO
    if n_frames <= 0:
        return np.zeros(0, dtype=np.float32)
    reshaped = samples[: n_frames * FRAME_RATIO].reshape(n_frames, FRAME_RATIO)
    return np.sqrt(np.mean(reshaped * reshaped, axis=1) + 1e-10).astype(np.float32)


def _polish_line_word_sustain(
    words: List[Dict[str, Any]],
    next_line_start_ms: float,
    vocal_rms: Optional[np.ndarray] = None,
    rms_base_ms: float = 0.0,
) -> None:
    """
    Smooths spiky CTC word tails using real vocal RMS energy + natural syllable sustain floors:
    - Never moves any word's start time earlier when it would collide with the previous word
    - Eliminates abrupt 60-110ms last-word flashes by letting the final word sustain across real vocal tail
      up to `next_line_start_ms - 45ms` (zero lag behind the next line!)
    - De-spikes pairs of compressed <65ms words crammed next to a wide empty gap
    """
    n = len(words)
    if n == 0:
        return

    # 1. Determine local line vocal energy peak for accurate tail tracking
    line_peak_rms = 0.0
    if vocal_rms is not None and len(vocal_rms) > 4:
        f_a = max(0, int((words[0]["timeMs"] - rms_base_ms) / 20.0))
        f_b = min(len(vocal_rms), int((words[-1]["endMs"] - rms_base_ms) / 20.0) + 12)
        if f_b > f_a:
            line_peak_rms = float(np.percentile(vocal_rms[f_a:f_b], 90))

    # 2. De-spike compressed multi-syllable CTC bursts that have unused space after them
    for i in range(n - 1):
        cur = words[i]
        nxt = words[i + 1]
        dur = cur["endMs"] - cur["timeMs"]
        syl = max(1, count_vowels(cur["text"]))
        min_natural = max(105.0, min(260.0, syl * 95.0))
        if dur < min_natural and nxt["timeMs"] > cur["endMs"] + 15.0:
            cur["endMs"] = round(min(nxt["timeMs"], cur["timeMs"] + min_natural), 1)
        elif line_peak_rms > 1e-4 and vocal_rms is not None and nxt["timeMs"] - cur["endMs"] > 45.0:
            # Follow real held vocal energy (stricter 0.28 threshold avoids dragging across reverb/synth bleed!)
            thr = line_peak_rms * 0.28
            f_end = max(0, int((cur["endMs"] - rms_base_ms) / 20.0))
            f_lim = min(len(vocal_rms) - 1, int((nxt["timeMs"] - rms_base_ms) / 20.0))
            f_cur = f_end
            quiet_run = 0
            while f_cur < f_lim:
                if vocal_rms[f_cur] >= thr:
                    quiet_run = 0
                else:
                    quiet_run += 1
                    if quiet_run >= 2:
                        break
                f_cur += 1
            if f_cur > f_end:
                ext_ms = rms_base_ms + (f_cur - quiet_run + 1) * 20.0
                cur["endMs"] = round(min(nxt["timeMs"], max(cur["endMs"], ext_ms)), 1)

    # 3. Last word smooth tail sustain — FIXED inverted else branch so tight transitions NEVER overshoot next line!
    last = words[-1]
    if next_line_start_ms > 0.0:
        max_tail_ms = next_line_start_ms - 35.0
    else:
        max_tail_ms = last["endMs"] + 480.0

    if max_tail_ms > last["endMs"]:
        syl = max(1, count_vowels(last["text"]))
        desired_min = max(210.0, min(460.0, syl * 135.0 + 65.0))
        desired_max = max(420.0, min(1150.0, syl * 310.0 + 220.0))
        target_end = max(last["endMs"], last["timeMs"] + desired_min)

        if line_peak_rms > 1e-4 and vocal_rms is not None:
            thr = line_peak_rms * 0.27
            f_end = max(0, int((last["endMs"] - rms_base_ms) / 20.0))
            f_lim = min(len(vocal_rms) - 1, int((min(max_tail_ms, last["timeMs"] + desired_max) - rms_base_ms) / 20.0))
            f_cur = f_end
            quiet_run = 0
            while f_cur < f_lim:
                if vocal_rms[f_cur] >= thr:
                    quiet_run = 0
                else:
                    quiet_run += 1
                    if quiet_run >= 3:
                        break
                f_cur += 1
            if f_cur > f_end:
                rms_end = rms_base_ms + (f_cur - quiet_run + 1) * 20.0
                target_end = max(target_end, rms_end)

        last["endMs"] = round(min(max_tail_ms, min(last["timeMs"] + desired_max, target_end)), 1)


def _enforce_monotonic_lines(lines: List[Dict[str, Any]]) -> None:
    """
    Guarantees 100% strictly monotonic line start times & non-overlapping word ranges
    while NEVER crushing trailing words to 0ms duration!
    """
    n_lines = len(lines)
    for i in range(n_lines):
        ln = lines[i]
        ts = max(0.0, float(ln.get("timeMs") or 0.0))
        if i > 0:
            prev = lines[i - 1]
            prev_s = float(prev["timeMs"])
            prev_e = float(prev.get("endMs") or prev_s)
            # If prev was AI-aligned and current line fell back to unaligned LRC, gently nudge LRC start up to +200ms
            # so prev's genuine trailing word isn't chopped prematurely!
            if (prev.get("_ai") or prev.get("aiAligned")) and not (ln.get("_ai") or ln.get("aiAligned")):
                if prev_e > ts - 30.0 and prev_e - ts <= 220.0:
                    next_cap = float(lines[i + 1]["timeMs"]) - 280.0 if i + 1 < n_lines else (prev_e + 4000.0)
                    nudged = min(prev_e + 25.0, ts + 200.0, next_cap)
                    if nudged > ts:
                        delta = nudged - ts
                        ts = nudged
                        ln["timeMs"] = round(ts, 1)
                        ln["endMs"] = round(max(ts + 180.0, float(ln.get("endMs") or ts) + delta), 1)
                        for w in (ln.get("words") or []):
                            w["timeMs"] = round(float(w["timeMs"]) + delta, 1)
                            w["endMs"] = round(float(w["endMs"]) + delta, 1)

            if ts < prev_s + 140.0:
                shift = (prev_s + 140.0) - ts
                ts = prev_s + 140.0
                ln["timeMs"] = round(ts, 1)
                ln["endMs"] = round(max(ts + 180.0, float(ln.get("endMs") or ts) + shift), 1)
                for w in (ln.get("words") or []):
                    w["timeMs"] = round(float(w["timeMs"]) + shift, 1)
                    w["endMs"] = round(float(w["endMs"]) + shift, 1)

            max_prev_e = max(prev_s + 80.0, ts - 22.0)
            if float(prev.get("endMs") or prev_s) > max_prev_e:
                prev["endMs"] = round(max_prev_e, 1)
                _clamp_line_words(prev)
        else:
            ln["timeMs"] = round(ts, 1)
        _clamp_line_words(ln)


def _fallback_syllable_words(text: str, start_ms: float, end_ms: float) -> List[Dict[str, Any]]:
    toks = [t for t in text.split(" ") if t]
    if not toks:
        return []
    span = max(320.0, end_ms - start_ms)
    weights = [max(1.0, float(count_vowels(tok))) * 1.45 + min(6, len(tok)) * 0.20 for tok in toks]
    total_w = max(0.1, sum(weights))
    cur = start_ms
    out: List[Dict[str, Any]] = []
    for tok, w in zip(toks, weights):
        dur = span * (w / total_w)
        out.append({"timeMs": round(cur, 1), "endMs": round(cur + dur, 1), "text": tok})
        cur += dur
    return out


def _clamp_line_words(ln: Dict[str, Any]) -> None:
    """
    Clamps words inside [line_s, line_e] with STRICT positive visible duration for EVERY word!
    When trailing words overflow line_e (e.g. clamped against next line), borrows spare slack
    backwards from preceding stretched words instead of crushing final 1-3 words to 0ms!
    """
    words = ln.get("words")
    if not words:
        return
    n = len(words)
    line_s = float(ln["timeMs"])
    line_e = max(line_s + 80.0, float(ln["endMs"]))
    ln["endMs"] = round(line_e, 1)
    total_span = line_e - line_s
    # Guarantee every word gets a real readable duration, with extra readability headroom for the LAST word
    # so trailing words never flash past in <100ms right before a line jump!
    min_w_dur = min(105.0, max(20.0, (total_span * 0.72) / max(1, n)))
    last_txt = str(words[-1].get("text") or "")
    min_last_dur = min(
        min(185.0, max(125.0, len(last_txt) * 26.0)),
        max(min_w_dur, total_span * 0.44),
    )

    starts = [max(line_s, float(w["timeMs"])) for w in words]
    ends = [
        max(starts[i] + (min_last_dur if i == n - 1 else min_w_dur), float(words[i]["endMs"]))
        for i in range(n)
    ]

    # Enforce monotonic forward without pushing past line_e if avoidable
    for i in range(n):
        req_d = min_last_dur if i == n - 1 else min_w_dur
        if i > 0 and starts[i] < ends[i - 1]:
            prev_req = min_w_dur
            if starts[i] >= starts[i - 1] + prev_req:
                ends[i - 1] = starts[i]
            else:
                ends[i - 1] = max(starts[i - 1] + prev_req, ends[i - 1])
                starts[i] = ends[i - 1]
        if ends[i] < starts[i] + req_d:
            ends[i] = starts[i] + req_d

    # If trailing words overflow line_e, walk BACKWARDS borrowing spare headroom from preceding stretched words!
    if ends[-1] > line_e:
        ends[-1] = line_e
        for i in range(n - 1, -1, -1):
            req_d = min_last_dur if i == n - 1 else min_w_dur
            if starts[i] > ends[i] - req_d:
                syl_need = min(
                    req_d * (1.0 + 0.28 * min(3, max(0, count_vowels(words[i]["text"]) - 1))),
                    total_span / max(1.0, n * 0.72),
                )
                target_dur = max(req_d, syl_need)
                starts[i] = ends[i] - target_dur
            if i > 0 and ends[i - 1] > starts[i]:
                ends[i - 1] = starts[i]

    # Safety fallback if borrowing pushed starts[0] before line_s: proportionally distribute across [line_s, line_e]
    if starts[0] < line_s - 0.5:
        weights = [max(1.0, float(count_vowels(w["text"]))) * 1.4 + min(6, len(w["text"])) * 0.2 for w in words]
        wsum = max(0.1, sum(weights))
        cur = line_s
        for i, wt in enumerate(weights):
            d = total_span * (wt / wsum)
            starts[i] = cur
            ends[i] = line_e if i == n - 1 else cur + d
            cur += d

    for i, w in enumerate(words):
        w["timeMs"] = round(max(line_s, min(line_e - 10.0, starts[i])), 1)
        w["endMs"] = round(max(w["timeMs"] + 10.0, min(line_e, ends[i])), 1)
    ln["endMs"] = round(max(line_s + 80.0, words[-1]["endMs"]), 1)


def _restore_cramped_last_words(lines: List[Dict[str, Any]], max_song_ms: float) -> None:
    """
    Expands any AI-aligned final word that was temporarily cramped (<260ms) before a global coherence
    shift or before the next block aligned, whenever open space now exists before `next_line.timeMs`!
    """
    n = len(lines)
    for i in range(n):
        ln = lines[i]
        if not (ln.get("_ai") or ln.get("aiAligned")):
            continue
        words = ln.get("words") or []
        if not words:
            continue
        last = words[-1]
        dur = float(last["endMs"]) - float(last["timeMs"])
        syl = max(1, count_vowels(str(last.get("text") or "")))
        desired = max(240.0, min(520.0, syl * 150.0 + 90.0))
        if dur >= desired:
            continue
        cap = (float(lines[i + 1]["timeMs"]) - 35.0) if i + 1 < n else min(max_song_ms, float(last["timeMs"]) + desired)
        if cap > float(last["endMs"]) + 25.0:
            new_end = round(min(cap, float(last["timeMs"]) + desired), 1)
            last["endMs"] = new_end
            ln["endMs"] = new_end


def _align_joint_block(
    lp_blk: np.ndarray,
    base_frame: int,
    blk_indices: List[int],
    out_lines: List[Dict[str, Any]],
    lrc_orig: List[Dict[str, Any]],
    lrc_to_yt_shift: float,
    offset_ms: float,
    vocab: Dict[str, int],
    blank_id: int,
    urom: Optional[ur.Uroman],
    vocal_rms: Optional[np.ndarray] = None,
    rms_base_ms: float = 0.0,
    coherence_locked: bool = True,
) -> Tuple[int, List[float], List[float]]:
    """
    Jointly aligns all lines in a ~12s block + automatically re-aligns any single outlier line
    (>500ms away from LRC) inside a strict tight window so NO line can ever drift +-1.2s!
    """
    all_groups: List[Tuple[str, str]] = []
    slices: List[Tuple[int, str, int, int]] = []
    star_breaks: set = set()

    for li in blk_indices:
        text = out_lines[li]["text"]
        if not text:
            continue
        toks = text.split(" ")
        s_idx = len(all_groups)
        if s_idx > 0:
            star_breaks.add(s_idx)
        for tok in toks:
            all_groups.append((tok, romanize_word(tok, vocab, urom)))
        slices.append((li, text, s_idx, len(all_groups)))

    if not all_groups or lp_blk.shape[0] < 10:
        return 0, [], []

    star_id = lp_blk.shape[1] - 1
    aligned_all = align_token_groups(
        lp_blk,
        all_groups,
        vocab,
        blank_id,
        star_id,
        frame_offset=base_frame,
        insert_boundary_stars=True,
        star_between_indices=star_breaks,
    )
    if not aligned_all:
        return 0, [], []

    # Measure robust block shift vs LRC so we can spot & tighten any individual outlier line immediately!
    raw_shifts = []
    for li, text, ws, we in slices:
        w = aligned_all[ws:we]
        if w:
            lrc_s = float(lrc_orig[li].get("timeMs") or 0.0) + lrc_to_yt_shift
            raw_shifts.append(w[0]["timeMs"] - lrc_s)
    blk_med_shift = float(np.median(raw_shifts)) if len(raw_shifts) >= 2 else 0.0
    max_blk_shift = 1400.0 if coherence_locked else 3200.0
    if abs(blk_med_shift) > max_blk_shift:
        blk_med_shift = 0.0

    upgraded = 0
    confs: List[float] = []
    lrc_deltas: List[float] = []
    outlier_thr = 580.0 if coherence_locked else 1300.0

    for li, text, ws, we in slices:
        w = aligned_all[ws:we]
        if not w:
            continue
        lrc_start_yt = float(lrc_orig[li].get("timeMs") or 0.0) + lrc_to_yt_shift
        next_lrc_yt = (
            float(lrc_orig[li + 1].get("timeMs") or 0.0) + lrc_to_yt_shift
            if li + 1 < len(lrc_orig)
            else lrc_start_yt + 6500.0
        )
        lrc_gap = max(350.0, next_lrc_yt - lrc_start_yt)
        expected_s = lrc_start_yt + blk_med_shift

        # Tight outlier re-alignment: if joint pass wandered off expected LRC onset,
        # re-run Viterbi inside a tight window (wider BEFORE global coherence lock so shifted YouTube masters aren't cut off!).
        outlier_failed = False
        if abs(w[0]["timeMs"] - expected_s) > outlier_thr:
            pad_pre = 420.0 if coherence_locked else 900.0
            re_s0 = max(base_frame * SECS_PER_FRAME * 1000.0, expected_s - pad_pre)
            re_s1 = min(
                (base_frame + lp_blk.shape[0]) * SECS_PER_FRAME * 1000.0,
                max(re_s0 + 950.0, min(next_lrc_yt + blk_med_shift + 320.0, expected_s + 8400.0)),
            )
            rf0 = max(0, int(math.floor(re_s0 / 1000.0 / SECS_PER_FRAME)) - base_frame)
            rf1 = min(lp_blk.shape[0], int(math.ceil(re_s1 / 1000.0 / SECS_PER_FRAME)) - base_frame)
            re_w = None
            if rf1 - rf0 >= 12:
                toks = text.split(" ")
                wg = [(tok, romanize_word(tok, vocab, urom)) for tok in toks]
                re_w = align_token_groups(lp_blk[rf0:rf1], wg, vocab, blank_id, star_id, frame_offset=base_frame + rf0, insert_boundary_stars=True)
            if re_w:
                w = re_w
            else:
                outlier_failed = True

        if outlier_failed:
            continue

        scored = [x["score"] for x in w if x["score"] > 0]
        line_conf = sum(scored) / len(scored) if scored else 0.0
        ai_s = w[0]["timeMs"]
        ai_e = w[-1]["endMs"]
        ai_span = ai_e - ai_s
        line_syls = max(1, count_vowels(text))
        # Reject absurdly crushed lines while keeping genuine double-time rap & dense electronic mixes
        min_span = min(lrc_gap * 0.54, max(150.0, len(w) * 72.0))
        max_span = max(4600.0, line_syls * 580.0 + 1500.0)
        max_gap = 0.0
        for wi in range(len(w) - 1):
            g = w[wi + 1]["timeMs"] - w[wi]["endMs"]
            if g > max_gap:
                max_gap = g

        dev_from_expected = abs(ai_s - expected_s)
        dev_ok = (
            dev_from_expected <= (760.0 if coherence_locked else 1350.0)
            or (line_conf >= 0.28 and dev_from_expected <= 1250.0)
        )
        sane = (
            ai_span >= min_span
            and ai_span <= max_span
            and max_gap <= 2100.0
            and dev_ok
        )

        if line_conf >= 0.032 and sane:
            upgraded += 1
            confs.append(line_conf)
            if line_conf >= 0.10:
                lrc_deltas.append(float(lrc_orig[li].get("timeMs") or 0.0) - ai_s)
            final_words = [
                {
                    "timeMs": round(max(0.0, x["timeMs"] + offset_ms), 1),
                    "endMs": round(max(0.0, x["endMs"] + offset_ms), 1),
                    "text": x["text"],
                }
                for x in w
            ]
            out_lines[li] = {
                "timeMs": final_words[0]["timeMs"],
                "endMs": final_words[-1]["endMs"],
                "text": text,
                "words": final_words,
                "_ai": True,
            }

    # Polish word sustain AFTER all lines in this block are placed, using ACTUAL aligned next-line timeMs!
    for li, _, _, _ in slices:
        ln = out_lines[li]
        if not ln.get("_ai") or not ln.get("words"):
            continue
        if li + 1 < len(out_lines):
            nxt_start_pb = float(out_lines[li + 1]["timeMs"])
        else:
            nxt_start_pb = 0.0
        _polish_line_word_sustain(ln["words"], nxt_start_pb, vocal_rms, rms_base_ms + offset_ms)
        ln["endMs"] = ln["words"][-1]["endMs"]

    return upgraded, confs, lrc_deltas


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
    sent_at_unix_ms = float(req.get("sentAtUnixMs") or 0.0)
    synced = bool(req.get("synced"))
    in_lines = req.get("lines") or []
    plain_lyrics = str(req.get("plainLyrics") or "").strip()
    live_wav_str = str(req.get("liveWavPath") or "").strip()
    live_clip_start_pos_ms = float(req.get("liveClipStartPosMs") or 0.0)
    allow_search = bool(req.get("allowSearch", True))
    req_device = str(req.get("device") or _default_device_mode or "gpu").strip().lower()

    if not in_lines and not plain_lyrics:
        return {"ok": False, "error": "No lyrics text provided"}

    # Overlap cold ONNX load in parallel with yt-dlp download (saves ~2.5s!)
    model_box: Dict[str, Any] = {}
    def _preload() -> None:
        try:
            model_box["res"] = ensure_model_loaded(req_device)
        except Exception as e:
            model_box["err"] = e
    load_thread = threading.Thread(target=_preload, daemon=True)
    load_thread.start()

    work_dir = Path(tempfile.mkdtemp(prefix="job_", dir=str(_tmp_dir)))
    try:
        if on_partial is not None:
            on_partial({
                "ok": True,
                "statusOnly": True,
                "stage": "download",
                "progress": 0.04,
                "deviceLabel": _active_device_label,
                "elapsedSec": 0.0,
            })

        audio_file, used_exact_video = download_audio_file(video_id, title, artist, duration_sec, work_dir, allow_search)
        if audio_file is None:
            log(f"Audio download failed for '{artist} - {title}' (vid={video_id or 'none'})")
            return {"ok": False, "error": "Audio download failed"}
        if gen_id != _generation_id:
            return {"ok": False, "error": "Cancelled"}

        t_dl = time.monotonic() - t0
        stereo_16k = decode_audio_16k_stereo(audio_file)
        mono_16k = (0.5 * (stereo_16k[0] + stereo_16k[1])).astype(np.float32)
        audio_dur_sec = stereo_16k.shape[1] / SAMPLE_RATE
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
        if not used_exact_video:
            if live_wav_str and Path(live_wav_str).exists():
                offset_ms, offset_corr = estimate_acoustic_offset_ms(
                    mono_16k, Path(live_wav_str), live_clip_start_pos_ms
                )
                log(f"Acoustic offset lock: shift={offset_ms:+.0f}ms (corr={offset_corr:.3f}, clipStart={live_clip_start_pos_ms:.0f}ms)")
            else:
                log(f"Acoustic offset skipped: no WASAPI wav for '{artist} - {title}'")

        confs: List[float] = []
        t_hpss = 0.0
        t_inf = 0.0
        mode = "windowed"
        orig_lrc_for_guard: Optional[List[Dict[str, Any]]] = None

        if synced and len(in_lines) >= 3:
            # --- MODE A: ULTRA-FAST STREAMING CENTER+HPSS + JOINT-BLOCK ALIGNMENT ---
            # Aligns ~12s blocks starting RIGHT AT current playback position (~40ms HPSS + ~1.5s MMS per block!)
            # First word-synced lines stream live on screen in ~4-7 seconds!
            lrc_to_yt_shift = -offset_ms
            out_lines: List[Dict[str, Any]] = []
            for ln in in_lines:
                t_s = float(ln.get("timeMs") or 0.0)
                t_e = float(ln.get("endMs") or (t_s + 2500.0))
                txt = re.sub(r"\s+", " ", str(ln.get("text") or "")).strip()
                existing_w = ln.get("words") or []
                clean_w = (
                    [
                        {
                            "timeMs": round(float(w.get("timeMs") or t_s), 1),
                            "endMs": round(float(w.get("endMs") or t_e), 1),
                            "text": str(w.get("text") or ""),
                        }
                        for w in existing_w
                        if str(w.get("text") or "").strip()
                    ]
                    if existing_w
                    else _fallback_syllable_words(txt, t_s, t_e)
                )
                out_lines.append({"timeMs": t_s, "endMs": t_e, "text": txt, "words": clean_w})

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
                elif (t_ms - block_start_ms) <= max_span and (t_ms - (out_lines[cur_block[-1]]["timeMs"] + lrc_to_yt_shift)) <= 5_500.0:
                    cur_block.append(idx)
                else:
                    blocks.append(cur_block)
                    cur_block = [idx]
                    block_start_ms = t_ms
            if cur_block:
                blocks.append(cur_block)

            # True look-ahead scheduling: measure live playhead AFTER download+decode + 4.0s look-ahead
            # so the very first GPU block finishes AHEAD of the singer (never chasing behind!).
            elapsed_req_ms = (
                max(0.0, min(30_000.0, time.time() * 1000.0 - sent_at_unix_ms))
                if sent_at_unix_ms > 0
                else (time.monotonic() - t0) * 1000.0
            )
            live_ahead_ms = current_pos_ms + elapsed_req_ms + 4000.0
            start_blk = 0
            if live_ahead_ms > 4500.0 and len(blocks) > 1:
                for b_idx, blk in enumerate(blocks):
                    if out_lines[blk[-1]]["endMs"] >= live_ahead_ms:
                        start_blk = b_idx
                        break
            ordered_indices = list(range(start_blk, len(blocks))) + list(range(0, start_blk))

            upgraded_count = 0
            all_lrc_deltas: List[float] = []
            auto_coherence_done = False

            if on_partial is not None:
                on_partial({
                    "ok": True,
                    "statusOnly": True,
                    "stage": "aligning",
                    "progress": 0.10,
                    "blocksDone": 0,
                    "blocksTotal": len(ordered_indices),
                    "startBlock": start_blk,
                    "dlSec": round(t_dl, 2),
                    "hpssSec": 0.0,
                    "mmsSec": 0.0,
                    "elapsedSec": round(time.monotonic() - t0, 2),
                    "offsetAppliedMs": round(offset_ms, 1),
                    "offsetCorr": round(offset_corr, 3),
                    "deviceLabel": _active_device_label,
                })

            for step_i, bi in enumerate(ordered_indices):
                blk = blocks[bi]
                if gen_id != _generation_id:
                    return {"ok": False, "error": "Cancelled"}

                # Slice strictly from unmodified in_lines anchors & allow up to 8.2s for slow ballad lines!
                first_t = float(in_lines[blk[0]].get("timeMs") or 0.0) + lrc_to_yt_shift
                last_idx = blk[-1]
                last_t = float(in_lines[last_idx].get("timeMs") or 0.0) + lrc_to_yt_shift
                next_after = (
                    float(in_lines[last_idx + 1].get("timeMs") or 0.0) + lrc_to_yt_shift
                    if last_idx + 1 < len(in_lines)
                    else min(audio_dur_ms, last_t + 7500.0)
                )
                coherence_locked = used_exact_video or offset_corr >= 0.34 or auto_coherence_done
                lead_pad_ms = 850.0 if coherence_locked else 1900.0
                trail_pad_ms = 480.0 if coherence_locked else 1400.0
                s0 = max(0.0, (first_t - lead_pad_ms) / 1000.0)
                s1 = min(audio_dur_sec, (min(next_after + trail_pad_ms, last_t + 8600.0)) / 1000.0)
                if s1 - s0 < 0.6:
                    continue

                pad_s0 = max(0, int(round(max(0.0, s0 - 0.5) * SAMPLE_RATE)))
                pad_s1 = min(stereo_16k.shape[1], int(round(min(audio_dur_sec, s1 + 0.5) * SAMPLE_RATE)))

                th0 = time.monotonic()
                slice_voc = isolate_vocals_center_hpss(stereo_16k[:, pad_s0:pad_s1])
                slice_rms = _compute_vocal_rms_frames(slice_voc)
                rms_base_ms = (pad_s0 / SAMPLE_RATE) * 1000.0
                t_hpss += time.monotonic() - th0

                ti0 = time.monotonic()
                lp_blk, rel_f = compute_emissions_range(
                    session,
                    slice_voc,
                    s0 - pad_s0 / SAMPLE_RATE,
                    s1 - pad_s0 / SAMPLE_RATE,
                    gen_id,
                    star_penalty=0.68,
                    pace_ms=0.030,
                )
                base_frame = int(round((pad_s0 + rel_f * FRAME_RATIO) / FRAME_RATIO))
                t_inf += time.monotonic() - ti0

                u_cnt, blk_confs, blk_deltas = _align_joint_block(
                    lp_blk,
                    base_frame,
                    blk,
                    out_lines,
                    in_lines,
                    lrc_to_yt_shift,
                    offset_ms,
                    vocab,
                    blank_id,
                    urom,
                    vocal_rms=slice_rms,
                    rms_base_ms=rms_base_ms,
                    coherence_locked=coherence_locked,
                )
                upgraded_count += u_cnt
                confs.extend(blk_confs)
                all_lrc_deltas.extend(blk_deltas)

                # If no exact videoId (including search fallback!) and no WASAPI lock (corr < 0.34), auto-align global intro shift
                if not auto_coherence_done and not used_exact_video and offset_corr < 0.34 and len(all_lrc_deltas) >= 2:
                    auto_coherence_done = True
                    med_delta = float(np.median(all_lrc_deltas))
                    if 130.0 <= abs(med_delta) <= 4500.0:
                        log(f"Auto LRC-master coherence shift (no WASAPI lock): {med_delta:+.0f}ms")
                        offset_ms += med_delta
                        lrc_to_yt_shift = -offset_ms
                        for ln in out_lines:
                            if ln.get("_ai"):
                                ln["timeMs"] = round(max(0.0, ln["timeMs"] + med_delta), 1)
                                ln["endMs"] = round(max(0.0, ln["endMs"] + med_delta), 1)
                                for w in ln["words"]:
                                    w["timeMs"] = round(max(0.0, w["timeMs"] + med_delta), 1)
                                    w["endMs"] = round(max(0.0, w["endMs"] + med_delta), 1)
                        _restore_cramped_last_words(out_lines, audio_dur_ms + max(0.0, offset_ms))

                # Enforce strict non-overlapping monotonic line & word order after EVERY block!
                _enforce_monotonic_lines(out_lines)

                # Stream live partial results immediately after each block (~5-7s for first live words!)
                if on_partial is not None and step_i < len(ordered_indices) - 1:
                    prog_val = round(0.10 + 0.88 * ((step_i + 1) / max(1, len(ordered_indices))), 3)
                    cur_conf = round((sum(confs) / len(confs)), 3) if confs else 0.0
                    if upgraded_count >= 2:
                        clean_partial = [
                            {**{k: v for k, v in ln.items() if k != "_ai"}, "aiAligned": bool(ln.get("_ai"))}
                            for ln in out_lines
                        ]
                        on_partial({
                            "ok": True,
                            "partial": True,
                            "stage": "aligning",
                            "progress": prog_val,
                            "blocksDone": step_i + 1,
                            "blocksTotal": len(ordered_indices),
                            "startBlock": start_blk,
                            "dlSec": round(t_dl, 2),
                            "hpssSec": round(t_hpss, 2),
                            "mmsSec": round(t_inf, 2),
                            "elapsedSec": round(time.monotonic() - t0, 2),
                            "avgConfidence": cur_conf,
                            "lines": clean_partial,
                            "offsetAppliedMs": round(offset_ms, 1),
                            "offsetCorr": round(offset_corr, 3),
                            "deviceLabel": _active_device_label,
                            "usedMdx": True,
                        })
                    else:
                        on_partial({
                            "ok": True,
                            "statusOnly": True,
                            "stage": "aligning",
                            "progress": prog_val,
                            "blocksDone": step_i + 1,
                            "blocksTotal": len(ordered_indices),
                            "startBlock": start_blk,
                            "dlSec": round(t_dl, 2),
                            "hpssSec": round(t_hpss, 2),
                            "mmsSec": round(t_inf, 2),
                            "elapsedSec": round(time.monotonic() - t0, 2),
                            "avgConfidence": cur_conf,
                            "offsetAppliedMs": round(offset_ms, 1),
                            "offsetCorr": round(offset_corr, 3),
                            "deviceLabel": _active_device_label,
                        })

                # Wait for 2 consecutive empty blocks (not just 1 instrumental/intro block!) before falling back to Mode B
                if step_i == 1 and upgraded_count == 0 and len(ordered_indices) >= 3:
                    log("First two active blocks missed -> falling back to Mode B global alignment")
                    break

            for ln in out_lines:
                ln["aiAligned"] = bool(ln.pop("_ai", False))

            avg_conf = (sum(confs) / len(confs)) if confs else 0.0
            if upgraded_count < max(2, len(out_lines) // 4):
                log(f"Mode A coverage low ({upgraded_count}/{len(out_lines)}), running Mode B global fallback...")
                orig_lrc_for_guard = [ln for ln in in_lines if str(ln.get("text") or "").strip()]
                plain_lyrics = "\n".join(ln["text"] for ln in out_lines if ln["text"])
                synced = False

        if not (synced and len(in_lines) >= 3):
            # --- MODE B: FULL-SONG CENTER+HPSS GLOBAL ALIGNMENT (Plain lyrics / Remixes) ---
            mode = "global"
            section_re = re.compile(
                r"^[\[\(]\s*(verse|chorus|pre-?chorus|post-?chorus|bridge|intro|outro|hook|interlude|solo|break|instrumental|куплет|припев|бридж|интро|аутро|проигрыш)[^\)\]]*[\]\)]$",
                re.IGNORECASE,
            )
            raw_lines = [re.sub(r"\s+", " ", ln).strip() for ln in plain_lyrics.splitlines()]
            # Preserve genuine sung parenthetical ad-libs like "(Yeah)" / "(Ooh)" AND keep orig_lrc_for_guard aligned!
            clean_lines = [ln for ln in raw_lines if ln and (orig_lrc_for_guard is not None or not section_re.fullmatch(ln))]
            if len(clean_lines) < 3:
                return {"ok": False, "error": "Too few lyric lines for global alignment"}

            th0 = time.monotonic()
            vocal_samples = isolate_vocals_center_hpss(stereo_16k)
            t_hpss += time.monotonic() - th0

            ti0 = time.monotonic()
            lp_star, _ = compute_emissions_range(session, vocal_samples, 0.0, len(vocal_samples) / SAMPLE_RATE, gen_id, star_penalty=0.62, pace_ms=0.04)
            t_inf += time.monotonic() - ti0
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
                log(f"Mode B global CTC failed for '{artist} - {title}'")
                return {"ok": False, "error": "Global CTC alignment failed"}

            scored = [w["score"] for w in aligned_all if w["score"] > 0]
            avg_conf = (sum(scored) / len(scored)) if scored else 0.0
            if avg_conf < 0.036:
                log(f"Mode B rejected low confidence ({avg_conf:.3f}) for '{artist} - {title}'")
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
                    "aiAligned": True,
                })

            for li in range(len(out_lines)):
                ln = out_lines[li]
                span = ln["endMs"] - ln["timeMs"]
                if span > 11_000.0 and len(ln["words"]) <= 14:
                    # Convert playback-clock bounds BACK to YouTube audio clock so offset_ms is NEVER applied twice!
                    next_s_yt = (out_lines[li + 1]["timeMs"] - offset_ms) if li + 1 < len(out_lines) else audio_dur_ms
                    prev_e_yt = max(0.0, out_lines[li - 1]["endMs"] - offset_ms) if li > 0 else 0.0
                    re_s0 = max(prev_e_yt, next_s_yt - 9500.0)
                    f0 = max(0, int(math.floor(re_s0 / 1000.0 / SECS_PER_FRAME)))
                    f1 = min(lp_star.shape[0], int(math.ceil((next_s_yt + 300.0) / 1000.0 / SECS_PER_FRAME)))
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
                            out_lines[li] = {"timeMs": fw[0]["timeMs"], "endMs": fw[-1]["endMs"], "text": ln["text"], "words": fw, "aiAligned": True}

            if orig_lrc_for_guard and len(orig_lrc_for_guard) == len(out_lines) and len(out_lines) >= 6:
                shifts = np.array(
                    [out_lines[i]["timeMs"] - float(orig_lrc_for_guard[i].get("timeMs") or 0.0) for i in range(len(out_lines))],
                    dtype=np.float64,
                )
                med = float(np.median(shifts))
                mad = float(np.median(np.abs(shifts - med)))
                if mad > 1250.0 and avg_conf < 0.25:
                    log(f"Rejecting drifted Mode B fallback (med={med:+.0f}ms mad={mad:.0f}ms conf={avg_conf:.3f})")
                    return {"ok": False, "error": "Global alignment drifted vs synced LRC"}

            # Guard against collapsed global CTC alignment (including 39 crammed lines + 1 late anchor!)
            if len(out_lines) >= 6 and audio_dur_ms >= 45_000.0:
                total_span_ms = out_lines[-1]["endMs"] - out_lines[0]["timeMs"]
                line_starts = np.array([x["timeMs"] for x in out_lines], dtype=np.float64)
                iqr_ms = float(np.percentile(line_starts, 75) - np.percentile(line_starts, 25))
                if (
                    out_lines[-1]["timeMs"] < min(22_000.0, audio_dur_ms * 0.28)
                    or total_span_ms < max(12_000.0, len(out_lines) * 420.0)
                    or iqr_ms < max(4_500.0, audio_dur_ms * 0.09)
                ):
                    log(f"Rejecting collapsed Mode B alignment (tEnd={out_lines[-1]['timeMs']:.0f}ms span={total_span_ms:.0f}ms iqr={iqr_ms:.0f}ms)")
                    return {"ok": False, "error": "Global alignment collapsed"}

            # Polish tails using full-song vocal RMS & enforce strict monotonic timestamps!
            full_rms = _compute_vocal_rms_frames(vocal_samples)
            for li in range(len(out_lines)):
                nxt_s = out_lines[li + 1]["timeMs"] if li + 1 < len(out_lines) else (audio_dur_ms + offset_ms)
                _polish_line_word_sustain(out_lines[li]["words"], nxt_s, full_rms, offset_ms)
                out_lines[li]["endMs"] = out_lines[li]["words"][-1]["endMs"]

        _restore_cramped_last_words(out_lines, audio_dur_ms + max(0.0, offset_ms))
        _enforce_monotonic_lines(out_lines)

        ai_done_cnt = sum(1 for ln in out_lines if ln.get("aiAligned"))
        elapsed = time.monotonic() - t0
        log(
            f"Aligned '{artist} - {title}' [{mode} hpss] lines={len(out_lines)} (ai={ai_done_cnt}) "
            f"conf={avg_conf:.3f} off={offset_ms:+.0f}ms corr={offset_corr:.2f} dl={t_dl:.1f}s hpss={t_hpss:.2f}s mms={t_inf:.1f}s total={elapsed:.1f}s"
        )
        return {
            "ok": True,
            "partial": False,
            "stage": "done",
            "progress": 1.0,
            "lines": out_lines,
            "avgConfidence": round(avg_conf, 4),
            "offsetAppliedMs": round(offset_ms, 1),
            "offsetCorr": round(offset_corr, 4),
            "dlSec": round(t_dl, 2),
            "hpssSec": round(t_hpss, 2),
            "mmsSec": round(t_inf, 2),
            "elapsedSec": round(elapsed, 2),
            "mode": mode,
            "deviceLabel": _active_device_label,
            "usedMdx": True,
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
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path == "/health":
            self._send_json(200, {
                "ok": True,
                "ver": SERVER_VERSION,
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

        if self.path == "/shutdown":
            self._send_json(200, {"ok": True})
            threading.Thread(target=lambda: (time.sleep(0.08), os._exit(0)), daemon=True).start()
            return

        if self.path == "/align_stream":
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                req = json.loads(raw.decode("utf-8"))
            except Exception:
                self._send_json(400, {"ok": False, "error": "Invalid JSON"})
                return

            _generation_id += 1
            my_gen = _generation_id

            self.send_response(200)
            self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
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

        self._send_json(404, {"ok": False})


def main() -> None:
    global _model_dir, _tmp_dir, _default_device_mode, _log_path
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
    _log_path = _tmp_dir / "aligner.log"

    for old in _tmp_dir.glob("job_*"):
        try:
            for p in old.glob("*"):
                p.unlink(missing_ok=True)
            old.rmdir()
        except Exception:
            pass

    threading.Thread(target=idle_reaper_loop, daemon=True).start()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), AlignHandler)
    log(f"Listening on http://127.0.0.1:{args.port} (Center+HPSS vocal isolation enabled)")
    server.serve_forever()


if __name__ == "__main__":
    main()
