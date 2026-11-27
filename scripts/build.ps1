param(
    [switch]$Launch
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$LocalDotnet = Join-Path $env:LOCALAPPDATA "Microsoft\dotnet\dotnet.exe"
$Dotnet = if (Test-Path $LocalDotnet) { $LocalDotnet } else { "dotnet" }

Write-Host "[1/3] Building React UI..." -ForegroundColor Cyan
Push-Location (Join-Path $Root "src\ui")
pnpm build
if ($LASTEXITCODE -ne 0) { Pop-Location; exit $LASTEXITCODE }
Pop-Location

Write-Host "[2/3] Publishing standalone Plastinka.exe..." -ForegroundColor Cyan
$env:DOTNET_CLI_TELEMETRY_OPTOUT = "1"
$env:MSBUILDDISABLENODEREUSE = "1"
$publishDir = Join-Path $Root "src\Plastinka.Host\bin\Publish"
if (Test-Path $publishDir) { Remove-Item -Recurse -Force $publishDir }

& $Dotnet publish (Join-Path $Root "src\Plastinka.Host\Plastinka.Host.csproj") `
    -c Release -r win-x64 --no-self-contained `
    -p:PublishSingleFile=true `
    -p:IncludeNativeLibrariesForSelfExtract=true `
    -p:DebugType=None -p:DebugSymbols=false `
    -p:UseSharedCompilation=false -m:1 `
    --disable-build-servers `
    -o $publishDir

if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host "[3/3] Updating root Plastinka.exe..." -ForegroundColor Cyan
$targetExe = Join-Path $Root "Plastinka.exe"
Copy-Item -Force (Join-Path $publishDir "Plastinka.exe") $targetExe

Write-Host "Done! Standalone executable ready: $targetExe" -ForegroundColor Green
if ($Launch) {
    Start-Process $targetExe -WorkingDirectory $Root
}
