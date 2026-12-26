#Requires -Version 7.0
param(
    [Parameter(Mandatory)][int]$ProcessId,
    [Parameter(Mandatory)][long]$Started,
    [Parameter(Mandatory)][guid]$Run
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\integration\FixturePackage.ps1"
$package = Get-FixturePackage
$trace = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$($Run.ToString('N')).log"
$target = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
if ($target) {
    $first = Get-Content -LiteralPath $trace -First 1
    if ($target.StartTime.ToFileTimeUtc() -ne $Started -or
        $target.Path -ine (Join-Path $package.InstallLocation 'NoiraPlayer.App.exe') -or
        $first -notmatch '^(\d+) cold-start$' -or
        [long]$Matches[1] -lt [DateTimeOffset]::FromFileTime($Started).ToUnixTimeMilliseconds()) {
        throw 'Cannot prove ownership of diagnostic process.'
    }
    $target.Kill()
    if (!$target.WaitForExit(5000)) { throw 'Diagnostic process did not exit.' }
}
foreach ($extension in 'login','target.json') {
    $path = [IO.Path]::ChangeExtension($trace, $extension)
    if (Test-Path -LiteralPath $path -PathType Leaf) { Remove-Item -LiteralPath $path -Force }
}
