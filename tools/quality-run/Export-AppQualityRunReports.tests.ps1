$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'Export-AppQualityRunReports.ps1'
$testRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('export-app-quality-run-test-' + [guid]::NewGuid().ToString('N'))
$packagesRoot = Join-Path $testRoot 'Packages'
$packageRoot = Join-Path $packagesRoot 'NoiraPlayer.App_testpublisher'
$capturedRoot = Join-Path $packageRoot 'LocalState\quality-run\captured'
$outputRoot = Join-Path $testRoot 'exported'

New-Item -ItemType Directory -Path (Join-Path $capturedRoot 'local') -Force | Out-Null
@'
{
  "schemaVersion": 1,
  "caseMetadata": {
    "caseId": "local/sdr-smoke"
  },
  "report": {
    "runId": "local/sdr-smoke"
  }
}
'@ | Set-Content -LiteralPath (Join-Path $capturedRoot 'local\sdr-smoke.json') -Encoding UTF8

try {
    $summaryPath = Join-Path $testRoot 'summary.json'
    & $scriptPath `
        -PackagesRoot $packagesRoot `
        -OutputDirectory $outputRoot `
        -SummaryPath $summaryPath

    $exportedReport = Join-Path $outputRoot 'local\sdr-smoke.json'
    if (-not (Test-Path -LiteralPath $exportedReport)) {
        throw 'Expected captured quality-run report to be exported with relative path preserved.'
    }

    $summary = Get-Content -LiteralPath $summaryPath -Raw | ConvertFrom-Json
    if ($summary.packageRoot -ne $packageRoot) {
        throw 'Expected summary to record selected package root.'
    }

    if ($summary.exportedReportCount -ne 1) {
        throw 'Expected summary to count exported reports.'
    }

    if ($summary.reports[0].relativePath -ne 'local/sdr-smoke.json') {
        throw 'Expected summary to normalize relative report path.'
    }

    # A targeted export binds the package and capture to a specific Debug command.
    $commandPath = Join-Path $testRoot 'command.json'
    $command = @{
        packageRoot = $packageRoot
        caseId = 'local/sdr-smoke'
        runId = 'local/sdr-smoke'
        route = 'quality-run'
    }
    $command | ConvertTo-Json | Set-Content -LiteralPath $commandPath -Encoding UTF8
    $reportPath = Join-Path $capturedRoot 'local\sdr-smoke.json'
    $otherPath = Join-Path $capturedRoot 'local\unrelated.json'
    '{}' | Set-Content -LiteralPath $otherPath
    New-Item -ItemType Directory -Path (Join-Path $packagesRoot 'NoiraPlayer.App_later') | Out-Null
    $capture = @{
        caseMetadata = @{ caseId = $command.caseId }
        report = @{ runId = $command.runId }
        modelAnalysis = @{
            runId = $command.runId
            result = 'pass'
            source = @{ status = 'matched' }
            runtimeMetrics = @{ status = 'captured'; hasPlaybackSample = $true }
        }
    }
    $commandTime = (Get-Item -LiteralPath $commandPath).LastWriteTimeUtc
    function Save-TestCapture {
        $capture | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $reportPath -Encoding UTF8
        (Get-Item -LiteralPath $reportPath).LastWriteTimeUtc = $commandTime.AddSeconds(1)
    }
    $targeted = @{
        PackagesRoot = $packagesRoot
        CommandSummaryPath = $commandPath
        OutputDirectory = Join-Path $testRoot 'selected'
        SummaryPath = Join-Path $testRoot 'selected.json'
        RequireQualityPass = $true
    }
    function Assert-ExportRejected([string]$Reason) {
        try { & $scriptPath @targeted }
        catch {
            if ($_.Exception.Message -notlike "*$Reason*") { throw }
            return
        }
        throw "Expected targeted export to reject $Reason."
    }
    Save-TestCapture
    (Get-Item -LiteralPath $reportPath).LastWriteTimeUtc = $commandTime.AddSeconds(-1)
    Assert-ExportRejected 'predates'

    $capture.modelAnalysis.runId = 'another-case'
    Save-TestCapture
    Assert-ExportRejected 'does not match'
    $capture.modelAnalysis.runId = $command.runId
    $capture.modelAnalysis.source.status = 'mismatch'
    Save-TestCapture
    Assert-ExportRejected 'matched source'
    $capture.modelAnalysis.source.status = 'matched'
    $capture.modelAnalysis.runtimeMetrics.hasPlaybackSample = $false
    Save-TestCapture
    Assert-ExportRejected 'runtime playback samples'

    $capture.modelAnalysis.runtimeMetrics.hasPlaybackSample = $true
    $capture.modelAnalysis.result = 'fail'
    Save-TestCapture
    Assert-ExportRejected 'did not pass'
    $strictSummary = Get-Content -LiteralPath $targeted.SummaryPath -Raw | ConvertFrom-Json
    if ($strictSummary.qualityResult -ne 'fail' -or $strictSummary.exportedReportCount -ne 1) {
        throw 'Expected strict analysis failure to preserve the selected report and status.'
    }

    $targeted.OutputDirectory = Join-Path $testRoot 'passed'
    $capture.modelAnalysis.result = 'pass'
    Save-TestCapture
    & $scriptPath @targeted
    $passed = Get-Content -LiteralPath $targeted.SummaryPath -Raw | ConvertFrom-Json
    if ($passed.qualityResult -ne 'pass' -or $passed.exportedReportCount -ne 1 -or
        $passed.reports[0].relativePath -ne 'local/sdr-smoke.json' -or
        (Test-Path -LiteralPath (Join-Path $targeted.OutputDirectory 'local\unrelated.json'))) {
        throw 'Expected only the selected Debug capture in the export.'
    }
    Assert-ExportRejected 'fresh output directory'
}
finally {
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Output 'export-app-quality-run reports tests ok'
