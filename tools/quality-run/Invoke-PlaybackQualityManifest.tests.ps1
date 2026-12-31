param()

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$runner = Join-Path $PSScriptRoot 'Invoke-PlaybackQualityManifest.ps1'
$tempRoot = Join-Path ([System.IO.Path]::GetTempPath()) (
    'playback-quality-manifest-runner-' + [Guid]::NewGuid().ToString('N'))

try {
    New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
    $manifestPath = Join-Path $tempRoot 'manifest.json'
    $reportsDir = Join-Path $tempRoot 'reports'
    $summaryPath = Join-Path $tempRoot 'summary.json'
    $invocationLog = Join-Path $tempRoot 'invocations.txt'
    $revisionLog = Join-Path $tempRoot 'revisions.txt'
    $fakeHarness = Join-Path $tempRoot 'fake-harness.ps1'
    $runtimeSourceMapPath = Join-Path $tempRoot 'runtime-source-map.json'
    $fakeHelper = Join-Path $tempRoot 'fake-helper.exe'
    Set-Content -LiteralPath $fakeHelper -Value '' -Encoding ASCII
    @{
        'runner/second-runs' = 'http://127.0.0.1:54321/runtime-media.mp4'
        'runner/emby-mapped' = 'file:///C:/fixtures/item.mp4'
        'runner/fault-mapped' = 'http://127.0.0.1:54321/windows-media.mp4'
        'runner/public-mapped' = 'https://media.invalid/anonymous.mp4'
    } | ConvertTo-Json | Set-Content -LiteralPath $runtimeSourceMapPath -Encoding UTF8

    @'
{
  "schemaVersion": 1,
  "cases": [
    {
      "caseId": "runner/first-fails",
      "category": "stable",
      "severity": "high",
      "stability": "stable",
      "uri": "https://media.invalid/first.mp4",
      "pauseSeconds": 1,
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "pause-resume" },
      "purpose": [ "error-handling" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/second-runs",
      "category": "challenge",
      "severity": "medium",
      "stability": "variable",
      "uri": "https://media.invalid/second.mp4",
      "startPositionTicks": 20000000,
      "seekTargetPositionTicks": 900000000,
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "timeline" },
      "purpose": [ "timeline" ],
      "expected": {
        "codec": "hevc",
        "width": 3840,
        "height": 2160,
        "frameRate": 24,
        "hdrKind": "Hdr10",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/emby-mapped",
      "category": "stable",
      "severity": "high",
      "stability": "stable",
      "uri": "emby://items/private-item",
      "itemId": "private-item",
      "mediaSourceId": "private-source",
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "playback" },
      "purpose": [ "sdr-smoke" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/audio-switch",
      "category": "stable",
      "severity": "high",
      "stability": "stable",
      "uri": "https://media.invalid/audio-switch.mp4",
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "audio-switch" },
      "purpose": [ "tracks", "audio-switch" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/subtitle-switch",
      "category": "stable",
      "severity": "high",
      "stability": "stable",
      "uri": "https://media.invalid/subtitle-switch.mp4",
      "startPositionTicks": 600000000,
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "subtitle-switch" },
      "purpose": [ "subtitles", "subtitle-switch" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/stale-pass-must-not-survive",
      "category": "stable",
      "severity": "critical",
      "stability": "stable",
      "uri": "https://media.invalid/stale.mp4",
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "playback" },
      "purpose": [ "error-handling" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/mismatched-attempt-must-not-pass",
      "category": "stable",
      "severity": "critical",
      "stability": "stable",
      "uri": "https://media.invalid/mismatched-attempt.mp4",
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "playback" },
      "purpose": [ "error-handling" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/emby-unresolved",
      "category": "stable",
      "severity": "high",
      "stability": "stable",
      "uri": "emby://items/missing-item",
      "itemId": "missing-item",
      "mediaSourceId": "missing-source",
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "playback" },
      "purpose": [ "error-handling" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/runtime-source-required",
      "category": "stable",
      "severity": "critical",
      "stability": "stable",
      "uri": "local-fault://runtime-source-required",
      "pauseSeconds": 1,
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "pause-resume" },
      "purpose": [ "pause-resume", "network-recovery" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/fault-mapped",
      "category": "challenge",
      "severity": "high",
      "stability": "variable",
      "uri": "local-fault://interrupted-stream",
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "playback" },
      "purpose": [ "network-recovery" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/public-mapped",
      "category": "stable",
      "severity": "high",
      "stability": "stable",
      "uri": "emby://items/private-item",
      "itemId": "private-item",
      "mediaSourceId": "private-source",
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "playback" },
      "purpose": [ "source-mapping" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    },
    {
      "caseId": "runner/quarantine-omitted",
      "category": "quarantine",
      "severity": "low",
      "stability": "flaky",
      "uri": "https://media.invalid/quarantine.mp4",
      "executionRequirement": { "minimumEvidenceLevel": "native-playback", "scenario": "playback" },
      "purpose": [ "error-handling" ],
      "expected": {
        "codec": "h264",
        "width": 320,
        "height": 180,
        "frameRate": 30,
        "hdrKind": "Sdr",
        "isDirectPlayable": true
      }
    }
  ]
}
'@ | Set-Content -LiteralPath $manifestPath -Encoding UTF8

    @'
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Arguments)

function Get-Value([string]$Name) {
    $index = [Array]::IndexOf($Arguments, $Name)
    if ($index -lt 0 -or $index + 1 -ge $Arguments.Count) {
        return ''
    }

    return $Arguments[$index + 1]
}

$caseId = Get-Value '--case-id'
$reportsDir = Get-Value '--reports-dir'
$logPath = $env:NOIRAPLAYER_MANIFEST_RUNNER_TEST_LOG
$pauseSeconds = Get-Value '--pause-seconds'
$startPositionTicks = Get-Value '--start-position-ticks'
$seekTargetPositionTicks = Get-Value '--seek-target-position-ticks'
$scenario = Get-Value '--scenario'
$streamUrl = Get-Value '--stream-url'
$locatorHash = Get-Value '--source-locator-hash'
$attemptId = Get-Value '--attempt-id'
$referenceCaseBase64 = Get-Value '--reference-case-base64'
$referenceCase = if ([string]::IsNullOrWhiteSpace($referenceCaseBase64)) {
    $null
} else {
    [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($referenceCaseBase64)) | ConvertFrom-Json
}
if ($referenceCase.uri -or $referenceCase.itemId -or $referenceCase.mediaSourceId -or $referenceCase.directStreamUrl) {
    throw 'Raw source metadata reached the helper.'
}
$seekPacketCacheEnabled = [Array]::IndexOf($Arguments, '--enable-seek-packet-cache') -ge 0
if ((Get-Value '--seek-cache-mib') -ne '24' -or (Get-Value '--seek-cache-seconds') -ne '6') {
    throw 'Cache budgets must reach the native harness.'
}
$referenceEvidence = if ($null -eq $referenceCase) {
    'reference=missing'
} else {
    'reference=' + $referenceCase.caseId + ',' + $referenceCase.category + ',' + $referenceCase.severity + ',' + $referenceCase.stability + ',' + $referenceCase.expected.hdrKind
}
Add-Content -LiteralPath $logPath -Value ($caseId + '|pause=' + $pauseSeconds + '|start=' + $startPositionTicks + '|seek=' + $seekTargetPositionTicks + '|scenario=' + $scenario + '|stream=' + $streamUrl + '|locator=' + $locatorHash + '|seekCache=' + $seekPacketCacheEnabled.ToString().ToLowerInvariant() + '|' + $referenceEvidence) -Encoding UTF8
Add-Content -LiteralPath $env:NOIRAPLAYER_MANIFEST_RUNNER_TEST_REVISION_LOG -Value $env:NOIRAPLAYER_SOURCE_REVISION -Encoding UTF8

$reportPath = Join-Path $reportsDir ($caseId.Replace('/', [System.IO.Path]::DirectorySeparatorChar) + '.json')
if ($caseId -like '*stale-pass-must-not-survive') {
    exit 9
}
New-Item -ItemType Directory -Path (Split-Path -Parent $reportPath) -Force | Out-Null
$reportedAttemptId = if ($caseId -like '*mismatched-attempt-must-not-pass') {
    '00000000000000000000000000000000'
} else {
    $attemptId
}
@{
    schemaVersion = 1
    caseMetadata = @{ caseId = $caseId }
    report = @{
        runId = $caseId
        result = $(if ($caseId -like '*first-fails') { 'error' } else { 'pass' })
        execution = @{ attemptId = $reportedAttemptId }
    }
} | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $reportPath -Encoding UTF8
Write-Output ('report=' + $reportPath)

if ($caseId -like '*first-fails') {
    exit 7
}

exit 0
'@ | Set-Content -LiteralPath $fakeHarness -Encoding UTF8

    $env:NOIRAPLAYER_MANIFEST_RUNNER_TEST_LOG = $invocationLog
    $env:NOIRAPLAYER_MANIFEST_RUNNER_TEST_REVISION_LOG = $revisionLog
    Import-Module (Join-Path $PSScriptRoot 'NativeHeadlessHarness.psm1') -Force
    foreach ($invalid in @('https://user:fixture@media.invalid/file','https://media.invalid/media?api_key=fixture',
            'http://127.0.0.1:9876/file#fixture','file://server/share/file','file:///C:/test?key=fixture',
            'emby://items/logical','local-fault://logical','ftp://media.invalid/file','','relative.mp4')) {
        if (Test-PlaybackQualitySource $invalid) { throw 'A non-direct or private source was accepted.' }
    }
    # Validate the entire mapping, including unselected entries. A safe override
    # must not hide a signed original in the manifest validation sidecar.
    $blockedManifest = Join-Path $tempRoot 'blocked-manifest.json'
    $blockedMap = Join-Path $tempRoot 'blocked-map.json'
    $blockedSummary = Join-Path $tempRoot 'blocked-summary.json'
    $original = Get-Content -LiteralPath $manifestPath -Raw
    $original.Replace('second.mp4','second.mp4?api_key=private-token') | Set-Content -LiteralPath $blockedManifest -Encoding UTF8
    @{unused='http://127.0.0.1:54321/data?sig=private-token'} | ConvertTo-Json | Set-Content -LiteralPath $blockedMap -Encoding UTF8
    foreach ($invalid in @(
        @{ManifestPath=$blockedManifest; RuntimeSourceMapPath=$runtimeSourceMapPath},
        @{ManifestPath=$manifestPath; RuntimeSourceMapPath=$blockedMap}
    )) {
        $rejected = $false
        try { & $runner @invalid -ReportsDir $reportsDir -NativeHelperExe $fakeHelper -HarnessScriptPath $fakeHarness -SummaryPath $blockedSummary }
        catch { $rejected = $_.Exception.Message -like '*without credentials, query or fragment.' }
        if (!$rejected -or (Test-Path ($blockedSummary + '.manifest-validation.json')) -or (Test-Path $invocationLog)) {
            throw 'Unsafe sources must be rejected before validation artifacts or helper invocations.'
        }
    }
    $staleReportPath = Join-Path $reportsDir 'runner\stale-pass-must-not-survive.json'
    New-Item -ItemType Directory -Path (Split-Path -Parent $staleReportPath) -Force | Out-Null
    @{
        schemaVersion = 1
        caseMetadata = @{ caseId = 'runner/stale-pass-must-not-survive' }
        report = @{ runId = 'runner/stale-pass-must-not-survive'; result = 'pass' }
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $staleReportPath -Encoding UTF8
    $staleStdoutPath = $staleReportPath + '.helper.stdout.log'
    $staleStderrPath = $staleReportPath + '.helper.stderr.log'
    Set-Content -LiteralPath $staleStdoutPath -Value 'stale stdout' -Encoding UTF8
    Set-Content -LiteralPath $staleStderrPath -Value 'stale stderr' -Encoding UTF8

    & powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
        -ManifestPath $manifestPath `
        -ReportsDir $reportsDir `
        -NativeHelperExe $fakeHelper `
        -HarnessScriptPath $fakeHarness `
        -RuntimeSourceMapPath $runtimeSourceMapPath `
        -SeekCacheMiB 24 -SeekCacheSeconds 6 `
        -SourceRevision 'runner-test-revision' `
        -SummaryPath $summaryPath
    $runnerExitCode = $LASTEXITCODE

    if ($runnerExitCode -eq 0) {
        throw 'Manifest runner must return non-zero when any selected case attempt fails.'
    }

    $invocations = @(Get-Content -LiteralPath $invocationLog -Encoding UTF8)
    $revisions = @(Get-Content -LiteralPath $revisionLog -Encoding UTF8)
    if ($revisions.Count -ne 9 -or
        @($revisions | Where-Object { $_ -ne 'runner-test-revision' }).Count -ne 0) {
        throw 'Manifest runner must inject the requested source revision into every native attempt.'
    }
    $sha256 = [Security.Cryptography.SHA256]::Create()
    try {
        $locatorBytes = [Text.Encoding]::UTF8.GetBytes('https://media.invalid/second.mp4')
        $locatorDigest = $sha256.ComputeHash($locatorBytes)
        $secondLocatorHash = 'sha256:' + [BitConverter]::ToString($locatorDigest).Replace('-', '').ToLowerInvariant()
    }
    finally {
        $sha256.Dispose()
    }
    if ($invocations.Count -ne 9 -or
        $invocations[1] -ne ('runner/second-runs|pause=|start=20000000|seek=900000000|scenario=timeline|stream=http://127.0.0.1:54321/runtime-media.mp4|locator=' + $secondLocatorHash + '|seekCache=true|reference=runner/second-runs,challenge,medium,variable,Hdr10') -or
        $invocations[0] -notmatch '^runner/first-fails\|pause=1\|start=0\|seek=\|scenario=pause-resume\|.*\|seekCache=true\|reference=runner/first-fails,stable,high,stable,Sdr$' -or
        $invocations[2] -notmatch '^runner/emby-mapped\|pause=\|start=0\|seek=\|scenario=playback\|.*\|seekCache=true\|reference=runner/emby-mapped,stable,high,stable,Sdr$' -or
        $invocations[3] -notmatch '^runner/audio-switch\|pause=\|start=0\|seek=\|scenario=audio-switch\|.*\|seekCache=true\|reference=runner/audio-switch,stable,high,stable,Sdr$' -or
        $invocations[4] -notmatch '^runner/subtitle-switch\|pause=\|start=600000000\|seek=\|scenario=subtitle-switch\|.*\|seekCache=true\|reference=runner/subtitle-switch,stable,high,stable,Sdr$' -or
        $invocations[5] -notmatch '^runner/stale-pass-must-not-survive\|pause=\|start=0\|seek=\|scenario=playback\|.*\|seekCache=true\|reference=runner/stale-pass-must-not-survive,stable,critical,stable,Sdr$' -or
        $invocations[6] -notmatch '^runner/mismatched-attempt-must-not-pass\|pause=\|start=0\|seek=\|scenario=playback\|.*\|seekCache=true\|reference=runner/mismatched-attempt-must-not-pass,stable,critical,stable,Sdr$' -or
        $invocations[7] -notmatch '^runner/fault-mapped\|pause=\|start=0\|seek=\|scenario=playback\|.*\|seekCache=true\|reference=runner/fault-mapped,challenge,high,variable,Sdr$' -or
        $invocations[8] -notmatch '^runner/public-mapped\|pause=\|start=0\|seek=\|scenario=playback\|.*\|seekCache=true\|reference=runner/public-mapped,stable,high,stable,Sdr$') {
        throw 'Manifest runner must invoke each selected stable/challenge case exactly once and preserve order.'
    }

    $remainingStaleArtifacts = @($staleReportPath, $staleStdoutPath, $staleStderrPath) |
        Where-Object { Test-Path -LiteralPath $_ }
    if ($remainingStaleArtifacts.Count -gt 0) {
        throw ('A report or helper transcript left by an older run must not survive a failed current native attempt: ' +
            ($remainingStaleArtifacts -join ', '))
    }

    foreach ($caseId in @(
        'runner/first-fails',
        'runner/second-runs',
        'runner/emby-mapped',
        'runner/audio-switch',
        'runner/subtitle-switch',
        'runner/mismatched-attempt-must-not-pass',
        'runner/emby-unresolved',
        'runner/runtime-source-required',
        'runner/fault-mapped',
        'runner/public-mapped')) {
        $reportPath = Join-Path $reportsDir ($caseId.Replace('/', [System.IO.Path]::DirectorySeparatorChar) + '.json')
        if (-not (Test-Path -LiteralPath $reportPath)) {
            throw ('Manifest runner did not preserve a per-case report for ' + $caseId)
        }
    }

    $unresolvedReportPath = Join-Path $reportsDir 'runner\emby-unresolved.json'
    $unresolvedReport = Get-Content -LiteralPath $unresolvedReportPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($unresolvedReport.report.result -ne 'error' -or
        $unresolvedReport.report.error.code -ne 'manifest-runner.source-resolution-failed' -or
        $unresolvedReport.report.error.failureArea -ne 'unsupported-source' -or
        $unresolvedReport.report.execution.evidenceLevel -ne 'orchestration' -or
        $unresolvedReport.report.execution.scenario -ne 'playback' -or
        $unresolvedReport.report.execution.sourceOpenAttempted -or
        [string]::IsNullOrWhiteSpace($unresolvedReport.report.environment.collectorVersion) -or
        [string]::IsNullOrWhiteSpace($unresolvedReport.report.environment.playerCoreVersion) -or
        [string]::IsNullOrWhiteSpace($unresolvedReport.report.environment.sourceRevision) -or
        [string]::IsNullOrWhiteSpace($unresolvedReport.report.environment.buildConfiguration)) {
        throw 'Unresolved Emby source must produce an attributable structured orchestration error without claiming a source-open attempt.'
    }

    $runtimeSourceRequiredReport = Get-Content `
        -LiteralPath (Join-Path $reportsDir 'runner\runtime-source-required.json') `
        -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($runtimeSourceRequiredReport.report.result -ne 'error' -or
        $runtimeSourceRequiredReport.report.error.code -ne 'manifest-runner.source-resolution-failed' -or
        $runtimeSourceRequiredReport.report.error.message -notmatch 'runtime-source-map-required' -or
        $runtimeSourceRequiredReport.report.error.failureClass -ne 'evaluation harness bug' -or
        $runtimeSourceRequiredReport.report.error.failureArea -ne 'evidence-collection' -or
        $runtimeSourceRequiredReport.report.error.operation -ne 'resolve-runtime-source' -or
        $runtimeSourceRequiredReport.report.execution.sourceOpenAttempted) {
        throw 'A local-fault locator without a runtime source map must fail before native source open with attributable evidence.'
    }

    $summary = Get-Content -LiteralPath $summaryPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($summary.runnerVersion -ne 'native-manifest-runner-v0.6' -or
        $summary.sourceRevision -ne 'runner-test-revision' -or
        $summary.selectedCaseCount -ne 11 -or
        $summary.attemptedCaseCount -ne 9 -or
        $summary.reportCount -ne 10 -or
        $summary.failedAttemptCount -ne 3 -or
        $summary.passReportCount -ne 6 -or
        $summary.errorReportCount -ne 3 -or
        $summary.nonPassReportCount -ne 4 -or
        $summary.unknownReportCount -ne 1 -or
        $summary.unresolvedSourceCount -ne 2 -or
        $summary.unattributedReportCount -ne 1 -or
        $summary.missingReportCount -ne 1 -or
        $summary.requestedSeekCacheMiB -ne 24 -or $summary.requestedSeekCacheSeconds -ne 6 -or
        $summary.seekPacketCacheEnabled -ne $true) {
        throw ('Manifest runner summary did not preserve selected/attempted/report/failure counts: ' +
            ($summary | ConvertTo-Json -Depth 8 -Compress))
    }
    $unresolvedAttempt = @($summary.attempts | Where-Object caseId -eq 'runner/emby-unresolved')[0]
    $secondAttempt = @($summary.attempts | Where-Object caseId -eq 'runner/second-runs')[0]
    $mismatchedAttempt = @($summary.attempts | Where-Object caseId -eq 'runner/mismatched-attempt-must-not-pass')[0]
    if ($unresolvedAttempt.errorCode -ne 'emby-source-map-required' -or
        $invocations[2] -notlike '*|stream=file:///C:/fixtures/item.mp4|*' -or
        $invocations[7] -notlike '*|stream=http://127.0.0.1:54321/windows-media.mp4|*' -or
        $invocations[8] -notlike '*|stream=https://media.invalid/anonymous.mp4|*') {
        throw 'Only explicit direct mappings may replace a logical source.'
    }
    if ($secondAttempt.runnerAttemptId -notmatch '^[0-9a-f]{32}$' -or
        $secondAttempt.reportAttemptId -ne $secondAttempt.runnerAttemptId -or
        $secondAttempt.reportAttemptMatched -ne $true -or
        $mismatchedAttempt.runnerAttemptId -notmatch '^[0-9a-f]{32}$' -or
        $mismatchedAttempt.reportAttemptId -ne '00000000000000000000000000000000' -or
        $mismatchedAttempt.reportAttemptMatched -ne $false -or
        $mismatchedAttempt.status -ne 'invalid-report' -or
        $mismatchedAttempt.reportResult -ne 'unknown') {
        throw 'Manifest runner must bind each native invocation to the exact attempt identity returned by its report.'
    }

    $summaryText = Get-Content -LiteralPath $summaryPath -Raw -Encoding UTF8
    if ($summaryText.Contains('media.invalid') -or $summaryText.Contains('private-token')) {
        throw 'Manifest runner summary must not persist resolved Emby URLs or tokens.'
    }

    $emptySummaryPath = Join-Path $tempRoot 'empty-summary.json'
    & powershell -NoProfile -ExecutionPolicy Bypass -File $runner `
        -ManifestPath $manifestPath `
        -ReportsDir (Join-Path $tempRoot 'empty-reports') `
        -NativeHelperExe $fakeHelper `
        -HarnessScriptPath $fakeHarness `
        -CaseId 'runner/not-present' `
        -SummaryPath $emptySummaryPath
    if ($LASTEXITCODE -eq 0) {
        throw 'Manifest runner must reject an empty case selection.'
    }

    $emptySummary = Get-Content -LiteralPath $emptySummaryPath -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($emptySummary.selectedCaseCount -ne 0 -or $emptySummary.attemptedCaseCount -ne 0) {
        throw 'Empty-selection failure must preserve explicit zero selected/attempted counts.'
    }

    Write-Output 'playback-quality manifest runner tests ok'
    exit 0
}
finally {
    Remove-Item Env:NOIRAPLAYER_MANIFEST_RUNNER_TEST_LOG, Env:NOIRAPLAYER_MANIFEST_RUNNER_TEST_REVISION_LOG -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $tempRoot) {
        Remove-Item -LiteralPath $tempRoot -Recurse -Force
    }
}
