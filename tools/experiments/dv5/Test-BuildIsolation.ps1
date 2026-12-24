#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$LayoutDirectory,
    [ValidateSet('Default', 'Dv5', 'Lab')][string]$Mode = 'Default',
    [switch]$DebugIntegration,
    [switch]$XboxIntegration,
    [switch]$SeekProbe
)
$ErrorActionPreference = 'Stop'
$layout = (Get-Item -LiteralPath $LayoutDirectory).FullName
$lab = $Mode -eq 'Lab'
$enabled = $Mode -ne 'Default'
[xml]$manifest = Get-Content -LiteralPath (Join-Path $layout 'AppxManifest.xml') -Raw
$expectedName = if ($XboxIntegration) { 'Noira.DV5.XboxIntegration' } elseif ($DebugIntegration) { 'Noira.DV5.Integration' } elseif ($lab) { 'Noira.DV5.Lab' } else { 'NoiraPlayer.App' }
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
Assert-BinaryText $native 'dv5-rgb.log' $lab
Assert-BinaryText $native 'dv5-stages.log' $lab
$exe = $bytes.GetString([IO.File]::ReadAllBytes((Join-Path $layout 'NoiraPlayer.App.exe')))
Assert-BinaryText $exe 'Noira.DV5.Lab' $lab
Assert-BinaryText $exe 'loop-start.txt' $lab
$instrumented = $DebugIntegration -or $XboxIntegration
Assert-BinaryText $exe 'Noira.DV5.Integration' $instrumented
Assert-BinaryText $exe 'Noira.DV5.XboxIntegration' $instrumented
Assert-BinaryText $exe 'lab-authenticated' $instrumented
if (!$lab -and (Get-ChildItem -LiteralPath $layout -File -Recurse |
    Where-Object { $_.Name -match '\.(mkv|mp4|m2ts)$|^(loop-start|compare-dv5)\.txt$' })) {
    throw 'Unexpected media or experiment settings in app.'
}
Write-Output "Verified $Mode layout ($expectedName)."
