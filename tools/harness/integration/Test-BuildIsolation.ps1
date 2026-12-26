#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$LayoutDirectory,
    [ValidateSet('Default', 'Dv5')][string]$Mode = 'Default',
    [switch]$DebugIntegration,
    [switch]$XboxIntegration,
    [switch]$SeekProbe
)
$ErrorActionPreference = 'Stop'
$layout = (Get-Item -LiteralPath $LayoutDirectory).FullName
if ($DebugIntegration -and $XboxIntegration) { throw 'Choose only one integration identity.' }
$enabled = $Mode -ne 'Default'
[xml]$manifest = Get-Content -LiteralPath (Join-Path $layout 'AppxManifest.xml') -Raw
$expectedName = if ($XboxIntegration) { 'Noira.XboxIntegration' } elseif ($DebugIntegration) { 'Noira.Integration' } else { 'NoiraPlayer.App' }
if ($manifest.Package.Identity.Name -ne $expectedName) { throw "Wrong package identity for $Mode." }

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
Assert-BinaryText $native 'seek-stages.log' $SeekProbe.IsPresent
Assert-BinaryText $native 'MFTEnumEx' $enabled
Assert-BinaryText $native 'dvhe.05' $enabled
Assert-BinaryText $native 'rgb-shader-scale' $enabled
Assert-BinaryText $native 'Dolby Vision Profile 5 without HDR10' (!$enabled)
$exe = $bytes.GetString([IO.File]::ReadAllBytes((Join-Path $layout 'NoiraPlayer.App.exe')))
$instrumented = $DebugIntegration -or $XboxIntegration
Assert-BinaryText $exe 'Noira.Integration' $instrumented
Assert-BinaryText $exe 'Noira.XboxIntegration' $instrumented
Assert-BinaryText $exe 'lab-authenticated' $instrumented
Assert-BinaryText $exe 'qa-authenticated' $instrumented
if (Get-ChildItem -LiteralPath $layout -File -Recurse |
    Where-Object { $_.Name -match '\.(mkv|mp4|m2ts|dpapi|login)$|^(integration|.*selection|lab\.local)\.json$' }) {
    throw 'Unexpected media, login or integration settings in app.'
}
Write-Output "Verified $Mode layout ($expectedName)."
