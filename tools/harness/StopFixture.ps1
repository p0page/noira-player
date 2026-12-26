param([int]$ProcessId, [long]$Started, [guid]$Run)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\integration\FixturePackage.ps1"
$package = Get-PCIntegrationPackage
if (!$package -or !$package.IsDevelopmentMode) { throw 'Expected local development package' }
$trace = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$($Run.ToString('N')).log"
try {
    $target = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
    if (!$target) { return }
    if ($target.StartTime.ToFileTimeUtc() -ne $Started -or
        $target.Path -ne (Join-Path $package.InstallLocation 'NoiraPlayer.App.exe') -or
        (Get-Content -LiteralPath $trace -First 1) -notmatch '^\d+ cold-start$') {
        throw 'Cannot prove ownership of diagnostic process'
    }
    Stop-Process -InputObject $target
    if (!$target.WaitForExit(5000)) { throw 'Diagnostic process did not exit' }
} finally {
    $login = [IO.Path]::ChangeExtension($trace, 'login')
    $selection = [IO.Path]::ChangeExtension($trace, 'target.json')
    Remove-Item -LiteralPath $login,$selection -Force -ErrorAction SilentlyContinue
    Set-FixtureLoopback $package $Run -Restore
}
