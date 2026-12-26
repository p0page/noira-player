# Dot-source only. Planning and parser-only runs do not need native tools.
function Get-NativeNuGetRoot {
    if (![string]::IsNullOrWhiteSpace($env:NUGET_PACKAGES)) { return $env:NUGET_PACKAGES }
    return Join-Path $HOME '.nuget\packages'
}

function Resolve-VcVars64Path {
    if ($env:NOIRAPLAYER_VCVARS64_PATH) {
        if (!(Test-Path -LiteralPath $env:NOIRAPLAYER_VCVARS64_PATH -PathType Leaf)) {
            throw 'NOIRAPLAYER_VCVARS64_PATH must point to vcvars64.bat.'
        }
        return (Resolve-Path -LiteralPath $env:NOIRAPLAYER_VCVARS64_PATH).Path
    }

    $vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
    $suffix = 'VC\Auxiliary\Build\vcvars64.bat'
    if (Test-Path -LiteralPath $vswhere -PathType Leaf) {
        $vs = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
        if (!$LASTEXITCODE -and $vs) {
            $candidate = Join-Path $vs $suffix
            if (Test-Path -LiteralPath $candidate -PathType Leaf) { return $candidate }
        }
    }

    # Keep standard installations usable if the Visual Studio Installer is missing.
    foreach ($version in '18','2022') {
        $path = Join-Path $env:ProgramFiles "Microsoft Visual Studio\$version\*\$suffix"
        $candidate = Get-ChildItem -Path $path -File -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($candidate) { return $candidate.FullName }
    }
    throw 'MSVC x64 tools unavailable. Set NOIRAPLAYER_VCVARS64_PATH to vcvars64.bat.'
}

function Initialize-NativeCompiler {
    $previous = $env:NOIRAPLAYER_VCVARS64_PATH
    try {
        $env:NOIRAPLAYER_VCVARS64_PATH = Resolve-VcVars64Path
        # Capture only the compiler environment. Never forward the environment dump.
        $vars = & cmd.exe /d /c 'call "%NOIRAPLAYER_VCVARS64_PATH%" >nul && set PATH && set INCLUDE && set LIB'
        if ($LASTEXITCODE) { throw 'Cannot initialize MSVC x64.' }
    }
    finally { $env:NOIRAPLAYER_VCVARS64_PATH = $previous }

    # MSVC appends _CL_ after the command line, including any inherited /DNDEBUG.
    $compiler = @{ _CL_ = "$env:_CL_ /UNDEBUG" }
    foreach ($v in $vars) {
        if ($v -match '^(Path|INCLUDE|LIB|LIBPATH)=(.+)$') { $compiler[$Matches[1]] = $Matches[2] }
    }
    if (!$compiler.Path -or !$compiler.INCLUDE -or !$compiler.LIB) { throw 'Incomplete MSVC x64 environment.' }
    return $compiler
}

function Invoke-NativeCompiler([hashtable]$Compiler) {
    $saved = @{}
    try {
        foreach ($name in $Compiler.Keys) {
            $saved[$name] = [Environment]::GetEnvironmentVariable($name)
            [Environment]::SetEnvironmentVariable($name, $Compiler[$name])
        }
        & cl.exe /nologo /std:c++20 /EHsc /utf-8 /UNDEBUG /DWIN32_LEAN_AND_MEAN /DWINRT_LEAN_AND_MEAN @args
    }
    finally {
        foreach ($name in $saved.Keys) { [Environment]::SetEnvironmentVariable($name, $saved[$name]) }
    }
}

function Resolve-NativeFfmpegPackagePath([string]$RepoRoot) {
    $nativeRoot = Join-Path $RepoRoot 'src\NoiraPlayer.Native'
    $packages = ([xml](Get-Content -LiteralPath "$nativeRoot\packages.config" -Raw)).packages.package
    $version = ($packages | Where-Object id -eq 'FFmpegInteropX.UWP.FFmpeg').version
    if (!$version) { throw 'FFmpegInteropX.UWP.FFmpeg is not declared in Native packages.config.' }

    $cache = Get-NativeNuGetRoot
    foreach ($path in "$nativeRoot\packages\FFmpegInteropX.UWP.FFmpeg.$version","$cache\ffmpeginteropx.uwp.ffmpeg\$version") {
        if ((Test-Path -LiteralPath "$path\include\libavcodec\avcodec.h" -PathType Leaf) -and
            (Test-Path -LiteralPath "$path\runtimes\win-x64\native\avcodec.lib" -PathType Leaf) -and
            (Test-Path -LiteralPath "$path\runtimes\win-x64\native\avformat.lib" -PathType Leaf)) {
            return (Resolve-Path -LiteralPath $path).Path
        }
    }
    throw "Restore the native FFmpegInteropX.UWP.FFmpeg $version package before running native tests."
}

function Test-Amd64Dll([string]$Path) {
    # Windows PowerShell 5.1 baseline runs do not have System.Reflection.Metadata.PEReader.
    try {
        $reader = [IO.BinaryReader]::new([IO.File]::OpenRead($Path))
        try {
            if ($reader.ReadUInt16() -ne 0x5A4D) { return $false } # MZ
            $reader.BaseStream.Position = 0x3C
            $offset = $reader.ReadUInt32()
            if ($offset -lt 64 -or $offset + 26 -gt $reader.BaseStream.Length) { return $false }
            $reader.BaseStream.Position = $offset
            if ($reader.ReadUInt32() -ne 0x4550 -or $reader.ReadUInt16() -ne 0x8664) { return $false } # PE, AMD64
            $reader.BaseStream.Position = $offset + 22
            return ($reader.ReadUInt16() -band 0x2000) -and ($reader.ReadUInt16() -eq 0x20B) # DLL, PE32+
        }
        finally { $reader.Dispose() }
    }
    catch [IO.IOException] { return $false }
    catch [UnauthorizedAccessException] { return $false }
}

function Resolve-AppRuntimePath {
    if ($env:NOIRAPLAYER_VCRUNTIME140_APP_PATH) {
        $file = Get-Item -LiteralPath $env:NOIRAPLAYER_VCRUNTIME140_APP_PATH -ErrorAction SilentlyContinue
        if (!$file -or !(Test-Amd64Dll $file.FullName)) {
            throw 'NOIRAPLAYER_VCRUNTIME140_APP_PATH must point to an x64 UWP runtime DLL.'
        }
        return $file.FullName
    }

    # Search SDK and NuGet x64 runtimes only. The similarly named wv2winrt tool DLL is often x86.
    $sdk = Join-Path ${env:ProgramFiles(x86)} 'Microsoft SDKs\UWPNuGetPackages'
    foreach ($root in $sdk,(Get-NativeNuGetRoot)) {
        $versions = Get-ChildItem -LiteralPath "$root\microsoft.net.native.compiler" -Directory -ErrorAction SilentlyContinue |
            Sort-Object Name -Descending
        foreach ($version in $versions) {
            $dll = Join-Path $version.FullName 'tools\x64\ilc\lib\MSCRT\vcruntime140_app.dll'
            if ((Test-Path -LiteralPath $dll -PathType Leaf) -and (Test-Amd64Dll $dll)) { return $dll }
        }
    }
    throw 'Set NOIRAPLAYER_VCRUNTIME140_APP_PATH to the x64 vcruntime140_app.dll.'
}

function Resolve-NativeMediaTool([ValidateSet('ffmpeg.exe','ffprobe.exe')][string]$Name) {
    $tool = Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($tool) { return $tool.Path }
    $fallback = Join-Path $env:ProgramFiles "FFmpeg\bin\$Name"
    if (Test-Path -LiteralPath $fallback -PathType Leaf) { return $fallback }
    throw "Could not find $Name. Add the FFmpeg bin directory to PATH."
}
