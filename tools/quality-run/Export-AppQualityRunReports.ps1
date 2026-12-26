param(
    [string]$PackagesRoot = (Join-Path $env:LOCALAPPDATA 'Packages'),
    [string]$PackageNamePrefix = 'NoiraPlayer.App_',
    [Parameter(Mandatory = $true)]
    [string]$OutputDirectory,
    [string]$SummaryPath = '',
    [string]$CommandSummaryPath = '',
    [switch]$RequireQualityPass
)

$ErrorActionPreference = 'Stop'

function Get-RelativePath(
    [string]$Root,
    [string]$Path
) {
    $rootFullPath = [System.IO.Path]::GetFullPath($Root).TrimEnd(
        [System.IO.Path]::DirectorySeparatorChar,
        [System.IO.Path]::AltDirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
    $pathFullPath = [System.IO.Path]::GetFullPath($Path)
    $rootUri = New-Object System.Uri($rootFullPath)
    $pathUri = New-Object System.Uri($pathFullPath)
    [System.Uri]::UnescapeDataString($rootUri.MakeRelativeUri($pathUri).ToString()) -replace '\\', '/'
}

if ([string]::IsNullOrWhiteSpace($PackagesRoot)) {
    throw 'PackagesRoot is required.'
}

if ([string]::IsNullOrWhiteSpace($OutputDirectory)) {
    throw 'OutputDirectory is required.'
}

if (-not (Test-Path -LiteralPath $PackagesRoot)) {
    throw ('Packages root not found: ' + $PackagesRoot)
}

$packages = Get-ChildItem -LiteralPath $PackagesRoot -Directory |
    Where-Object { $_.Name -like ($PackageNamePrefix + '*') }

$command = $null
if ($PSBoundParameters.ContainsKey('CommandSummaryPath')) {
    # The CLI reuses case IDs as run IDs. Require the receipt for this Debug command.
    $receipt = Get-Item -LiteralPath $CommandSummaryPath
    $command = Get-Content -LiteralPath $receipt.FullName -Encoding UTF8 -Raw | ConvertFrom-Json
    if ($command.route -cne 'quality-run' -or [string]::IsNullOrWhiteSpace($command.runId) -or
        $command.caseId -cne $command.runId) {
        throw 'Invalid quality-run command summary.'
    }
    $packageRoot = $packages | Where-Object { $_.FullName -eq $command.packageRoot }
    $expectedPath = $command.runId.Replace('\', '/')
    if ($expectedPath -notmatch '\.json$') { $expectedPath += '.json' }
    if ((Test-Path -LiteralPath $OutputDirectory) -and
        (Get-ChildItem -LiteralPath $OutputDirectory -Force | Select-Object -First 1)) {
        throw 'Use a fresh output directory for a single Debug capture.'
    }
}
else {
    if ($RequireQualityPass) { throw 'RequireQualityPass needs a command summary.' }
    $packageRoot = $packages | Sort-Object LastWriteTimeUtc -Descending | Select-Object -First 1
}

if ($null -eq $packageRoot) {
    throw ('Package folder not found under: ' + $PackagesRoot)
}

$capturedRoot = Join-Path $packageRoot.FullName 'LocalState\quality-run\captured'
if (-not (Test-Path -LiteralPath $capturedRoot)) {
    throw ('Captured quality-run directory not found: ' + $capturedRoot)
}

New-Item -ItemType Directory -Path $OutputDirectory -Force | Out-Null

$reports = @()
foreach ($report in Get-ChildItem -LiteralPath $capturedRoot -Filter '*.json' -File -Recurse) {
    $relativePath = Get-RelativePath -Root $capturedRoot -Path $report.FullName
    if ($null -ne $command) {
        if ($relativePath -cne $expectedPath) { continue }
        if ($report.LastWriteTimeUtc -le $receipt.LastWriteTimeUtc) {
            throw 'Debug capture predates the current command.'
        }
        try {
            $data = [System.IO.File]::ReadAllBytes($report.FullName)
            $capture = [System.Text.Encoding]::UTF8.GetString($data).TrimStart([char]0xFEFF) | ConvertFrom-Json
        }
        catch { throw 'Incomplete Debug capture.' }
        $analysis = $capture.modelAnalysis
        if ($capture.caseMetadata.caseId -cne $command.caseId -or $capture.report.runId -cne $command.runId -or
            $analysis.runId -cne $command.runId -or [string]::IsNullOrWhiteSpace($analysis.result)) {
            throw 'Debug capture does not match the selected case.'
        }
        if ($analysis.source.status -cne 'matched' -or $analysis.runtimeMetrics.status -cne 'captured' -or
            $analysis.runtimeMetrics.hasPlaybackSample -isnot [bool] -or !$analysis.runtimeMetrics.hasPlaybackSample) {
            throw 'Debug capture lacks matched source or runtime playback samples.'
        }
    }
    $destination = Join-Path $OutputDirectory ($relativePath -replace '/', [System.IO.Path]::DirectorySeparatorChar)
    $destinationDirectory = Split-Path -Parent $destination
    if (-not [string]::IsNullOrWhiteSpace($destinationDirectory)) {
        New-Item -ItemType Directory -Path $destinationDirectory -Force | Out-Null
    }

    if ($null -ne $command) {
        [System.IO.File]::WriteAllBytes($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($destination), $data)
    }
    else {
        Copy-Item -LiteralPath $report.FullName -Destination $destination -Force
    }
    $reports += [pscustomobject]@{
        relativePath = $relativePath
        sourcePath = $report.FullName
        outputPath = $destination
    }
}

$summary = [pscustomobject]@{
    schemaVersion = 1
    packageRoot = $packageRoot.FullName
    capturedRoot = $capturedRoot
    outputDirectory = (Resolve-Path -LiteralPath $OutputDirectory).Path
    exportedReportCount = $reports.Count
    reports = $reports
}

if ($null -ne $command) {
    if ($reports.Count -ne 1) { throw 'Expected exactly one matching Debug capture.' }
    $summary | Add-Member -NotePropertyName qualityResult -NotePropertyValue $analysis.result
}

$json = $summary | ConvertTo-Json -Depth 6
if ([string]::IsNullOrWhiteSpace($SummaryPath)) {
    Write-Output $json
}
else {
    $summaryDirectory = Split-Path -Parent $SummaryPath
    if (-not [string]::IsNullOrWhiteSpace($summaryDirectory)) {
        New-Item -ItemType Directory -Path $summaryDirectory -Force | Out-Null
    }

    Set-Content -LiteralPath $SummaryPath -Value $json -Encoding UTF8
}
if ($RequireQualityPass -and $analysis.result -cne 'pass') {
    throw 'Debug capture did not pass quality analysis.'
}
