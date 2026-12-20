# Stages a local unsigned review artifact. Does not install, sign, or submit.
param([string]$MakeAppx = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$id = [guid]::NewGuid().ToString('N')
$layout = Join-Path $root "src\NoiraPlayer.App\bin\Modern\AppxLayouts\Release\x64\RC-$id"
$output = Join-Path $root "artifacts\store\$id"
if (!$MakeAppx) {
    $kits = Get-ItemPropertyValue 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots' KitsRoot10
    $MakeAppx = (Get-ChildItem "$kits\bin\10.*\x64\makeappx.exe" | Sort-Object FullName | Select-Object -Last 1).FullName
}
if (!$MakeAppx) { throw 'Windows SDK MakeAppx missing' }
& "$PSScriptRoot\Build-NoiraModernUwp.ps1" -Configuration Release -Target Publish 6>&1 | Out-Host
$staged = & "$PSScriptRoot\Register-NoiraModernUwp.ps1" -Configuration Release -LayoutDirectory $layout -SkipBuild -Candidate -ValidateOnly
$report = $staged | ConvertFrom-Json
if ($report.registered -or $report.packageVersion -notmatch '^\d+\.\d+\.\d+\.0$') { throw 'Invalid candidate version or registration' }
New-Item -ItemType Directory -Path $output | Out-Null
$licenses = New-Item -ItemType Directory -Path "$layout\Licenses"
New-Item -ItemType Directory -Path "$licenses\Web" | Out-Null
. "$PSScriptRoot\harness\StoreDependencies.ps1"
$dependencies = Get-NoiraStoreDependencies $root
$ffmpegEntries = @(Get-NoiraFFmpegEntries $dependencies.FFmpeg)
if ($ffmpegEntries.Count -ne 15) { throw 'Incomplete x64 FFmpeg archive' }
Copy-Item -LiteralPath "$(Split-Path $dependencies.FFmpeg)\licenses" -Destination "$licenses\FFmpeg" -Recurse
$mit = Get-Content -Raw -LiteralPath "$root\LICENSE"
if ($mit -notmatch 'MIT License' -or $mit -notmatch 'Copyright \(c\) 2026 p0page and Noira contributors') { throw 'Check MIT terms' }
$mit.Replace('Copyright (c) 2026 p0page and Noira contributors','Copyright (c) 2022 NoriginMedia') |
    Set-Content -Encoding UTF8 -NoNewline -LiteralPath "$output\norigin-spatial-navigation.txt"
$dependencies.Notices['Web/norigin-spatial-navigation.txt'] = "$output\norigin-spatial-navigation.txt"
foreach ($notice in $dependencies.Notices.GetEnumerator()) {
    Copy-Item -LiteralPath $notice.Value -Destination (Join-Path $licenses $notice.Key)
}
$package = Join-Path $output "Noira-$($report.packageVersion)-x64.msix"
& $MakeAppx pack /d $layout /p $package /no | Out-Null
if ($LASTEXITCODE) { throw 'MakeAppx pack failed' }
& $MakeAppx unpack /p $package /d "$output\verify" /no | Out-Null
if ($LASTEXITCODE) { throw 'MakeAppx unpack failed' }
$verify = "$output\verify"
$manifest = ([xml](Get-Content -LiteralPath "$verify\AppxManifest.xml" -Raw)).Package
if (($manifest.Resources.Resource.Language | Sort-Object) -join ',' -ne 'en-US,zh-CN') { throw 'Unexpected languages' }
$capabilities = @($manifest.Capabilities.ChildNodes | Where-Object NodeType -eq Element)
if (($capabilities.Name | Sort-Object) -join ',' -ne 'hevcPlayback,internetClient,privateNetworkClientServer' -or
    ($capabilities | Where-Object Name -eq hevcPlayback).NamespaceURI -ne 'http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities') {
    throw 'Unexpected capability set'
}
if (($manifest.Dependencies.PackageDependency.Name | Sort-Object) -join ',' -ne 'Microsoft.UI.Xaml.2.8,Microsoft.VCLibs.140.00') {
    throw 'Unexpected package dependencies'
}
foreach ($name in @('NoiraPlayer.App.exe','NoiraPlayer.Native.dll','NoiraPlayer.Native.winmd','resources.pri','WebCode\index.html')) {
    if (!(Test-Path -LiteralPath "$verify\$name")) { throw "Missing file $name" }
}
if ((Get-FileHash "$verify\NoiraPlayer.App.exe").Hash -ne (Get-FileHash $report.nativeExePath).Hash) { throw 'AOT identity mismatch' }
if ((Get-FileHash "$verify\NoiraPlayer.Native.dll").Hash -ne
    (Get-FileHash "$root\src\NoiraPlayer.Native\x64\Release\NoiraPlayer.Native\NoiraPlayer.Native.dll").Hash) { throw 'Native identity mismatch' }
if ($manifest.Identity.ProcessorArchitecture -ne 'x64' -or $manifest.Identity.Version -ne $report.packageVersion) { throw 'Manifest mismatch' }
if (Get-ChildItem $verify -Recurse -File | Where-Object { $_.Name -match '\.(pdb|map|pfx|key)$|^(clrjit|coreclr)\.dll$' }) { throw 'Non-release file' }
$inventory = Test-NoiraStoreDependencies $verify $dependencies $ffmpegEntries
$inventory | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath "$output\dependencies.json" -Encoding UTF8
[ordered]@{
    dependencyInventorySha256 = (Get-FileHash -LiteralPath "$output\dependencies.json").Hash
    package = $package
    sha256 = (Get-FileHash $package).Hash
    version = $manifest.Identity.Version
    node = (& node --version)
    partnerIdentity = if ($manifest.Identity.Publisher -eq 'CN=NoiraPlayer') { 'placeholder' } else { 'verify-in-partner-center' }
    wack = 'unverified'
    xbox = 'unverified'
    status = 'local-package-only'
} | ConvertTo-Json | Tee-Object -FilePath "$output\receipt.json"
