<#
.SYNOPSIS
  Installs the optional Local AI Word-Sync Lyrics Aligner for Plastinka (GPU DirectML by default, or -CpuOnly).
.EXAMPLE
  .\setup-ai.ps1           # GPU accelerated (NVIDIA / AMD / Intel DX12 via DirectML)
  .\setup-ai.ps1 -CpuOnly  # CPU-only mode
#>
param(
    [switch]$CpuOnly
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
if (Test-Path (Join-Path (Split-Path -Parent $RootDir) "Plastinka.exe")) {
    $AppDir = Split-Path -Parent $RootDir
} else {
    $AppDir = Get-Location
}

$AlignerDir = Join-Path $AppDir ".plastinka\aligner"
$VenvDir = Join-Path $AlignerDir "venv"
$ModelDir = Join-Path $AlignerDir "models"

New-Item -ItemType Directory -Force -Path $AlignerDir, $ModelDir | Out-Null

Write-Host "==> Setting up Plastinka Local AI Aligner in $AlignerDir" -ForegroundColor Cyan

$py = Get-Command python -ErrorAction SilentlyContinue
if (-not $py) { $py = Get-Command py -ErrorAction SilentlyContinue }
if (-not $py) {
    Write-Error "Python 3.10-3.13 is required. Download from https://www.python.org/downloads/ and re-run."
    exit 1
}

if (-not (Test-Path (Join-Path $VenvDir "Scripts\python.exe"))) {
    Write-Host "==> Creating isolated Python venv..." -ForegroundColor Cyan
    & $py.Source -m venv $VenvDir
}

$VenvPy = Join-Path $VenvDir "Scripts\python.exe"

Write-Host "==> Installing dependencies..." -ForegroundColor Cyan
& $VenvPy -m pip install --upgrade pip
if ($CpuOnly) {
    Write-Host "==> Installing CPU-only onnxruntime..." -ForegroundColor Yellow
    $ErrorActionPreference = "Continue"
    & $VenvPy -m pip uninstall -y onnxruntime-directml *> $null
    $ErrorActionPreference = "Stop"
    & $VenvPy -m pip install --no-cache-dir onnxruntime av numpy uroman yt-dlp
} else {
    Write-Host "==> Installing GPU-accelerated onnxruntime-directml (NVIDIA / AMD / Intel DX12)..." -ForegroundColor Green
    $ErrorActionPreference = "Continue"
    & $VenvPy -m pip uninstall -y onnxruntime *> $null
    $ErrorActionPreference = "Stop"
    & $VenvPy -m pip install --no-cache-dir onnxruntime-directml av numpy uroman yt-dlp
}

$ModelUrl = "https://huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/main/onnx/model_quantized.onnx"
$VocabUrl = "https://huggingface.co/onnx-community/mms-300m-1130-forced-aligner-ONNX/resolve/main/vocab.json"
$ModelPath = Join-Path $ModelDir "model.q8.onnx"
$VocabPath = Join-Path $ModelDir "vocab.json"

if (-not (Test-Path $VocabPath)) {
    Write-Host "==> Downloading vocab.json..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $VocabUrl -OutFile $VocabPath
}
if (-not (Test-Path $ModelPath)) {
    Write-Host "==> Downloading Meta MMS-300M INT8 ONNX model (~340 MB)..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $ModelUrl -OutFile $ModelPath
}

Write-Host ""
Write-Host "Done! Restart Plastinka — fast GPU Center+HPSS Local AI word alignment is ready." -ForegroundColor Green
