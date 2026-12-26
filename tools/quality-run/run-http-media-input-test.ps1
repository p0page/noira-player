param([switch]$AudioDevice)
$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$outputDirectory = Join-Path $repoRoot ('artifacts\harness\media-' + [guid]::NewGuid().ToString('N'))
$outputExecutable = Join-Path $outputDirectory 'HttpMediaInputTests.exe'

. (Join-Path $PSScriptRoot 'NativeTestTools.ps1')
$compiler = Initialize-NativeCompiler
$ffmpeg = Resolve-NativeFfmpegPackagePath -RepoRoot $repoRoot
$lib = Join-Path $ffmpeg 'runtimes\win-x64\native'
$nativeRoot = Join-Path $repoRoot 'src\NoiraPlayer.Native'
$testRoot = Join-Path $repoRoot 'tests\NoiraPlayer.Native.Tests'
$audioExe = Join-Path $outputDirectory 'AudioOutputTests.exe'

New-Item -ItemType Directory -Force -Path $outputDirectory | Out-Null
Copy-Item -LiteralPath (Resolve-AppRuntimePath) -Destination "$outputDirectory\vcruntime140_app.dll"
$previousPath = $env:PATH
Push-Location -LiteralPath $outputDirectory
try {
    Invoke-NativeCompiler $compiler /DNOIRA_BUFFER_TEST "/I$nativeRoot" "/I$ffmpeg\include" `
        "$testRoot\HttpMediaInputTests.cpp" "$nativeRoot\Media\HttpMediaInput.cpp" "/Fe:$outputExecutable" `
        /link "/LIBPATH:$lib" avformat.lib avcodec.lib avutil.lib windowsapp.lib
    if ($LASTEXITCODE -ne 0) {
        throw "HttpMediaInputTests compilation failed with exit code $LASTEXITCODE."
    }

    Invoke-NativeCompiler $compiler /Gy "/I$nativeRoot" "/I$ffmpeg\include" `
        "$testRoot\AudioOutputTests.cpp" "$nativeRoot\Media\AudioRenderer.cpp" "/Fe:$audioExe" `
        /link /OPT:REF "/LIBPATH:$lib" avformat.lib avcodec.lib avutil.lib swresample.lib xaudio2.lib windowsapp.lib
    if ($LASTEXITCODE) { throw 'AudioOutputTests compilation failed.' }

    $env:PATH = "$lib;$outputDirectory;$previousPath"
    if ($AudioDevice) { & $audioExe --device } else { & $audioExe }
    if ($LASTEXITCODE) { throw 'AudioOutputTests failed.' }
    & $outputExecutable
    if ($LASTEXITCODE -ne 0) {
        throw "HttpMediaInputTests execution failed with exit code $LASTEXITCODE."
    }
    & node "$repoRoot/tools/harness/media-ranges.mjs" $outputExecutable
    if ($LASTEXITCODE) { throw 'Media range tests failed' }
    & "$repoRoot/tools/harness/Test-MediaTrust.ps1" -Executable $outputExecutable
}
finally {
    $env:PATH = $previousPath
    Pop-Location
}

Write-Output 'HttpMediaInputTests passed.'
