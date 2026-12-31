param(
    [Parameter(Mandatory = $true)][string]$ManifestPath,
    [Parameter(Mandatory = $true)][string]$ReportsDir,
    [Parameter(Mandatory = $true)][string]$NativeHelperExe,
    [string]$SummaryPath = '',
    [string]$HeadlessProjectPath = '',
    [string]$CliProjectPath = '',
    [string]$RuntimeSourceMapPath = '',
    [string]$HarnessScriptPath = '',
    [string[]]$CaseId = @(),
    [string[]]$Category = @('stable', 'challenge'),
    [string]$SourceRevision = '',
    [switch]$EnableSeekPacketCache = $true,
    [switch]$DisableSeekPacketCache,
    [ValidateRange(1, 2147483647)][int]$SeekCacheMiB,
    [ValidateRange(1, 2147483647)][int]$SeekCacheSeconds,
    [int]$DurationSeconds = 10,
    [int]$AttemptTimeoutSeconds = 60
)

$ErrorActionPreference = 'Stop'
$global:LASTEXITCODE = 0
$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$modulePath = Join-Path $PSScriptRoot 'NativeHeadlessHarness.psm1'
Import-Module $modulePath -Force
$EnableSeekPacketCache = Resolve-SeekPacketCacheEnabled $PSBoundParameters

$resolvedSourceRevision = $SourceRevision.Trim()
if ([string]::IsNullOrWhiteSpace($resolvedSourceRevision)) {
    $resolvedSourceRevision = (& git -C $repoRoot rev-parse --short HEAD 2>$null).Trim()
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($resolvedSourceRevision)) {
        $resolvedSourceRevision = 'unknown-source-revision'
    }
    else {
        $sourceStatus = @(& git -C $repoRoot status --porcelain)
        if ($LASTEXITCODE -eq 0 -and $sourceStatus.Count -gt 0) {
            $resolvedSourceRevision += '-dirty'
        }
    }
}
$env:NOIRAPLAYER_SOURCE_REVISION = $resolvedSourceRevision

function Get-PlaybackQualityReportResult([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) {
        return 'missing'
    }

    try {
        $value = [string](Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json).report.result
        $normalized = $value.Trim().ToLowerInvariant()
        if ($normalized -in @('pass', 'fail', 'error', 'skip', 'unsupported')) {
            return $normalized
        }
    }
    catch {
    }

    return 'unknown'
}

function Get-PlaybackQualityReportAttemptId([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) {
        return ''
    }

    try {
        return ([string](
            Get-Content -LiteralPath $Path -Raw -Encoding UTF8 |
                ConvertFrom-Json).report.execution.attemptId).Trim()
    }
    catch {
        return ''
    }
}

if ([string]::IsNullOrWhiteSpace($HeadlessProjectPath)) {
    $HeadlessProjectPath = Join-Path $repoRoot `
        'tools\NoiraPlayer.PlaybackQuality.Headless\NoiraPlayer.PlaybackQuality.Headless.csproj'
}

if ([string]::IsNullOrWhiteSpace($CliProjectPath)) {
    $CliProjectPath = Join-Path $repoRoot `
        'tools\NoiraPlayer.PlaybackQuality.Cli\NoiraPlayer.PlaybackQuality.Cli.csproj'
}

$errorWriterProjectPath = Join-Path $repoRoot 'tools\NoiraPlayer.PlaybackQuality.Runner\NoiraPlayer.PlaybackQuality.Runner.csproj'

if ([string]::IsNullOrWhiteSpace($SummaryPath)) {
    $SummaryPath = Join-Path $ReportsDir 'manifest-run-summary.json'
}

if (-not (Test-Path -LiteralPath $ManifestPath)) {
    throw ('Manifest was not found: ' + $ManifestPath)
}

if (-not (Test-Path -LiteralPath $NativeHelperExe)) {
    throw ('Native helper was not found: ' + $NativeHelperExe)
}

if (-not [string]::IsNullOrWhiteSpace($HarnessScriptPath) -and
    -not (Test-Path -LiteralPath $HarnessScriptPath)) {
    throw ('Harness script was not found: ' + $HarnessScriptPath)
}

if (-not [string]::IsNullOrWhiteSpace($RuntimeSourceMapPath) -and
    -not (Test-Path -LiteralPath $RuntimeSourceMapPath)) {
    throw ('Runtime source map was not found: ' + $RuntimeSourceMapPath)
}

if ($DurationSeconds -le 0) {
    throw 'DurationSeconds must be positive.'
}
if ($AttemptTimeoutSeconds -lt $DurationSeconds -or $AttemptTimeoutSeconds -gt 1800) {
    throw 'AttemptTimeoutSeconds must be at least DurationSeconds and no greater than 1800.'
}

# Validate both inputs before invoking the CLI, which can write a manifest
# validation report. An override cannot hide an unsafe original locator.
try {
    $manifest = Get-Content -LiteralPath $ManifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $runtimeSourceMap = $null
    if (![string]::IsNullOrWhiteSpace($RuntimeSourceMapPath)) {
        $runtimeSourceMap = Get-Content -LiteralPath $RuntimeSourceMapPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($runtimeSourceMap -isnot [pscustomobject]) { throw 'Invalid map.' }
    }
} catch {
    throw 'Cannot read manifest or runtime source map.'
}
if ($manifest.schemaVersion -ne 1) { throw 'Unsupported manifest schemaVersion.' }
foreach ($case in $manifest.cases) {
    if (!(Test-PlaybackQualitySource $case.uri -AllowLocator)) {
        throw 'Manifest requires anonymous source locators without credentials, query or fragment.'
    }
}
if ($null -ne $runtimeSourceMap) {
    foreach ($entry in $runtimeSourceMap.PSObject.Properties) {
        if (!(Test-PlaybackQualitySource $entry.Value)) {
            throw 'Runtime mappings require anonymous direct sources without credentials, query or fragment.'
        }
    }
}

$manifestValidationPath = $SummaryPath + '.manifest-validation.json'
$validationOutput = @(& dotnet run --project $CliProjectPath --no-restore -- `
    validate-manifest `
    --manifest $ManifestPath `
    --output $manifestValidationPath 2>&1)
$manifestValidationExitCode = $LASTEXITCODE
$validationOutput | ForEach-Object { Write-Host $_ }
if ($manifestValidationExitCode -ne 0) {
    throw ('Manifest validation failed; see ' + $manifestValidationPath)
}

$categorySet = @{}
foreach ($value in $Category) {
    $normalized = ([string]$value).Trim().ToLowerInvariant()
    if (-not [string]::IsNullOrWhiteSpace($normalized)) {
        $categorySet[$normalized] = $true
    }
}

$caseIdSet = @{}
foreach ($value in $CaseId) {
    $normalized = ([string]$value).Trim()
    if (-not [string]::IsNullOrWhiteSpace($normalized)) {
        $caseIdSet[$normalized] = $true
    }
}

$selectedCases = @($manifest.cases | Where-Object {
    $currentCaseId = ([string]$_.caseId).Trim()
    $currentCategory = ([string]$_.category).Trim().ToLowerInvariant()
    $categorySet.ContainsKey($currentCategory) -and
        ($caseIdSet.Count -eq 0 -or $caseIdSet.ContainsKey($currentCaseId))
})

New-Item -ItemType Directory -Path $ReportsDir -Force | Out-Null
$attempts = [System.Collections.Generic.List[object]]::new()

foreach ($case in $selectedCases) {
    $currentCaseId = ([string]$case.caseId).Trim()
    $sourceLocator = ([string]$case.uri).Trim()
    $streamUrl = $sourceLocator
    $scenario = ([string]$case.executionRequirement.scenario).Trim().ToLowerInvariant()
    if ([string]::IsNullOrWhiteSpace($scenario)) {
        $scenario = 'playback'
    }
    $reportPath = Get-PlaybackQualityReportPath -ReportsDir $ReportsDir -CaseId $currentCaseId
    foreach ($staleArtifactPath in @(
        $reportPath,
        ($reportPath + '.helper.stdout.log'),
        ($reportPath + '.helper.stderr.log'))) {
        Remove-Item -LiteralPath $staleArtifactPath -Force -ErrorAction SilentlyContinue
    }
    $startedAt = [DateTimeOffset]::UtcNow
    $locatorHash = Get-PlaybackQualitySourceFingerprint -Locator $sourceLocator
    $runtimeOverride = if ($null -ne $runtimeSourceMap) { $runtimeSourceMap.PSObject.Properties[$currentCaseId] }
    if ($null -ne $runtimeOverride) {
        $streamUrl = $runtimeOverride.Value
    }
    elseif ($sourceLocator -match '^(emby|local-fault)://') {
        $errorCode = if ($Matches[1] -eq 'emby') { 'emby-source-map-required' } else { 'runtime-source-map-required' }
        $errorReportExitCode = Write-PlaybackQualitySourceResolutionError `
            -CaseId $currentCaseId `
            -SourceLocatorHash $locatorHash `
            -ReportsDir $ReportsDir `
            -ErrorCode $errorCode `
            -Scenario $scenario `
            -ErrorWriterProjectPath $errorWriterProjectPath
        $attempts.Add([pscustomobject]@{
            caseId = $currentCaseId
            status = 'unresolved-source'
            exitCode = $errorReportExitCode
            reportPresent = (Test-Path -LiteralPath $reportPath)
            reportResult = Get-PlaybackQualityReportResult $reportPath
            durationMs = 0
            errorCode = $errorCode
        })
        continue
    }

    $pauseSeconds = if ($null -eq $case.pauseSeconds) { 0 } else { [int]$case.pauseSeconds }
    $startPositionTicks = if ($null -eq $case.startPositionTicks) { 0 } else { [long]$case.startPositionTicks }
    $seekTargetPositionTicks = if ($null -eq $case.seekTargetPositionTicks) {
        $null
    }
    else {
        [long]$case.seekTargetPositionTicks
    }
    if ($pauseSeconds -lt 0 -or $pauseSeconds -gt 900) {
        throw ('pauseSeconds must be between 0 and 900 for case ' + $currentCaseId)
    }
    if ($startPositionTicks -lt 0) {
        throw ('startPositionTicks must be non-negative for case ' + $currentCaseId)
    }
    # Preserve scenario and expectations. Transport metadata is represented by its hash.
    $metadata = [ordered]@{}
    foreach ($name in 'caseId','category','severity','stability','startPositionTicks','seekTargetPositionTicks',
        'forceSdrOutput','pauseSeconds','tier','purpose','expected','executionRequirement') {
        if ($case.PSObject.Properties[$name]) { $metadata[$name] = $case.$name }
    }
    $referenceCaseJson = $metadata | ConvertTo-Json -Depth 20 -Compress
    $referenceCaseBase64 = [Convert]::ToBase64String(
        [Text.Encoding]::UTF8.GetBytes($referenceCaseJson))
    $runnerAttemptId = [Guid]::NewGuid().ToString('N')
    $exitCode = Invoke-NativeHeadlessHarnessCase `
        -CaseId $currentCaseId `
        -StreamUrl $streamUrl `
        -SourceLocatorHash $locatorHash `
        -ReportsDir $ReportsDir `
        -NativeHelperExe $NativeHelperExe `
        -HeadlessProjectPath $HeadlessProjectPath `
        -ReferenceCaseBase64 $referenceCaseBase64 `
        -AttemptId $runnerAttemptId `
        -HarnessScriptPath $HarnessScriptPath `
        -DurationSeconds $DurationSeconds `
        -StartPositionTicks $startPositionTicks `
        -SeekTargetPositionTicks $seekTargetPositionTicks `
        -PauseSeconds $pauseSeconds `
        -Scenario $scenario `
        -TimeoutSeconds $AttemptTimeoutSeconds `
        -ForceSdrOutput ([bool]$case.forceSdrOutput) `
        -EnableSeekPacketCache ([bool]$EnableSeekPacketCache) -SeekCacheMiB $SeekCacheMiB -SeekCacheSeconds $SeekCacheSeconds
    $reportPresent = Test-Path -LiteralPath $reportPath
    $reportAttemptId = Get-PlaybackQualityReportAttemptId $reportPath
    $reportAttemptMatched = $reportPresent -and
        [string]::Equals(
            $runnerAttemptId,
            $reportAttemptId,
            [StringComparison]::Ordinal)
    $attempts.Add([pscustomobject]@{
        caseId = $currentCaseId
        status = $(
            if ($reportPresent -and -not $reportAttemptMatched) { 'invalid-report' }
            elseif ($exitCode -ne 0) { 'failed' }
            else { 'completed' })
        exitCode = $exitCode
        reportPresent = $reportPresent
        reportResult = $(
            if ($reportAttemptMatched) { Get-PlaybackQualityReportResult $reportPath }
            elseif (-not $reportPresent) { 'missing' }
            else { 'unknown' })
        runnerAttemptId = $runnerAttemptId
        reportAttemptId = $reportAttemptId
        reportAttemptMatched = $reportAttemptMatched
        durationMs = [Math]::Max(0, ([DateTimeOffset]::UtcNow - $startedAt).TotalMilliseconds)
    })
}

$failedAttemptCount = @($attempts | Where-Object {
    $_.status -in @('failed', 'invalid-report')
}).Count
$invalidReportCount = @($attempts | Where-Object { $_.status -eq 'invalid-report' }).Count
$unresolvedSourceCount = @($attempts | Where-Object { $_.status -eq 'unresolved-source' }).Count
$reportCount = @($attempts | Where-Object { $_.reportPresent }).Count
$unattributedReportCount = @($attempts | Where-Object {
    $_.reportPresent -and $_.reportAttemptMatched -eq $false
}).Count
$missingReportCount = $attempts.Count - $reportCount
$passReportCount = @($attempts | Where-Object reportResult -eq 'pass').Count
$failReportCount = @($attempts | Where-Object reportResult -eq 'fail').Count
$errorReportCount = @($attempts | Where-Object reportResult -eq 'error').Count
$skipReportCount = @($attempts | Where-Object reportResult -eq 'skip').Count
$unsupportedReportCount = @($attempts | Where-Object reportResult -eq 'unsupported').Count
$unknownReportCount = @($attempts | Where-Object reportResult -eq 'unknown').Count
$summary = [ordered]@{
    schemaVersion = 1
    runnerVersion = 'native-manifest-runner-v0.6'
    durationSeconds = $DurationSeconds
    attemptTimeoutSeconds = $AttemptTimeoutSeconds
    sourceRevision = $resolvedSourceRevision
    seekPacketCacheEnabled = [bool]$EnableSeekPacketCache
    requestedSeekCacheMiB = if ($SeekCacheMiB) { $SeekCacheMiB } else { $null }
    requestedSeekCacheSeconds = if ($SeekCacheSeconds) { $SeekCacheSeconds } else { $null }
    selectedCaseCount = $selectedCases.Count
    attemptedCaseCount = @($attempts | Where-Object { $_.status -ne 'unresolved-source' }).Count
    completedAttemptCount = @($attempts | Where-Object { $_.status -eq 'completed' }).Count
    failedAttemptCount = $failedAttemptCount
    invalidReportCount = $invalidReportCount
    unresolvedSourceCount = $unresolvedSourceCount
    reportCount = $reportCount
    unattributedReportCount = $unattributedReportCount
    missingReportCount = $missingReportCount
    passReportCount = $passReportCount
    failReportCount = $failReportCount
    errorReportCount = $errorReportCount
    skipReportCount = $skipReportCount
    unsupportedReportCount = $unsupportedReportCount
    unknownReportCount = $unknownReportCount
    nonPassReportCount = $reportCount - $passReportCount
    attempts = @($attempts)
}

$summaryDirectory = Split-Path -Parent $SummaryPath
if (-not [string]::IsNullOrWhiteSpace($summaryDirectory)) {
    New-Item -ItemType Directory -Path $summaryDirectory -Force | Out-Null
}
$summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $SummaryPath -Encoding UTF8

Write-Output ('selected=' + $summary.selectedCaseCount)
Write-Output ('attempted=' + $summary.attemptedCaseCount)
Write-Output ('reports=' + $summary.reportCount)
Write-Output ('failed=' + $summary.failedAttemptCount)
Write-Output ('unresolved=' + $summary.unresolvedSourceCount)
Write-Output ('missingReports=' + $summary.missingReportCount)

if ($selectedCases.Count -eq 0 -or
    $failedAttemptCount -gt 0 -or
    $unresolvedSourceCount -gt 0 -or
    $missingReportCount -gt 0) {
    exit 1
}

exit 0
