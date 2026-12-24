#Requires -Version 7.0
[CmdletBinding()]
param([switch]$ExpectDisabled,
    [ValidatePattern('^xbox-[a-f0-9]{32}$')][string]$SessionFolder,
    [string]$SeekReference,
    [ValidatePattern('^[a-z0-9-]{1,32}$')][string]$SeekSample)
$ErrorActionPreference = 'Stop'
$package = Get-AppxPackage -Name Noira.DV5.Integration
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
if (!$package.IsDevelopmentMode -or !$package.InstallLocation.StartsWith("$root\",[StringComparison]::OrdinalIgnoreCase)) {
    throw 'Register the isolated development app in this worktree first.'
}
$native = Join-Path $root 'src\NoiraPlayer.Native\x64\Debug\NoiraPlayer.Native'
if (!$ExpectDisabled) { $native = Join-Path $native 'Dv5' }
if ((Get-FileHash (Join-Path $package.InstallLocation 'NoiraPlayer.Native.dll')).Hash -ne
    (Get-FileHash (Join-Path $native 'NoiraPlayer.Native.dll')).Hash) { throw 'Stale or wrong native DLL.' }
$family = $package.PackageFamilyName
$already = CheckNetIsolation.exe LoopbackExempt -s | Select-String -SimpleMatch $family
if ($LASTEXITCODE) { throw 'Cannot read development loopback state.' }
try {
    if (!$already) {
        CheckNetIsolation.exe LoopbackExempt -a "-n=$family"
        if ($LASTEXITCODE) { throw 'Loopback not available for the integration package.' }
    }
    if ($SeekSample) {
        if (!$SessionFolder -or $ExpectDisabled) { throw 'Use the same comparison session and enabled host.' }
        $folder = Join-Path $root '.private\dv5\integration'
        $work = Join-Path $folder $SessionFolder
        $pin = Join-Path $work "$SeekSample.selection.json"
        $id = [guid]::NewGuid().ToString('N')
        $oldLab = $env:NOIRA_INTEGRATION_LAB
        $oldMode = $env:NOIRA_DV5_INTEGRATION
        $env:NOIRA_INTEGRATION_LAB = "$work\.private\emby"
        $env:NOIRA_DV5_INTEGRATION = '1'
        $active = $null
        Write-Output "Attempt $id"
        try {
            $active = & pwsh -NoProfile -File "$root\tools\harness\Activate.ps1" -Run $id -Mode remote -Target $pin -Port 1024 | ConvertFrom-Json
            if (!$active.trace) { throw 'Missing launch receipt.' }
            $until = (Get-Date).AddMinutes(2)
            do {
                Start-Sleep -Milliseconds 500
                if (Test-Path $active.trace) {
                    $text = Get-Content $active.trace -Raw
                    if ($text -match ' (returned|[\w-]+-failed|missing-control|system-suspending)\b') { break }
                }
            } while ((Get-Date) -lt $until)
            $file = Join-Path $folder "fixture-$id.log"
            Copy-Item -LiteralPath $active.trace -Destination $file
            & node "$PSScriptRoot/check-seeks.mjs" "$work/plans.json" $SeekSample $file $SeekReference
            if ($LASTEXITCODE) { throw 'Incomplete PC comparison.' }
        } finally {
            try {
                if ($active.trace) {
                    & "$root\tools\harness\StopFixture.ps1" -Run $id -ProcessId $active.pid -Started $active.started
                }
            } finally {
                $env:NOIRA_INTEGRATION_LAB = $oldLab
                $env:NOIRA_DV5_INTEGRATION = $oldMode
            }
        }
        return
    }
    $arguments = @("$PSScriptRoot\run-integration.mjs")
    if ($ExpectDisabled) { $arguments += '--expect-disabled' }
    & node @arguments
    if ($LASTEXITCODE) { throw 'Integration check failed. See the attempt in artifacts/harness.' }
} finally {
    if (!$already) {
        CheckNetIsolation.exe LoopbackExempt -d "-n=$family"
        if ($LASTEXITCODE) { throw 'Could not restore development loopback state.' }
    }
}
