#Requires -Version 7.0
[CmdletBinding(DefaultParameterSetName='Playback')]
param(
    [Parameter(Mandatory)][ipaddress]$Console,
    [Parameter(Mandatory)][ipaddress]$Address,
    [Parameter(ParameterSetName='Playback')][string]$Movie,
    [Parameter(ParameterSetName='Playback')][ValidateSet('sdr','hdr','dv')][string]$Category = 'dv',
    [Parameter(Mandatory, ParameterSetName='Seek')][string]$Comparison,
    [ValidateRange(1024,65534)][int]$Port = 18942
)
$ErrorActionPreference = 'Stop'
foreach ($ip in $Console,$Address) {
    if ($ip.ToString() -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)') { throw 'Private IPv4 required.' }
}
if ($Address.Equals($Console) -or !(Get-NetIPAddress -IPAddress $Address.ToString())) { throw 'Check LAN addresses.' }
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$src = Join-Path $root '.private\emby'
$cfg = Get-Content "$src\lab.local.json" -Raw | ConvertFrom-Json
$session = 'xbox-' + [guid]::NewGuid().ToString('N')
$work = Join-Path $root ".private\integration\$session"
$lab = "$work\.private\emby"
$null = New-Item -ItemType Directory "$lab\data\config","$lab\movies" -Force

function Copy-TestMovie([string]$Path) {
    $hash = (Get-FileHash -LiteralPath $Path).Hash
    $copy = Join-Path "$lab\movies" "$hash.mkv"
    Copy-Item -LiteralPath $Path -Destination $copy
    if ((Get-FileHash -LiteralPath $copy).Hash -cne $hash) { throw 'Sample copy mismatch.' }
    return $hash
}
if ($Comparison) {
    $sources = Get-Content -LiteralPath $Comparison -Raw | ConvertFrom-Json
    $samples = foreach ($source in $sources) {
        if ($source.label -cnotmatch '^[a-z0-9-]{1,32}$') { throw 'Invalid sample label.' }
        [pscustomobject]@{ label=$source.label; hash=(Copy-TestMovie $source.path); deep=[int]$source.deep }
    }
    if ($samples.Count -lt 2 -or ($samples.label | Sort-Object -Unique).Count -ne $samples.Count -or
        ($samples.hash | Sort-Object -Unique).Count -ne $samples.Count) { throw 'Need distinct control clips.' }
    $samples | ConvertTo-Json | Set-Content "$work\samples.json"
    & node "$PSScriptRoot\..\seek\seek-plan.mjs" $work
    if ($LASTEXITCODE) { throw 'Cannot build seek comparison plan.' }
    $sample = $samples[0].hash
} elseif ($Movie) {
    $sample = Copy-TestMovie $Movie
} else {
    if ($cfg.sample -cnotmatch '^[A-F0-9]{64}$') { throw 'Unexpected pin.' }
    $sample = Copy-TestMovie "$src\media\$($cfg.sample).mkv"
    if ($sample -cne $cfg.sample) { throw 'Sample hash changed.' }
}
@{version=$cfg.version; port=$Port; sample=$sample; category=$Category.ToLowerInvariant()} | ConvertTo-Json | Set-Content "$lab\lab.local.json"
function New-LabPassword { [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) }
foreach ($name in 'password','viewer') {
    ConvertFrom-SecureString (ConvertTo-SecureString (New-LabPassword) -AsPlainText -Force) | Set-Content "$lab\$name.dpapi"
}
# Complete first-run provisioning on loopback before allowing the development console.
& node "$PSScriptRoot\serve-xbox.mjs" $session --initialize
if ($LASTEXITCODE) { throw 'Emby initialization failed.' }
$path = "$lab\data\config\system.xml"
[xml]$xml = Get-Content $path -Raw
foreach ($pair in @(
    @{Name='LocalNetworkSubnets';Value="$Console/32"}
    @{Name='LocalNetworkAddresses';Value=$Address.ToString()}
)) {
    $element = $xml.CreateElement('string')
    $element.InnerText = $pair.Value
    $null = $xml.ServerConfiguration.($pair.Name).AppendChild($element)
}
$xml.Save($path)
Write-Output "SessionFolder $session"
& node "$PSScriptRoot\serve-xbox.mjs" $session
if ($LASTEXITCODE) { throw 'Emby test session failed.' }
