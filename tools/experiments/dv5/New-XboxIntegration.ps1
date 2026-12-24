#Requires -Version 7.0
param([Parameter(Mandatory)][ValidateRange(1,65535)][int]$Revision, [switch]$DisableDv5, [switch]$SkipBuild, [switch]$SeekProbe, [switch]$SeekBaseline)
if ($SeekBaseline) { $SeekProbe = $true }
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$folder = Join-Path $root '.private\dv5\integration'
$layout = Join-Path $folder "console-$Revision"
$package = "$layout.appx"
if (Test-Path $package) { throw 'Choose a new integration revision.' }
$opts = @{ EnableDv5 = (!$DisableDv5) }
if (!$SkipBuild) {
    foreach ($config in 'Release','Debug') {
        & "$root\tools\Build-NoiraModernUwp.ps1" @opts -Configuration $config -Target Publish
    }
}
$report = & "$root\tools\Register-NoiraModernUwp.ps1" @opts -Configuration Release -SkipBuild -ValidateOnly -Candidate -LayoutDirectory $layout | ConvertFrom-Json
if ($report.registered -or $report.packageName -ne 'NoiraPlayer.App') { throw 'Wrong base package.' }
$mode = if ($DisableDv5) { 'Default' } else { 'Dv5' }
& "$PSScriptRoot\Test-BuildIsolation.ps1" -Mode $mode -LayoutDirectory $layout
# Keep the release native graph and assets, replace only the instrumented managed host.
$flavor = if ($DisableDv5) { 'Modern' } else { 'Dv5' }
$hostExe = Get-Item "$root\src\NoiraPlayer.App\bin\$flavor\Debug\net*-windows*\win-x64\publish\NoiraPlayer.App.exe"
if (@($hostExe).Count -ne 1) { throw 'Expected a single Debug NativeAOT host.' }
Copy-Item -LiteralPath $hostExe.FullName -Destination $layout -Force
if ($SeekProbe) {
    if ($DisableDv5) { throw 'The probe uses the enabled comparison build.' }
    $project = "$root\src\NoiraPlayer.Native"
    $probeMode = if ($SeekBaseline) { 'Baseline' } else { 'true' }
    $probeDir = if ($SeekBaseline) { 'SeekBaseline' } else { 'SeekProbe' }
    if (!$SkipBuild) {
        . "$root\tools\NoiraModernToolchain.ps1"
        $msbuild = Resolve-ModernMsBuildPath ''
        & $msbuild "$project\NoiraPlayer.Native.vcxproj" /t:Build /p:NoiraSeekProbe=$probeMode /p:NoiraEnableDv5=true /p:Configuration=Release /p:Platform=x64 /v:minimal
        if ($LASTEXITCODE) { throw 'Probe build failed.' }
    }
    Copy-Item -LiteralPath "$project\x64\Release\NoiraPlayer.Native\Dv5\$probeDir\NoiraPlayer.Native.dll" -Destination $layout -Force
}
$manifest = Join-Path $layout 'AppxManifest.xml'
[xml]$xml = Get-Content $manifest -Raw
$xml.Package.Identity.Name = 'Noira.DV5.XboxIntegration'
$xml.Package.Identity.Publisher = 'CN=NoiraDv5Lab'
$xml.Package.Identity.Version = "1.0.0.$Revision"
$xml.Package.PhoneIdentity.PhoneProductId = '885cfeb8-0209-4b35-b9b5-72ea82fdbb2e'
$xml.Package.Properties.DisplayName = 'Noira Xbox Integration'
$xml.Package.Applications.Application.VisualElements.DisplayName = 'Noira Xbox Integration'
$xml.Save($manifest)
& "$PSScriptRoot\Test-BuildIsolation.ps1" -Mode $mode -LayoutDirectory $layout -XboxIntegration -SeekProbe:$SeekProbe
& "$PSScriptRoot\Pack-TestApp.ps1" -Layout $layout -Package $package -Publisher $xml.Package.Identity.Publisher
