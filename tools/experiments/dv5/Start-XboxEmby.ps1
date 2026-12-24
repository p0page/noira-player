#Requires -Version 7.0
param(
    [Parameter(Mandatory)][ipaddress]$Console,
    [Parameter(Mandatory)][ipaddress]$Address,
    [string]$Comparison,
    [ValidateRange(1024,65534)][int]$Port = 18942
)
$ErrorActionPreference = 'Stop'
foreach ($ip in $Console,$Address) {
    if ($ip.ToString() -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)') { throw 'Private IPv4 required.' }
}
if ($Address.Equals($Console) -or !(Get-NetIPAddress -IPAddress $Address.ToString())) { throw 'Check LAN addresses.' }
$root = (Resolve-Path "$PSScriptRoot\..\..\..\.private\dv5\integration").Path
$src = "$root\.private\emby"
$cfg = Get-Content "$src\lab.local.json" -Raw | ConvertFrom-Json
$cfg.port = $Port
if ($cfg.sample -cnotmatch '^[A-F0-9]{64}$') { throw 'Unexpected pin.' }
$work = Join-Path $root ('xbox-' + [guid]::NewGuid().ToString('N'))
$lab = "$work\.private\emby"
$null = New-Item -ItemType Directory "$lab\data\config","$lab\media","$work\tools\harness" -Force
Copy-Item -LiteralPath "$root\tools\harness\emby-server.mjs" -Destination "$work\tools\harness"
Copy-Item -LiteralPath "$src\media\$($cfg.sample).mkv" -Destination "$lab\media"
if ((Get-FileHash "$lab\media\$($cfg.sample).mkv").Hash -cne $cfg.sample) { throw 'Sample hash changed.' }
if ($Comparison) {
    $sources = Get-Content -LiteralPath $Comparison -Raw | ConvertFrom-Json
    $samples = foreach ($source in $sources) {
        if ($source.label -cnotmatch '^[a-z0-9-]{1,32}$') { throw 'Invalid sample label.' }
        $hash = (Get-FileHash -LiteralPath $source.path).Hash
        if ($hash -ne $cfg.sample) {
            $copy = Join-Path "$lab\media" "$hash.mkv"
            Copy-Item -LiteralPath $source.path -Destination $copy
            if ((Get-FileHash -LiteralPath $copy).Hash -ne $hash) { throw 'Sample copy mismatch.' }
        }
        [pscustomobject]@{ label=$source.label; hash=$hash; deep=[int]$source.deep }
    }
    if ($samples.Count -lt 2 -or ($samples.label | Sort-Object -Unique).Count -ne $samples.Count -or
        ($samples.hash | Sort-Object -Unique).Count -ne $samples.Count) { throw 'Need distinct control clips.' }
    $samples | ConvertTo-Json | Set-Content "$work\samples.json"
    & node "$PSScriptRoot\seek-plan.mjs" $work
    if ($LASTEXITCODE) { throw 'Cannot build seek comparison plan.' }
}
$cfg | ConvertTo-Json -Depth 10 | Set-Content "$lab\lab.local.json"
function New-LabPassword { [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)) }
foreach ($name in 'password','viewer') {
    ConvertFrom-SecureString (ConvertTo-SecureString (New-LabPassword) -AsPlainText -Force) | Set-Content "$lab\$name.dpapi"
}
# Complete first-run provisioning on loopback before allowing the development console.
& node "$work\tools\harness\emby-server.mjs" --initialize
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
Write-Output ('SessionFolder ' + (Split-Path -Leaf $work))
& node "$PSScriptRoot\serve-xbox.mjs" $work
if ($LASTEXITCODE) { throw 'Emby test session failed.' }
