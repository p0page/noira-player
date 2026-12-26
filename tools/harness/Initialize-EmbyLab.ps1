#Requires -Version 7.0
param(
    [Parameter(Mandatory, ParameterSetName='Local')][string]$MediaPath,
    [Parameter(Mandatory, ParameterSetName='Synthetic')][switch]$Synthetic,
    [switch]$AcceptEmbyTerms,
    [string]$Archive,
    [Parameter(ParameterSetName='Local')][ValidateRange(0, 86400)][int]$StartSeconds = 300,
    [Parameter(ParameterSetName='Local')][ValidateRange(8, 3600)][int]$DurationSeconds = 20,
    [ValidateRange(1024, 65534)][int]$Port = 18896
)
$ErrorActionPreference = 'Stop'
if (-not $AcceptEmbyTerms) {
    throw 'Review https://emby.media/terms and https://emby.media/privacy first. If you accept, pass -AcceptEmbyTerms.'
}
$root = (Resolve-Path "$PSScriptRoot\..\..").Path
$lab = Join-Path $root '.private\emby'
$cache = Join-Path $env:LOCALAPPDATA 'NoiraEmbyLab'
$version = '4.10.3.0'
$expected = 'AD7FC42629C9C1D6958F0D42F10AD827B2065B84214CA83B7E52C774E9C3AF83'
$exe = Join-Path $cache "$version\system\EmbyServer.exe"
foreach ($tool in 'node','ffmpeg','ffprobe') { Get-Command $tool | Out-Null }
if (-not $Synthetic) { $inputItem = Get-Item -LiteralPath $MediaPath }
$old = $null
$config = Join-Path $lab 'lab.local.json'
if (Test-Path $config) {
    $old = Get-Content -Raw $config | ConvertFrom-Json
    if ($old.sample -cnotmatch '^[A-F0-9]{64}$') { throw 'Unexpected local sample identity.' }
    if ($PSBoundParameters.ContainsKey('Port') -and $old.port -ne $Port) { throw 'Keep the existing lab port when changing samples.' }
    $Port = $old.port
}
New-Item -ItemType Directory -Force -Path $cache,"$lab\media","$lab\movies","$lab\data\config" | Out-Null
if (-not $Archive) {
    $Archive = Join-Path $cache 'server.7z'
    if (-not (Test-Path -LiteralPath $Archive) -or (Get-FileHash -LiteralPath $Archive).Hash -ne $expected) {
        $url = "https://github.com/MediaBrowser/Emby.Releases/releases/download/$version/embyserver-win-x64-$version.7z"
        try { Invoke-WebRequest -Uri $url -OutFile $Archive }
        catch {
            curl.exe --fail --location --retry 3 --retry-all-errors --output $Archive $url
            if ($LASTEXITCODE) { throw "Download failed. Supply -Archive from $url" }
        }
    }
}
if ((Get-FileHash -LiteralPath $Archive).Hash -ne $expected) { throw 'Unexpected Emby Server archive hash.' }
if (-not (Test-Path -LiteralPath $exe)) {
    $dest = Join-Path $cache $version
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    if (Test-Path "$env:ProgramFiles\7-Zip\7z.exe") {
        & "$env:ProgramFiles\7-Zip\7z.exe" x $Archive "-o$dest" -y | Out-Null
    } else {
        tar.exe -xf $Archive -C $dest
    }
    if ($LASTEXITCODE) { throw 'Extraction failed. Install 7-Zip and retry.' }
}
if ((Get-AuthenticodeSignature -LiteralPath $exe).Status -ne 'Valid') { throw 'Invalid server signature.' }

function New-LocalExcerpt {
    # Pin a stream-copy excerpt, never register the original paths with Emby.
    $candidates = if ($inputItem.PSIsContainer) {
        Get-ChildItem -LiteralPath $inputItem.FullName -Recurse -File |
            Where-Object Extension -In '.mkv','.mp4','.m2ts','.mov' |
            Sort-Object Length -Descending | Select-Object -First 12
    } else { $inputItem }
    $choices = foreach ($file in $candidates) {
        $info = ffprobe -v error -show_entries format=bit_rate,duration -of json $file.FullName 2>$null | ConvertFrom-Json
        if ($LASTEXITCODE -eq 0 -and [double]$info.format.duration -gt ($StartSeconds + $DurationSeconds + 12)) {
            [pscustomobject]@{File=$file.FullName; Rate=[long]$info.format.bit_rate}
        }
    }
    $choice = $choices | Sort-Object Rate -Descending | Select-Object -First 1
    if (-not $choice) { throw 'No sufficiently long source. Specify one file or reduce -StartSeconds.' }
    ffmpeg -v error -nostdin -y -ss $StartSeconds -i $choice.File -t ($DurationSeconds + 12) -map 0:v:0 -map 0:a:0 -map_metadata -1 -map_chapters -1 -c copy -fflags +bitexact $temp
    if ($LASTEXITCODE) { throw 'Could not remux excerpt with video and audio.' }
    return $choice
}
$temp = Join-Path $lab 'excerpt.mkv'
if ($Synthetic) {
    $profiles = node "$PSScriptRoot\mkv-recovery.mjs" --generate $temp | ConvertFrom-Json
    if ($LASTEXITCODE -or $profiles.Count -ne 3) { throw 'Synthetic MKV generation failed.' }
    $DurationSeconds = 8
    $StartSeconds = 0
    $choice = @{File=$null; Rate=40000000}
} else {
    $choice = New-LocalExcerpt
}
$hash = (Get-FileHash -LiteralPath $temp).Hash
Move-Item -LiteralPath $temp -Destination "$lab\media\$hash.mkv" -Force
$secret = "$lab\password.dpapi"
if (-not (Test-Path $secret)) {
    $password = [Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
    ConvertFrom-SecureString (ConvertTo-SecureString $password -AsPlainText -Force) | Set-Content $secret
}
$settings = @{
    version=$version; port=$Port; sample=$hash; durationSeconds=$DurationSeconds
    source=$choice.File; startSeconds=$StartSeconds
    profiles=@(
        @{name='paced'; mbps=60; latencyMs=30}
        @{name='jitter'; mbps=60; latencyMs=30; expect='continuous'; events=@(@{atMs=2000; pauseMs=250},@{atMs=3000; pauseMs=500})}
        @{name='dip'; mbps=60; latencyMs=30; events=@(@{atMs=2000; mbps=8},@{atMs=5000; mbps=60})}
        @{name='blackout'; mbps=60; latencyMs=30; events=@(@{atMs=2000; pauseMs=4500})}
        @{name='disconnect'; mbps=60; latencyMs=30; events=@(@{atMs=3000; disconnect=$true})}
    )
}
if ($Synthetic) { $settings.profiles = $profiles }
if ($old) {
    # Never apply a byte cut from a different mux to the new sample.
    Copy-Item -LiteralPath $config -Destination (Join-Path $lab ($old.sample + '.local.json')) -Force
    $prior = Join-Path $lab "$hash.local.json"
    if (Test-Path $prior) { $settings.profiles = (Get-Content -Raw $prior | ConvertFrom-Json).profiles }
    elseif (-not $Synthetic -and $old.source) {
        $compatible = @($old.profiles | Where-Object { -not $_.events.atByte })
        if ($compatible.Count) { $settings.profiles = $compatible }
    }
}
$settings | ConvertTo-Json -Depth 8 | Set-Content $config
Write-Host "Pinned $DurationSeconds s, source average $([math]::Round($choice.Rate / 1e6, 1)) Mbps. Checking isolated server..."
node "$PSScriptRoot\emby-server.mjs" --initialize
if ($LASTEXITCODE) { throw 'Emby Lab setup failed.' }
Copy-Item -LiteralPath $config -Destination (Join-Path $lab "$hash.local.json") -Force
Write-Host "Replay with node tools/harness/run.mjs --emby-lab --lab-sample=$hash"
