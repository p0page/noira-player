$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'Write-AppQualityRunCommand.ps1'
$testRoot = Join-Path ([System.IO.Path]::GetTempPath()) ('write-app-quality-run-command-test-' + [guid]::NewGuid().ToString('N'))
$packagesRoot = Join-Path $testRoot 'Packages'
$unregisteredPackageRoot = Join-Path $packagesRoot 'NoiraPlayer.App_oldpublisher'
$packageRoot = Join-Path $packagesRoot 'NoiraPlayer.App_testpublisher'
$runPlanPath = Join-Path $testRoot 'run-plan.json'
$summaryPath = Join-Path $testRoot 'summary.json'

$savedLocalAppData = $env:LOCALAPPDATA
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$debugLayout = Join-Path $repo 'src\NoiraPlayer.App\bin\Dv5\AppxLayouts\Debug\x64\NativeAot'
$registration = [pscustomobject]@{
    PackageFamilyName = 'NoiraPlayer.App_testpublisher'
    IsDevelopmentMode = $true
    InstallLocation = $debugLayout
}
# Exercise the shared package checks without consulting real registrations.
function Get-AppxPackage {
    param([string]$Name, [string]$ErrorAction)
    if ($Name -ne 'NoiraPlayer.App') { throw 'Unexpected package lookup.' }
    return $registration
}
New-Item -ItemType Directory -Path (Join-Path $packageRoot 'LocalState') -Force | Out-Null
New-Item -ItemType Directory -Path (Join-Path $unregisteredPackageRoot 'LocalState') -Force | Out-Null
(Get-Item -LiteralPath $unregisteredPackageRoot).LastWriteTimeUtc = [DateTime]::UtcNow.AddSeconds(10)

@'
{
  "schemaVersion": 1,
  "evaluationVersion": "playback-quality-v0.21",
  "cases": [
    {
      "caseId": "jellyfin/direct-uri-no-command",
      "runId": "jellyfin/direct-uri-no-command",
      "captureMode": "direct-uri"
    },
    {
      "caseId": "local/sdr-resume-seek-timeline",
      "runId": "local/sdr-resume-seek-timeline",
      "captureMode": "emby-item",
      "devCommand": {
        "route": "quality-run",
        "itemId": "public-placeholder-item",
        "mediaSourceId": "public-placeholder-source",
        "runId": "local/sdr-resume-seek-timeline",
        "durationSeconds": 30,
        "startPositionTicks": 120000000,
        "seekTargetPositionTicks": 600000000,
        "scenario": "timeline"
      }
    }
  ]
}
'@ | Set-Content -LiteralPath $runPlanPath -Encoding UTF8

try {
    $env:LOCALAPPDATA = $testRoot
    $commandPath = Join-Path $packageRoot 'LocalState\dev-command.json'
    $options = @{
        RunPlanPath = $runPlanPath
        CaseId = 'local/sdr-resume-seek-timeline'
        SummaryPath = $summaryPath
    }
    function Assert-CommandRejected([string]$Reason) {
        try { & $scriptPath @options }
        catch {
            if ($_.Exception.Message -notlike "*$Reason*") { throw }
            return
        }
        throw "Expected command refused for $Reason."
    }
    $registration.InstallLocation = Join-Path $repo 'src\NoiraPlayer.App\bin\Dv5\AppxLayouts\Release\x64\NativeAot'
    Assert-CommandRejected 'ordinary Debug layout'
    $registration.InstallLocation = $debugLayout
    $registration.IsDevelopmentMode = $false
    Assert-CommandRejected 'ordinary Debug layout'
    if (Test-Path -LiteralPath $commandPath) { throw 'Non-Debug registration received a command.' }
    $registration.IsDevelopmentMode = $true
    & $scriptPath @options
    if (-not (Test-Path -LiteralPath $commandPath)) {
        throw 'Expected dev-command.json to be written to the registered Debug package LocalState.'
    }

    $command = Get-Content -LiteralPath $commandPath -Raw | ConvertFrom-Json
    if ($command.route -ne 'quality-run') {
        throw 'Expected written dev-command route to be quality-run.'
    }

    if ($command.runId -ne 'local/sdr-resume-seek-timeline') {
        throw 'Expected written dev-command to preserve selected runId.'
    }

    if (Test-Path -LiteralPath (Join-Path $unregisteredPackageRoot 'LocalState\dev-command.json')) {
        throw 'Expected unregistered package LocalState to remain unchanged.'
    }

    $summary = Get-Content -LiteralPath $summaryPath -Raw | ConvertFrom-Json
    if ($summary.caseId -ne 'local/sdr-resume-seek-timeline') {
        throw 'Expected summary to record selected caseId.'
    }

    if ($summary.packageRoot -ne $packageRoot) {
        throw 'Expected summary to record registered package root.'
    }

    if ($summary.route -ne 'quality-run') {
        throw 'Expected summary to record quality-run route.'
    }
    $pending = 'preserve existing command'
    Set-Content -LiteralPath $commandPath -Value $pending -NoNewline
    Assert-CommandRejected 'already pending'
    if ((Get-Content -LiteralPath $commandPath -Raw) -cne $pending) { throw 'Overwrote an existing command.' }
}
finally {
    $env:LOCALAPPDATA = $savedLocalAppData
    Remove-Item -LiteralPath $testRoot -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Output 'write-app-quality-run-command tests ok'
