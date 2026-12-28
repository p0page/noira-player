#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$LayoutDirectory,
    [ValidateSet('Disabled', 'Dv5')][string]$Mode = 'Dv5'
)
$ErrorActionPreference = 'Stop'
$layout = (Get-Item -LiteralPath $LayoutDirectory).FullName
$enabled = $Mode -eq 'Dv5'
[xml]$manifest = Get-Content -LiteralPath (Join-Path $layout 'AppxManifest.xml') -Raw
$expectedName = 'NoiraPlayer.App'
if ($manifest.Package.Identity.Name -cne $expectedName -or $manifest.Package.Identity.ProcessorArchitecture -cne 'x64') {
    throw "Wrong package identity or architecture for $Mode."
}

# Scan the staged binary, not the intermediate project output. UTF-16 strings
# may be unaligned, so use a byte-preserving encoding for substring searches.
$bytes = [Text.Encoding]::Latin1
$native = $bytes.GetString([IO.File]::ReadAllBytes((Join-Path $layout 'NoiraPlayer.Native.dll')))
function Assert-BinaryText([string]$Binary, [string]$Value, [bool]$Expected) {
    $wide = $bytes.GetString([Text.Encoding]::Unicode.GetBytes($Value))
    if (($Binary.Contains($wide) -or $Binary.Contains($Value)) -ne $Expected) {
        throw "Unexpected $Value presence in $Mode layout."
    }
}
Assert-BinaryText $native 'seek-stages.log' $false
Assert-BinaryText $native 'MFTEnumEx' $enabled
Assert-BinaryText $native 'dvhe.05' $enabled
Assert-BinaryText $native 'rgb-shader-scale' $enabled
Assert-BinaryText $native 'Dolby Vision Profile 5 without HDR10' (!$enabled)
$exe = $bytes.GetString([IO.File]::ReadAllBytes((Join-Path $layout 'NoiraPlayer.App.exe')))
foreach ($marker in 'Noira.Integration','Noira.XboxIntegration','lab-authenticated','qa-authenticated','dev-command.json','integration.json','noira-fixture:') {
    Assert-BinaryText $exe $marker $false
}
if (Get-ChildItem -LiteralPath $layout -File -Recurse |
    Where-Object { $_.Name -match '\.(mkv|mp4|m2ts|dpapi|login)$|^(integration|dev-command|emby-qa|.*selection|lab\.local)\.json$' }) {
    throw 'Unexpected media, login or integration settings in app.'
}
# Temporary timing studies and fault injection can leave a launch route
# in the app or a local transport in the native DLL. Check both payloads.
foreach ($marker in 'TStudy','Xlab','PlayTimingSeriesAsync','noira.invalid/TStudy','noira_retry_lab','aligned-recovery') {
    Assert-BinaryText $exe $marker $false
    Assert-BinaryText $native $marker $false
}
Write-Output "Verified $Mode layout ($expectedName)."
