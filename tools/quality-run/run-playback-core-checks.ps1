#Requires -Version 7.0
# Internal worker for tools/harness/run.mjs. Guard is a separate opt-in source policy.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateSet('Units','Guard')][string]$Mode,
    [switch]$PlanOnly,
    [string]$AppDiffBase = 'origin/main'
)
$ErrorActionPreference = 'Stop'
$repoRoot = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..").Path
$nativeRoot = Join-Path $repoRoot 'src\NoiraPlayer.Native'
$testRoot = Join-Path $repoRoot 'tests\NoiraPlayer.Native.Tests'
. (Join-Path $PSScriptRoot 'NativeTestTools.ps1')
$cache = Get-NativeNuGetRoot

$protectedAppRoots = @('src/NoiraPlayer.App')
$allowedAppInstrumentationPaths = @(
    'src/NoiraPlayer.App/Playback/SystemMediaPlaybackBackend.cs',
    'src/NoiraPlayer.App/Playback/WinRtNativePlaybackEngine.cs',
    'src/NoiraPlayer.App/Navigation/PlaybackLaunchRequest.cs',
    'src/NoiraPlayer.App/MainPage.xaml.cs',
    'src/NoiraPlayer.App/Views/PlaybackPage.xaml.cs'
)

function Invoke-GitLines(
    [string[]]$Arguments
) {
    $output = & git @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw ('git ' + ($Arguments -join ' ') + ' failed with exit code ' + $LASTEXITCODE)
    }

    @($output | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
}

function Test-GitCommitExists(
    [string]$Ref
) {
    & git rev-parse --verify --end-of-options ($Ref + '^{commit}') > $null 2>&1
    $LASTEXITCODE -eq 0
}

function Assert-NoProtectedRootChanges(
    [string]$BaseRef,
    [string[]]$ProtectedRoots,
    [string[]]$AllowedPaths
) {
    Push-Location $repoRoot
    try {
        if (-not (Test-GitCommitExists $BaseRef)) {
            throw "App diff guard base '$BaseRef' was not found. Pass -AppDiffBase with a local base commit or branch."
        }

        $changedPaths = @()
        foreach ($root in $ProtectedRoots) {
            $changedPaths += Invoke-GitLines @('ls-files', '--others', '--exclude-standard', '--', $root)
            $changedPaths += Invoke-GitLines @('diff', '--name-only', '--', $root)
            $changedPaths += Invoke-GitLines @('diff', '--cached', '--name-only', '--', $root)
            $changedPaths += Invoke-GitLines @('diff', '--name-only', ($BaseRef + '...HEAD'), '--', $root)
        }

        $normalizedAllowedPaths = @($AllowedPaths | ForEach-Object { $_ -replace '\\', '/' })
        $uniquePaths = @($changedPaths |
            Where-Object { -not [string]::IsNullOrWhiteSpace($_) } |
            ForEach-Object { $_ -replace '\\', '/' } |
            Sort-Object -Unique)
        $blockedPaths = @($uniquePaths | Where-Object { $normalizedAllowedPaths -notcontains $_ })
        if ($blockedPaths.Count -gt 0) {
            throw ("Playback-core validation is App-free, but disallowed App changes were detected:`n" + ($blockedPaths -join "`n"))
        }
    }
    finally {
        Pop-Location
    }
}


# AudioOutput and HttpMediaInput run together in media-transport. The playback
# smoke belongs to native-matrix. Only its isolated subtitle builder is reused.
$otherSuites = 'AudioOutputTests.cpp','HttpMediaInputTests.cpp','NativePlaybackGraphHeadlessSmokeTests.cpp'
$nativeTests = @(Get-ChildItem -LiteralPath $testRoot -Filter '*Tests.cpp' -File |
    Where-Object { $_.Name -notin $otherSuites } | Sort-Object Name | Select-Object -ExpandProperty Name)

# Only reviewed offline fixtures may run in this worker. The plan test checks for drift.
$offline = @(
    'run-playback-core-checks.tests.ps1'
    'run-playback-quality-cli-smoke-test.ps1'
    'Compare-PlaybackCoreTuningCandidate.tests.ps1'
    'Export-AppQualityRunReports.tests.ps1'
    'Invoke-PlaybackQualityManifest.tests.ps1'
    'Measure-PlaybackCadenceStability.tests.ps1'
    'Merge-ReferenceManifests.tests.ps1'
    'New-PlaybackCoreTuningBaseline.tests.ps1'
    'New-PrivateEmbyReferenceManifest.tests.ps1'
    'Test-PublicReferenceMedia.tests.ps1'
    'Write-AppQualityRunCommand.tests.ps1'
)
$plan = [ordered]@{scope='playback-core'; mode=$Mode}
if ($Mode -eq 'Guard') {
    $plan.appDiffGuard = @{baseRef=$AppDiffBase; protectedRoots=$protectedAppRoots; allowedPaths=$allowedAppInstrumentationPaths}
    $commands = @(@{name='app-diff-guard'; kind='guard'})
} else {
    if ($PSBoundParameters.ContainsKey('AppDiffBase')) { throw '-AppDiffBase requires Guard.' }
    $commands = @(
        foreach ($tool in 'Cli','Runner') { @{kind='build';name="NoiraPlayer.PlaybackQuality.$tool"} }
        foreach ($name in $offline) { @{kind='script';name=$name} }
        foreach ($name in $nativeTests) { @{kind='native';name=$name} }
    )
}

function Invoke-NativeUnit([string]$Name) {
    if ($Name -eq 'SubtitleTimelineTests.cpp') {
        $output = & pwsh.exe -NoProfile -NonInteractive -File "$PSScriptRoot\run-native-headless-harness-smoke-test.ps1" -IsolatedOutput -SubtitleTimelineOnly 2>&1
        if ($LASTEXITCODE -or $output -notcontains 'PGS, offset SRT, overlapping SRT/ASS and missing tracks passed' -or
            $output -notcontains 'Paused DirectX subtitle changes and seek passed') {
            $output
            throw 'Incomplete subtitle timeline test.'
        }
        return
    }
    if (!$script:compiler) {
        $script:ffmpeg = Resolve-NativeFfmpegPackagePath -RepoRoot $repoRoot
        $script:compiler = Initialize-NativeCompiler
    }
    $binary = Join-Path $work ([IO.Path]::ChangeExtension($Name,'exe'))
    $inputs = @("$testRoot\$Name")
    $link = @()
    switch ($Name) {
        'VideoDecodeWorkerTests.cpp' { $inputs += "$nativeRoot\Media\VideoDecodeWorker.cpp" }
        'D3D11SharedDecodeBridgeTests.cpp' {
            $inputs += "$nativeRoot\Media\D3D11SharedDecodeBridge.cpp"
            $link = 'd3d11.lib','dxgi.lib'
        }
        'DxDeviceResourcesOffscreenTests.cpp' {
            $inputs += "$nativeRoot\DxDeviceResources.cpp","$nativeRoot\NativePlaybackDiagnostics.cpp",
                "$nativeRoot\Media\DxgiColorSpaceMapper.cpp","$nativeRoot\Media\HdrToneMappingPass.cpp"
            $link = 'd3d11.lib','dxgi.lib','d2d1.lib','dwrite.lib','d3dcompiler.lib','windowsapp.lib'
        }
        'FfmpegSeekReplayCacheTests.cpp' {
            $inputs += "$nativeRoot\Media\FfmpegSeekReplayCache.cpp"
            $lib = "$ffmpeg\runtimes\win-x64\native"
            $link = "/LIBPATH:$lib",'avcodec.lib','avutil.lib'
            Get-ChildItem -LiteralPath $lib -Filter '*.dll' -File | Copy-Item -Destination $work
            Copy-Item -LiteralPath (Resolve-AppRuntimePath) -Destination "$work\vcruntime140_app.dll"
        }
    }
    Push-Location -LiteralPath $work
    try {
        # MSVC receives one argument per path. No quoted cmd string or shared object files.
        Invoke-NativeCompiler $compiler /DNOIRA_ENABLE_DV5 "/I$nativeRoot" "/I$ffmpeg\include" @inputs "/Fe:$binary" /link @link
        if ($LASTEXITCODE -or !(Test-Path -LiteralPath $binary -PathType Leaf)) { throw 'Compile failed.' }
        & $binary
        if ($LASTEXITCODE) { throw "Native test exited with $LASTEXITCODE." }
    }
    finally { Pop-Location }
}

function Invoke-CoreCheck($Item) {
    switch ($Item.kind) {
        'guard' { Assert-NoProtectedRootChanges $AppDiffBase $protectedAppRoots $allowedAppInstrumentationPaths }
        'build' {
            $tool = $Item.name
            & dotnet build "$repoRoot\tools\$tool\$tool.csproj" -c Debug --nologo -v quiet --source $cache -p:NuGetAudit=false
            if ($LASTEXITCODE -or !(Test-Path -LiteralPath "$repoRoot\tools\$tool\bin\Debug\net10.0\$tool.dll" -PathType Leaf)) {
                throw 'CLI build failed.'
            }
        }
        'script' {
            if ($results | Where-Object { $_.kind -eq 'build' -and $_.exitCode }) { throw 'Required CLI build failed.' }
            $output = & pwsh.exe -NoProfile -NonInteractive -File "$PSScriptRoot\$($Item.name)" 2>&1
            if ($LASTEXITCODE -or !($output -match ' (tests|smoke|plan) ok$')) {
                $output
                throw 'Missing offline fixture receipt.'
            }
        }
        'native' { Invoke-NativeUnit $Item.name }
        default { throw 'Unknown check.' }
    }
}

if ($PlanOnly) {
    $plan.commands = $commands
    $plan | ConvertTo-Json -Depth 5 -Compress
    return
}

$results = @()
$work = $null
Push-Location -LiteralPath $repoRoot
try {
    if ($Mode -eq 'Units') {
        $script:compiler = $null
        $work = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('Noira units ' + [guid]::NewGuid().ToString('N')))).FullName
    }
    foreach ($item in $commands) {
        [Console]::Error.WriteLine("[core] $($item.name)")
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $log = [Collections.Generic.List[string]]::new()
        $code = 0
        try {
            $global:LASTEXITCODE = 0
            Invoke-CoreCheck $item *>&1 | ForEach-Object { $log.Add([string]$_) }
        } catch {
            $code = if ($LASTEXITCODE) { $LASTEXITCODE } else { 1 }
            [Console]::Error.WriteLine("$($item.name) failed: $($_.Exception.Message)")
            $log | Select-Object -Last 18 | ForEach-Object { [Console]::Error.WriteLine($_) }
        }
        $results += [ordered]@{name=$item.name;kind=$item.kind;exitCode=$code;durationMs=$timer.ElapsedMilliseconds}
    }
} finally {
    Pop-Location
    if ($work -and [IO.Path]::GetDirectoryName($work) -eq [IO.Path]::TrimEndingDirectorySeparator([IO.Path]::GetTempPath()) -and
        [IO.Path]::GetFileName($work) -cmatch '^Noira units [a-f0-9]{32}$') {
        Remove-Item -LiteralPath $work -Force -Recurse
    }
}
$plan.native = @($results | Where-Object kind -eq 'native').Count
$plan.scripts = @($results | Where-Object kind -eq 'script').Count
$plan.results = $results
$plan.status = if (!$results.Count -or $results.Count -ne $commands.Count -or @($results | Where-Object exitCode -ne 0).Count) { 'fail' } else { 'pass' }
$plan | ConvertTo-Json -Depth 5 -Compress
if ($plan.status -ne 'pass') { exit 1 }
exit 0
