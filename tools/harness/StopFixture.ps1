param([int]$ProcessId, [long]$Started, [guid]$Run)
$ErrorActionPreference = 'Stop'
$package = Get-AppxPackage -Name NoiraPlayer.App
$target = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
if (!$target) { return }
$trace = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$($Run.ToString('N')).log"
if ($target.StartTime.ToFileTimeUtc() -ne $Started -or
    $target.Path -ne (Join-Path $package.InstallLocation 'NoiraPlayer.App.exe') -or
    (Get-Content -LiteralPath $trace -First 1) -notmatch '^\d+ cold-start$') {
    throw 'Cannot prove ownership of diagnostic process'
}
Stop-Process -InputObject $target
if (!$target.WaitForExit(5000)) { throw 'Diagnostic process did not exit' }
