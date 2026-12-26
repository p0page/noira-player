param(
    [Parameter(Mandatory = $true)]
    [string]$RunPlanPath,
    [string]$CaseId = '',
    [string]$SummaryPath = ''
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($RunPlanPath)) {
    throw 'RunPlanPath is required.'
}

if (-not (Test-Path -LiteralPath $RunPlanPath)) {
    throw ('Run plan not found: ' + $RunPlanPath)
}

$runPlan = Get-Content -LiteralPath $RunPlanPath -Encoding UTF8 -Raw | ConvertFrom-Json
$cases = @($runPlan.cases)
if ($cases.Count -eq 0) {
    throw 'Run plan has no cases.'
}

if ([string]::IsNullOrWhiteSpace($CaseId)) {
    $selectedCase = $cases |
        Where-Object { $null -ne $_.devCommand } |
        Select-Object -First 1
}
else {
    $selectedCase = $cases |
        Where-Object { $_.caseId -eq $CaseId } |
        Select-Object -First 1
}

if ($null -eq $selectedCase) {
    if ([string]::IsNullOrWhiteSpace($CaseId)) {
        throw 'Run plan has no case with devCommand.'
    }

    throw ('Run plan case not found: ' + $CaseId)
}

if ($null -eq $selectedCase.devCommand) {
    throw ('Run plan case has no devCommand: ' + $selectedCase.caseId)
}

if ($selectedCase.devCommand.route -cne 'quality-run' -or [string]::IsNullOrWhiteSpace($selectedCase.runId) -or
    $selectedCase.runId -cne $selectedCase.devCommand.runId -or $selectedCase.runId -cne $selectedCase.caseId) {
    throw 'Expected a quality-run command bound to the selected case.'
}

. "$PSScriptRoot\..\harness\integration\FixturePackage.ps1"
$package = Get-FixturePackage
$packagesRoot = Join-Path $env:LOCALAPPDATA 'Packages'
$packageRoot = Join-Path $packagesRoot $package.PackageFamilyName
$localState = Join-Path $packageRoot 'LocalState'
$commandPath = Join-Path $localState 'dev-command.json'
if (Test-Path -LiteralPath $commandPath) { throw 'A Debug command is already pending.' }
if (![string]::IsNullOrWhiteSpace($SummaryPath)) {
    $SummaryPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($SummaryPath)
    if ($SummaryPath.StartsWith($packagesRoot + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw 'Keep the command summary outside application data.'
    }
}

$summary = [pscustomobject]@{
    schemaVersion = 1
    caseId = $selectedCase.caseId
    runId = $selectedCase.runId
    packageRoot = $packageRoot
    localState = $localState
    commandPath = $commandPath
    route = $selectedCase.devCommand.route
}

$summaryJson = $summary | ConvertTo-Json -Depth 6
if (![string]::IsNullOrWhiteSpace($SummaryPath)) {
    New-Item -ItemType Directory -Path (Split-Path -Parent $SummaryPath) -Force | Out-Null
    Set-Content -LiteralPath $SummaryPath -Value $summaryJson -Encoding UTF8
}

New-Item -ItemType Directory -Path $localState -Force | Out-Null
$data = [Text.Encoding]::UTF8.GetBytes(($selectedCase.devCommand | ConvertTo-Json -Depth 16))
# CreateNew prevents a concurrent writer from replacing another pending command.
$stream = [IO.File]::Open($commandPath, 'CreateNew', 'Write', 'None')
try { $stream.Write($data, 0, $data.Length) }
finally { $stream.Dispose() }
if ([string]::IsNullOrWhiteSpace($SummaryPath)) { Write-Output $summaryJson }
