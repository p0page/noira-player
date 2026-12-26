#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidatePattern('^xbox-[a-f0-9]{32}$')][string]$SessionFolder,
    [string]$SeekReference,
    [Parameter(Mandatory)][ValidatePattern('^[a-z0-9-]{1,32}$')][string]$SeekSample)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\FixturePackage.ps1"
$package = Get-FixturePackage
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$native = Join-Path $root 'src\NoiraPlayer.Native\x64\Debug\NoiraPlayer.Native\Dv5'
if ((Get-FileHash (Join-Path $package.InstallLocation 'NoiraPlayer.Native.dll')).Hash -ne
    (Get-FileHash (Join-Path $native 'NoiraPlayer.Native.dll')).Hash) { throw 'Stale or wrong native DLL.' }
$folder = Join-Path $root '.private\integration'
$work = Join-Path $folder $SessionFolder
$id = [guid]::NewGuid().ToString('N')
$active = $null
Write-Output "Attempt $id"
try {
    $active = & pwsh -NoProfile -File "$root\tools\harness\Activate.ps1" -Run $id -Mode seek -SessionFolder $SessionFolder -SeekSample $SeekSample | ConvertFrom-Json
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
    & node "$PSScriptRoot/../seek/check-seeks.mjs" "$work/plans.json" $SeekSample $file $SeekReference
    if ($LASTEXITCODE) { throw 'Incomplete PC comparison.' }
} finally {
    if ($active.trace) {
        & "$root\tools\harness\StopFixture.ps1" -Run $id -ProcessId $active.pid -Started $active.started
    }
}
