# Run from a restored Windows x64 checkout. No package registration or player changes.
[CmdletBinding()]
param(
    [ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$Sample,
    [ValidateRange(8, 2400)][int]$Frames = 480,
    [switch]$Emby,
    [string]$BenchmarkClip,
    [switch]$CheckAppContainer
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$src = Join-Path $root 'src\NoiraPlayer.Native'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vs) { throw 'Install Visual Studio with x64 C++ tools.' }
$vc = Join-Path $vs 'VC\Auxiliary\Build\vcvars64.bat'
$packages = [xml](Get-Content -Raw -LiteralPath (Join-Path $src 'packages.config'))
$version = ($packages.packages.package | Where-Object id -eq 'FFmpegInteropX.UWP.FFmpeg').version
$cache = if ($env:NUGET_PACKAGES) { $env:NUGET_PACKAGES } else { Join-Path $HOME '.nuget\packages' }
$ff = @(
    (Join-Path $src "packages\FFmpegInteropX.UWP.FFmpeg.$version")
    (Join-Path $cache "ffmpeginteropx.uwp.ffmpeg\$version")
) | Where-Object { Test-Path -LiteralPath (Join-Path $_ 'runtimes\win-x64\native\avcodec.lib') } | Select-Object -First 1
if (-not $ff) { throw 'Restore the native FFmpeg NuGet package first.' }
$native = Join-Path $ff 'runtimes\win-x64\native'
$runtime = $env:NOIRAPLAYER_VCRUNTIME140_APP_PATH
if (-not $runtime) {
    $lib = Get-AppxPackage Microsoft.VCLibs.140.00 | Where-Object Architecture -eq X64 | Select-Object -First 1
    if (-not $lib) { throw 'Provide NOIRAPLAYER_VCRUNTIME140_APP_PATH.' }
    $runtime = Join-Path $lib.InstallLocation 'vcruntime140_app.dll'
}
Get-Command node, ffmpeg | Out-Null
if ($BenchmarkClip) { $uri = ([Uri](Resolve-Path -LiteralPath $BenchmarkClip).Path).AbsoluteUri }
$dir = Join-Path $root ('.private\dv5\' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $dir -Force | Out-Null
Write-Host "Private experiment output $dir"
Copy-Item (Join-Path $native '*.dll') -Destination $dir
Copy-Item -LiteralPath $runtime -Destination (Join-Path $dir 'vcruntime140_app.dll')
$files = @(
    'NativePlaybackDiagnostics.cpp'
    'Media\HttpMediaInput.cpp'
    'Media\FfmpegMediaSource.cpp'
    'Media\FfmpegSeekReplayCache.cpp'
    'Media\D3D11SharedDecodeBridge.cpp'
) | ForEach-Object { '"' + (Join-Path $src $_) + '"' }
$probe = '"' + (Join-Path $PSScriptRoot 'probe.cpp') + '"'
$flags = '/nologo /utf-8 /std:c++20 /EHsc /DNOIRA_HEADLESS_MEDIA_TEST /DWIN32_LEAN_AND_MEAN /DWINRT_LEAN_AND_MEAN /I "' + $src + '" /I "' + $ff + '\include"'
$libs = 'avcodec.lib avformat.lib avutil.lib d3d11.lib dxgi.lib mfreadwrite.lib mfplat.lib mfuuid.lib windowsapp.lib ole32.lib'
$compile = '"' + $vc + '" >nul && cl ' + $flags + ' /MP /O2 ' + $probe + ' ' + ($files -join ' ')
$build = $compile + ' /Fe:probe.exe /link /LIBPATH:"' + $native + '" ' + $libs
Push-Location $dir
try {
    # This is an SDK and linker check only. Do not register, deploy or launch the app-family build.
    if ($CheckAppContainer) {
        $appCheck = $compile + ' /MD /DWINAPI_FAMILY=WINAPI_FAMILY_APP /Fe:appcheck.exe /link /APPCONTAINER /LIBPATH:"' +
            $native + '" avcodec.lib avformat.lib avutil.lib windowsapp.lib mfuuid.lib dxguid.lib'
        & cmd.exe /d /s /c $appCheck
        if ($LASTEXITCODE) { throw 'App-family build failed.' }
        Write-Host 'App-family compile and link completed. No console runtime tested.'
    }
    & cmd.exe /d /s /c $build
    if ($LASTEXITCODE) { throw 'DV5 probe build failed.' }
    if ($BenchmarkClip) {
        if ($Frames % 24) { throw 'Use a multiple of 24 frames.' }
        foreach ($mode in @('shared', 'copy', 'ffmpeg')) {
            & .\probe.exe $uri $Frames pq $mode bench | Tee-Object -FilePath "$mode.log"
            if ($LASTEXITCODE) { throw "Benchmark failed for $mode." }
            $times = @(Get-Content "$mode.log" | ForEach-Object {
                if ($_ -match '^frame=\d+ inputMs=[\d.]+ outputMs=([\d.]+)') { [double]$Matches[1] }
            })
            if ($times.Count * 24 -ne $Frames) { throw "Incomplete timing data for $mode." }
            Write-Host ("{0} mean ProcessOutput {1:F3} ms" -f $mode, ($times | Measure-Object -Average).Average)
        }
        # Readback is intentionally separate from throughput measurement.
        $count = [Math]::Min(240, $Frames)
        foreach ($mode in @('shared', 'copy', 'ffmpeg')) {
            $lines = @(& .\probe.exe $uri $count pq $mode | Where-Object { $_ -match '^frame ' })
            if ($LASTEXITCODE -or $lines.Count -ne $count) { throw "Incomplete RGB data for $mode." }
            $lines | Set-Content "$mode-rgb.log"
            if ($mode -eq 'shared') { $reference = $lines }
            elseif (Compare-Object $reference $lines -SyncWindow 0) { throw "Pixel fingerprints differ for $mode." }
        }
        Write-Host "Matched $count timed RGB fingerprints across three input paths."
        return
    }
    $run = @((Join-Path $PSScriptRoot 'run.mjs'), $dir, "$Frames", [string][int]$Emby.IsPresent)
    if ($Sample) { $run += $Sample.ToUpperInvariant() }
    & node @run
    if ($LASTEXITCODE) { throw 'DV5 comparison failed. Check the private summary and console output.' }
} finally {
    Pop-Location
}
