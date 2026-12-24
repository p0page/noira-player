#Requires -Version 7.0
[CmdletBinding()]
param([switch]$SkipBuild, [switch]$DisableDv5)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$options = @{ Configuration='Debug'; EnableDv5=(!$DisableDv5) }
$flavor = if ($DisableDv5) { 'Modern' } else { 'Dv5' }
$layout = Join-Path $root "src\NoiraPlayer.App\bin\$flavor\AppxLayouts\Debug\x64\Integration-$([guid]::NewGuid().ToString('N'))"
$identity = 'Noira.DV5.Integration'
$prev = Get-AppxPackage -Name $identity
if ($prev -and (!$prev.IsDevelopmentMode -or !$prev.InstallLocation.StartsWith("$root\",[StringComparison]::OrdinalIgnoreCase))) {
    throw 'A different worktree owns the integration package.'
}
if ($prev -and (Get-Process NoiraPlayer.App -ErrorAction SilentlyContinue |
        Where-Object { $_.Path -eq (Join-Path $prev.InstallLocation 'NoiraPlayer.App.exe') })) {
    throw 'The integration app is still running.'
}
if (!$SkipBuild) { & "$root\tools\Build-NoiraModernUwp.ps1" @options -Target Publish }
$report = & "$root\tools\Register-NoiraModernUwp.ps1" @options -LayoutDirectory $layout -SkipBuild -ValidateOnly | ConvertFrom-Json
if ($report.registered -or $report.packageName -ne 'NoiraPlayer.App') { throw 'Unexpected base identity.' }
$mode = if ($DisableDv5) { 'Default' } else { 'Dv5' }
$path = Join-Path $layout 'AppxManifest.xml'
[xml]$manifest = Get-Content -LiteralPath $path -Raw
$manifest.Package.Identity.Name = $identity
$revision = if ($prev) { ([version]$prev.Version).Revision + 1 } else { 1 }
$manifest.Package.Identity.Version = "1.0.0.$revision"
$manifest.Package.PhoneIdentity.PhoneProductId = '5d8d21d6-7d8f-4d1c-bbfe-32741d5c82ff'
$manifest.Package.Properties.DisplayName = 'Noira DV5 Integration'
$manifest.Package.Applications.Application.VisualElements.DisplayName = 'Noira DV5 Integration'
$manifest.Save($path)
& "$PSScriptRoot\Test-BuildIsolation.ps1" -LayoutDirectory $layout -Mode $mode -DebugIntegration
Add-AppxPackage -Register $path
$current = Get-AppxPackage -Name $identity
if (!$current.IsDevelopmentMode -or $current.InstallLocation -ne $layout) { throw 'Wrong registration.' }
$native = Join-Path $root 'src\NoiraPlayer.Native\x64\Debug\NoiraPlayer.Native'
if (!$DisableDv5) { $native = Join-Path $native 'Dv5' }
foreach ($pair in @(
    @{Source=(Join-Path $native 'NoiraPlayer.Native.dll'); Target='NoiraPlayer.Native.dll'}
    @{Source=$report.nativeExePath; Target='NoiraPlayer.App.exe'}
)) {
    if ((Get-FileHash $pair.Source).Hash -ne (Get-FileHash (Join-Path $layout $pair.Target)).Hash) {
        throw 'Registered bits differ from the build.'
    }
}
& "$root\tools\harness\build-observer.cmd"
if ($LASTEXITCODE) { throw 'Observer build failed.' }
$current | Select-Object Name, Version, InstallLocation
