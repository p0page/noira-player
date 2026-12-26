# Stages a local unsigned review artifact. Does not install, sign, or submit.
param([string]$MakeAppx = '', [string]$IdentityPath = '', [string]$StoreVersion = '', [switch]$DisableDv5)
$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSVersion.Major -lt 7) {
    # Package lockfiles have an empty key, unsupported in Windows PowerShell 5.
    $pwsh = Get-Command pwsh.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (!$pwsh) { throw 'Install PowerShell 7 for Store packaging.' }
    $options = @()
    if ($MakeAppx) { $options += @('-MakeAppx', $MakeAppx) }
    if ($IdentityPath) { $options += @('-IdentityPath', $IdentityPath) }
    if ($StoreVersion) { $options += @('-StoreVersion', $StoreVersion) }
    if ($DisableDv5) { $options += '-DisableDv5' }
    & $pwsh.Source -NoProfile -File $PSCommandPath @options
    if ($LASTEXITCODE) { throw 'PowerShell 7 Store packaging failed' }
    return
}
. "$PSScriptRoot\StoreIdentity.ps1"
$identity = if ($IdentityPath) { Read-NoiraStoreIdentity $IdentityPath }
if ($StoreVersion) {
    if (!$identity) { throw 'A Store version override requires the Partner Center identity' }
    Set-NoiraStoreVersion $identity $StoreVersion
}
$root = Split-Path -Parent $PSScriptRoot
$id = [guid]::NewGuid().ToString('N')
$flavor = if ($DisableDv5) { 'Modern' } else { 'Dv5' }
$buildOptions = @{ Configuration = 'Release'; EnableDv5 = (!$DisableDv5) }
$layout = Join-Path $root "src\NoiraPlayer.App\bin\$flavor\AppxLayouts\Release\x64\RC-$id"
$output = Join-Path $root "artifacts\store\$id"
if (!$MakeAppx) {
    $kits = Get-ItemPropertyValue 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots' KitsRoot10
    $MakeAppx = (Get-ChildItem "$kits\bin\10.*\x64\makeappx.exe" | Sort-Object FullName | Select-Object -Last 1).FullName
}
if (!$MakeAppx) { throw 'Windows SDK MakeAppx missing' }
& "$PSScriptRoot\Build-NoiraModernUwp.ps1" @buildOptions -Target Publish 6>&1 | Out-Host
$staged = & "$PSScriptRoot\Register-NoiraModernUwp.ps1" @buildOptions -LayoutDirectory $layout -SkipBuild -Candidate -ValidateOnly
$report = $staged | ConvertFrom-Json
if ($report.registered -or $report.packageVersion -notmatch '^\d+\.\d+\.\d+\.0$') { throw 'Invalid candidate version or registration' }
$mode = if ($DisableDv5) { 'Disabled' } else { 'Dv5' }
& "$PSScriptRoot\harness\integration\Test-BuildIsolation.ps1" -Mode $mode -LayoutDirectory $layout | Out-Host
$stagedManifest = Join-Path $layout 'AppxManifest.xml'
$document = [xml](Get-Content -LiteralPath $stagedManifest -Raw -Encoding UTF8)
$makePri = Join-Path (Split-Path -Parent (Get-Command $MakeAppx -CommandType Application).Source) 'makepri.exe'
New-Item -ItemType Directory -Path $output | Out-Null
function Read-ResourceIndex([string]$Source, [string]$Name, [string]$Label) {
    $dump = Join-Path $output "$Label.xml"
    & $makePri dump /if $Source /of $dump /dt detailed | Out-Null
    if ($LASTEXITCODE) { throw 'Could not inspect PRI' }
    Get-NoiraResourceContent ([xml](Get-Content -LiteralPath $dump -Raw -Encoding UTF8)) $Name
}
$resourceFile = Join-Path $layout 'resources.pri'
$reference = Read-ResourceIndex $resourceFile $document.Package.Identity.Name 'original-pri'
if ($identity) {
    Set-NoiraCandidateIdentity $document $identity
    $document.Save($stagedManifest)
    & $makePri new /pr (Split-Path -Parent $report.projectPath) /cf $report.priConfig /in $identity.Name /of $resourceFile /o | Out-Null
    if ($LASTEXITCODE) { throw 'Store resource indexing failed' }
    $report.packageVersion = $identity.Version
}
Assert-NoiraCandidateManifest $document $identity
$licenses = New-Item -ItemType Directory -Path "$layout\Licenses"
New-Item -ItemType Directory -Path "$licenses\Web" | Out-Null
. "$PSScriptRoot\harness\StoreDependencies.ps1"
$dependencies = Get-NoiraStoreDependencies $root -Flavor $flavor
$ffmpegEntries = @(Get-NoiraFFmpegEntries $dependencies.FFmpeg)
if ($ffmpegEntries.Count -ne 15) { throw 'Incomplete x64 FFmpeg archive' }
Copy-Item -LiteralPath "$(Split-Path $dependencies.FFmpeg)\licenses" -Destination "$licenses\FFmpeg" -Recurse
if ((Get-Content -Raw -LiteralPath "$root\LICENSE") -notmatch "GNU GENERAL PUBLIC LICENSE\s+Version 3, 29 June 2007") { throw "Check Noira GPLv3 terms" }
foreach ($notice in $dependencies.Notices.GetEnumerator()) {
    Copy-Item -LiteralPath $notice.Value -Destination (Join-Path $licenses $notice.Key)
}
$package = Join-Path $output "Noira-$($report.packageVersion)-x64.msix"
& $MakeAppx pack /d $layout /p $package /no | Out-Null
if ($LASTEXITCODE) { throw 'MakeAppx pack failed' }
& $MakeAppx unpack /p $package /d "$output\verify" /no | Out-Null
if ($LASTEXITCODE) { throw 'MakeAppx unpack failed' }
$verify = "$output\verify"
$unpacked = [xml](Get-Content -LiteralPath "$verify\AppxManifest.xml" -Encoding UTF8 -Raw)
Assert-NoiraCandidateManifest $unpacked $identity
$manifest = $unpacked.Package
$packaged = Read-ResourceIndex "$verify\resources.pri" $manifest.Identity.Name 'packaged-pri'
if ($reference -cne $packaged) { throw 'Packaged resources differ from the Release build' }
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
$nativeFolder = Join-Path $root 'src\NoiraPlayer.Native\x64\Release\NoiraPlayer.Native'
if (!$DisableDv5) { $nativeFolder = Join-Path $nativeFolder 'Dv5' }
if ((Get-FileHash "$verify\NoiraPlayer.Native.dll").Hash -ne
    (Get-FileHash (Join-Path $nativeFolder 'NoiraPlayer.Native.dll')).Hash) { throw 'Native identity mismatch' }
if ($manifest.Identity.ProcessorArchitecture -ne 'x64' -or $manifest.Identity.Version -ne $report.packageVersion) { throw 'Manifest mismatch' }
if (Get-ChildItem $verify -Recurse -File | Where-Object { $_.Name -match '\.(pdb|map|pfx|key)$|^(clrjit|coreclr)\.dll$' }) { throw 'Non-release file' }
$inventory = Test-NoiraStoreDependencies $verify $dependencies $ffmpegEntries
$inventory | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath "$output\dependencies.json" -Encoding UTF8
[ordered]@{
    dv5Enabled = !$DisableDv5
    dependencyInventorySha256 = (Get-FileHash -LiteralPath "$output\dependencies.json").Hash
    package = $package
    sha256 = (Get-FileHash $package).Hash
    version = $manifest.Identity.Version
    resourceIndexSha256 = (Get-FileHash "$verify\resources.pri").Hash
    node = (& node --version)
    partnerIdentity = if ($manifest.Identity.Publisher -eq 'CN=NoiraPlayer') { 'placeholder' } else { 'verify-in-partner-center' }
    partnerCenterVerified = $false
    xboxOptInVerified = $false
    publishable = $false
    wack = 'unverified'
    xbox = 'unverified'
    status = 'local-package-only'
} | ConvertTo-Json | Tee-Object -FilePath "$output\receipt.json"
