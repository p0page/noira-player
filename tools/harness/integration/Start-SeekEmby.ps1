#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Comparison,
    [ValidateRange(1024,65534)][int]$Port = 18942
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$cfg = Get-Content -LiteralPath "$root\.private\emby\lab.local.json" -Raw | ConvertFrom-Json
$sources = Get-Content -LiteralPath $Comparison -Raw | ConvertFrom-Json
if ($sources.Count -lt 2 -or ($sources.label | Sort-Object -Unique).Count -ne $sources.Count) {
    throw 'Need at least two distinctly labeled clips.'
}
$session = 'seek-' + [guid]::NewGuid().ToString('N')
$work = Join-Path $root ".private\integration\$session"
$null = New-Item -ItemType Directory "$work\data\config","$work\movies" -Force
$samples = foreach ($source in $sources) {
    if ($source.label -cnotmatch '^[a-z0-9-]{1,32}$') { throw 'Invalid sample label.' }
    $hash = (Get-FileHash -LiteralPath $source.path).Hash
    $copy = Join-Path "$work\movies" "$hash.mkv"
    if (Test-Path -LiteralPath $copy) { throw 'Need distinct control clips.' }
    Copy-Item -LiteralPath $source.path -Destination $copy
    if ((Get-FileHash -LiteralPath $copy).Hash -cne $hash) { throw 'Sample copy mismatch.' }
    [pscustomobject]@{ label=$source.label; hash=$hash; deep=[int]$source.deep }
}
@{version=$cfg.version; port=$Port; sample=$samples[0].hash} | ConvertTo-Json | Set-Content "$work\lab.local.json"
foreach ($name in 'password','viewer') {
    $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    ConvertFrom-SecureString (ConvertTo-SecureString $password -AsPlainText -Force) | Set-Content "$work\$name.dpapi"
}
$samples | ConvertTo-Json | & node "$PSScriptRoot\serve-seek.mjs" $session
if ($LASTEXITCODE) { throw 'Local seek session failed.' }
