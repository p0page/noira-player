#Requires -Version 7.0
$ErrorActionPreference = 'Stop'
$worker = Join-Path $PSScriptRoot 'run-playback-core-checks.ps1'
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$units = & $worker -Mode Units -PlanOnly | ConvertFrom-Json
$guard = & $worker -Mode Guard -PlanOnly | ConvertFrom-Json

function Assert-Names($Actual, $Expected) {
    if ((($Actual | Sort-Object) -join '|') -cne (($Expected | Sort-Object) -join '|')) {
        throw "Unexpected coverage: $($Actual -join ', ')"
    }
}

if ($units.scope -ne 'playback-core' -or $units.mode -ne 'Units' -or $units.appDiffGuard -or
    ($units.commands | Where-Object { $_.kind -notin 'native','script','build' })) { throw 'Units must be app-free.' }

# Default regressions must compile the same Profile 5 branch as the shipping app.
$compile = Get-Content -LiteralPath $worker -Raw
if ($compile -notmatch 'Invoke-NativeCompiler .*?/DNOIRA_ENABLE_DV5\b') { throw 'Missing DV5 unit assertions.' }
. "$PSScriptRoot\NativeTestTools.ps1"
if (!(Test-Amd64Dll "$env:SystemRoot\System32\kernel32.dll") -or
    (Test-Amd64Dll "$env:SystemRoot\SysWOW64\kernel32.dll") -or
    (Test-Amd64Dll $worker)) { throw 'Invalid native runtime architecture check.' }
if ((Initialize-NativeCompiler)._CL_ -notmatch '/UNDEBUG\s*$') { throw 'Native assertions disabled.' }

$native = @($units.commands | Where-Object kind -eq 'native' | Select-Object -ExpandProperty name)
$otherSuites = 'AudioOutputTests.cpp','HttpMediaInputTests.cpp','NativePlaybackGraphHeadlessSmokeTests.cpp'
$all = (Get-ChildItem -LiteralPath "$root\tests\NoiraPlayer.Native.Tests" -File -Filter '*Tests.cpp').Name
Assert-Names ($native + $otherSuites) $all
if ($native.Count -lt 23 -or $native -notcontains 'SubtitleTimelineTests.cpp') { throw 'Missing native unit checks.' }

$scripts = @($units.commands | Where-Object kind -eq 'script' | Select-Object -ExpandProperty name)
$tests = (Get-ChildItem -LiteralPath $PSScriptRoot -File -Filter '*.tests.ps1').Name
Assert-Names $scripts ($tests + 'run-playback-quality-cli-smoke-test.ps1')
Assert-Names ($units.commands | Where-Object kind -eq 'build').name @('NoiraPlayer.PlaybackQuality.Cli','NoiraPlayer.PlaybackQuality.Runner')

if ($guard.mode -ne 'Guard' -or $guard.commands.Count -ne 1 -or $guard.commands[0].kind -ne 'guard' -or
    $guard.appDiffGuard.baseRef -ne 'origin/main') { throw 'The independent app diff guard was lost.' }
Assert-Names $guard.appDiffGuard.protectedRoots @('src/NoiraPlayer.App')
Assert-Names $guard.appDiffGuard.allowedPaths @(
    'src/NoiraPlayer.App/Playback/SystemMediaPlaybackBackend.cs',
    'src/NoiraPlayer.App/Playback/WinRtNativePlaybackEngine.cs',
    'src/NoiraPlayer.App/Navigation/PlaybackLaunchRequest.cs',
    'src/NoiraPlayer.App/MainPage.xaml.cs',
    'src/NoiraPlayer.App/Views/PlaybackPage.xaml.cs'
)

$smoke = Get-Content -Raw -LiteralPath "$PSScriptRoot\run-native-headless-harness-smoke-test.ps1"
if ($smoke -match 'for \(\$attempt = 1; \$attempt -le 3; \$attempt\+\+\)') {
    throw 'Never mask native failures with unreported retries.'
}
foreach ($token in 'NoiraPlayer.NativeHeadlessHarnessSmoke','WaitOne(0)','another native-headless smoke run is active',
    '$nativeCadenceDurationSeconds = 5','$nativeAvDurationSeconds = 3','if ($SubtitleTimelineOnly)') {
    if (!$smoke.Contains($token)) { throw "Missing native suite guard $token" }
}
Write-Output 'playback-core-checks plan ok'
