# Скачивает FFmpeg (сборка gyan.dev «essentials») в src-tauri\ffmpeg, откуда он попадает в установщик.
# Вызывается автоматически из src-tauri\build.rs при `cargo tauri build`; вручную:
#   powershell -ExecutionPolicy Bypass -File scripts\get-ffmpeg.ps1 [-Force]
# Лицензия сборки — GPL: при распространении установщика соблюдайте её условия (https://ffmpeg.org/legal.html);
# текст лицензии копируется рядом (LICENSE-ffmpeg.txt).
param([switch]$Force)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$root = Split-Path -Parent $PSScriptRoot
$dest = Join-Path $root 'src-tauri\ffmpeg'
if (-not $Force -and (Test-Path "$dest\ffmpeg.exe") -and (Test-Path "$dest\ffprobe.exe")) { Write-Host 'FFmpeg уже на месте.'; exit 0 }
try {
    $zip = Join-Path $env:TEMP 'ffmpeg-essentials.zip'
    $tmp = Join-Path $env:TEMP 'ffmpeg-essentials'
    Write-Host 'Скачивание FFmpeg…'
    Invoke-WebRequest 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' -OutFile $zip
    if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
    Expand-Archive $zip -DestinationPath $tmp
    New-Item -ItemType Directory -Force $dest | Out-Null
    Get-ChildItem $tmp -Recurse -Include ffmpeg.exe, ffprobe.exe | Copy-Item -Destination $dest -Force
    $lic = Get-ChildItem $tmp -Recurse -Filter LICENSE | Select-Object -First 1
    if ($lic) { Copy-Item $lic.FullName (Join-Path $dest 'LICENSE-ffmpeg.txt') -Force }
    Remove-Item $zip, $tmp -Recurse -Force -ErrorAction SilentlyContinue
    if (-not ((Test-Path "$dest\ffmpeg.exe") -and (Test-Path "$dest\ffprobe.exe"))) { throw 'В архиве нет ffmpeg.exe / ffprobe.exe' }
    Get-ChildItem $dest | Select-Object Name, Length
} catch {
    Write-Error $_
    exit 1
}
