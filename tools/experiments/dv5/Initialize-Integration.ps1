#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$MediaPath,
    [int]$StartSeconds = 300,
    [int]$Port = 18932,
    [string]$EmbyToolsDirectory = "$PSScriptRoot\..\..\harness",
    [switch]$AcceptEmbyTerms
)
$ErrorActionPreference = 'Stop'
if (!$AcceptEmbyTerms) { throw 'Review Emby terms and privacy policy before using -AcceptEmbyTerms.' }
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$work = Join-Path $root '.private\dv5\integration\tools\harness'
$init = Join-Path $EmbyToolsDirectory 'Initialize-EmbyLab.ps1'
$server = Join-Path $EmbyToolsDirectory 'emby-server.mjs'
if (!(Test-Path $init) -or !(Test-Path $server)) {
    throw 'Point -EmbyToolsDirectory at the trusted checkout with the Noira local Emby harness.'
}
# Keep the original local streaming lab intact. Its home-video collection is
# excluded by the normal app movie search. Change only the dedicated lab copy.
$text = Get-Content -LiteralPath $server -Raw
if (!$text.Contains('CollectionType=homevideos') -or !$text.Contains('IncludeItemTypes=Video')) {
    throw 'Check the Emby lab library configuration before using this adapter.'
}
$null = New-Item -ItemType Directory -Path $work -Force
Copy-Item -LiteralPath $init -Destination $work -Force
$text.Replace('CollectionType=homevideos','CollectionType=movies').Replace('IncludeItemTypes=Video','IncludeItemTypes=Movie') |
    Set-Content -LiteralPath (Join-Path $work 'emby-server.mjs') -Encoding utf8
& "$work\Initialize-EmbyLab.ps1" -MediaPath $MediaPath -StartSeconds $StartSeconds -DurationSeconds 211 -Port $Port -AcceptEmbyTerms
if ($LASTEXITCODE) { throw 'Dedicated Emby setup failed.' }
