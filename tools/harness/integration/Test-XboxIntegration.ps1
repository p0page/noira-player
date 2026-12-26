#Requires -Version 7.0
param(
    [Parameter(Mandatory)][ipaddress]$Console,
    [Parameter(Mandatory)][ipaddress]$HostIp,
    [Parameter(Mandatory)][pscredential]$Credential,
    [Parameter(Mandatory)][ValidatePattern('^xbox-[a-f0-9]{32}$')][string]$SessionFolder,
    [Parameter(Mandatory)][ValidateRange(1,65535)][int]$Revision,
    [string]$SeekReference,
    [ValidatePattern('^[a-z0-9-]{1,32}$')][string]$SeekSample,
    [switch]$SeekProbe,
    [switch]$ExpectDisabled, [switch]$TrustDevelopmentConsole
)
$ErrorActionPreference = 'Stop'
$base = "https://${Console}:11443"
$s = [Microsoft.PowerShell.Commands.WebRequestSession]::new()
$auth = @{Authorization=('Basic '+[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(
    $Credential.UserName + ':' + $Credential.GetNetworkCredential().Password)))}
function Invoke-ConsoleApi([string]$path,[string]$method='GET',[hashtable]$other=@{}){
 $o=@{Uri="$base$path";WebSession=$s;Headers=$auth;SkipCertificateCheck=$TrustDevelopmentConsole.IsPresent;Method=$method;TimeoutSec=150;MaximumRedirection=0}
 if($method -ne 'GET'){
  if(!$s.Cookies.GetCookies($base)['CSRF-Token']){$null=Invoke-ConsoleApi '/'}
  $auth['X-CSRF-Token']=$s.Cookies.GetCookies($base)['CSRF-Token'].Value
 }
 Invoke-WebRequest @o @other
}
function ConvertTo-Query([string]$t){[Uri]::EscapeDataString($t)}
function ConvertTo-PackageQuery([string]$t){ConvertTo-Query ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($t)))}
function Get-ConsolePackages {((Invoke-ConsoleApi '/api/app/packagemanager/packages').Content|ConvertFrom-Json).InstalledPackages}

$dir=(Resolve-Path "$PSScriptRoot/../../../.private/integration").Path
function Get-IntegrationPackage {
    Get-ConsolePackages | Where-Object { $_.RegisteredUsers.Count -gt 0 -and $_.PackageFullName -like 'Noira.XboxIntegration_*_x64__3dy9yexy5b9gr' }
}
function New-ConsoleForm([string]$name,[byte[]]$data){
 $b="----------------"+[guid]::NewGuid().ToString('N')
 $body=[IO.MemoryStream]::new()
 $body.Write([Text.Encoding]::ASCII.GetBytes("--$b`r`nContent-Disposition: form-data; name=`"$name`"; filename=`"$name`"`r`nContent-Type: application/octet-stream`r`n`r`n"))
 $body.Write($data)
 $body.Write([Text.Encoding]::ASCII.GetBytes("`r`n--$b--`r`n"))
 @{Body=$body.ToArray();ContentType="multipart/form-data; boundary=$b"}
}
function Install-Integration([int]$n){
 $file=Get-Item "$dir/console-$n.appx"
 $r=Invoke-ConsoleApi "/api/app/packagemanager/package?package=$($file.Name)" POST (New-ConsoleForm $file.Name ([IO.File]::ReadAllBytes($file.FullName)))
 $r.StatusCode
 for($i=0;$i -lt 45;$i++){
  Start-Sleep -Seconds 1
  $state=Invoke-ConsoleApi '/api/app/packagemanager/state'
  if ($state.StatusCode -ne 204){$state.Content;break}
 }
 # Device Portal can list the previous deployment during registration.
 for ($i=0; $i -lt 100; $i++) {
     $pkg=Get-IntegrationPackage
     if (@($pkg).Count -eq 1 -and $pkg.PackageFullName -like "Noira.XboxIntegration_1.0.0.$($n)_x64__*") { break }
     Start-Sleep -Seconds 1
 }
 $pkg.PackageFullName
 if(@($pkg).Count -ne 1 -or $pkg.PackageFullName -notlike "Noira.XboxIntegration_1.0.0.$($n)_x64__*"){throw 'Unexpected identity'}
}

$work = (Get-Item -LiteralPath (Join-Path $dir $SessionFolder)).FullName
$cfg = Get-Content "$work/.private/emby/lab.local.json" -Raw | ConvertFrom-Json
function Get-XboxPath($pkg){ "knownfolderid=LocalAppData&packagefullname=$($pkg.PackageFullName)&path=%5CLocalState" }
function Start-Integration([string]$id,[long]$ticks=0){
 $pkg=Get-IntegrationPackage
 $sel=Get-Content "$work/${prefixName}selection.json" -Raw|ConvertFrom-Json
 if ($ticks){$sel|Add-Member -NotePropertyName lastTestTicks -NotePropertyValue $ticks}
 $secret=Get-Content "$work/.private/emby/viewer.dpapi" -Raw
 $pass=[Net.NetworkCredential]::new('',(ConvertTo-SecureString $secret.Trim())).Password
 $json=@{run=$id;address=$hostIp.ToString();port=$cfg.port;selection=$sel;password=$pass}|ConvertTo-Json -Compress
 $path=Get-XboxPath $pkg
 $upload=Invoke-ConsoleApi "/api/filesystem/apps/file?$path&filename=integration.json" POST (New-ConsoleForm 'integration.json' ([Text.Encoding]::UTF8.GetBytes($json)))
 $upload.StatusCode
 $items=((Invoke-ConsoleApi "/api/filesystem/apps/files?$path").Content|ConvertFrom-Json).Items
 if(!($items.Name -contains 'integration.json')){throw 'missing launch file'}
 (Invoke-ConsoleApi "/api/taskmanager/app?appid=$(ConvertTo-PackageQuery $pkg.PackageRelativeId)" POST).StatusCode
}
function Read-Integration([string]$id){
 $pkg=Get-IntegrationPackage
 $path=Get-XboxPath $pkg
 $file="fixture-$id.log"
 $log=Invoke-ConsoleApi "/api/filesystem/apps/file?$path&filename=$file" GET @{SkipHttpErrorCheck=$true}
 if($log.StatusCode -ne 200){return}
 $txt=if($log.Content -is [byte[]]){[Text.Encoding]::UTF8.GetString($log.Content)}else{$log.Content}
 $txt|Set-Content "$dir/$file"
 $txt.Trim()
}
function Stop-Integration{
 $pkg=Get-IntegrationPackage
 if($pkg.PackageFullName -notlike 'Noira.XboxIntegration_*'){throw 'Not running our test app'}
 (Invoke-ConsoleApi "/api/taskmanager/app?package=$(ConvertTo-PackageQuery $pkg.PackageFullName)&forcestop=true" DELETE @{SkipHttpErrorCheck=$true}).StatusCode
}


[xml]$network = Get-Content "$work/.private/emby/data/config/system.xml" -Raw
if ($network.ServerConfiguration.LocalNetworkSubnets.string -notcontains "$Console/32" -or
    $network.ServerConfiguration.LocalNetworkAddresses.string -notcontains $HostIp.ToString()) {
    throw 'Console or server address does not match the isolated Emby session.'
}
if (!$SeekSample -and ($cfg.category -cnotin 'dv','sdr','hdr' -or ($ExpectDisabled -and $cfg.category -cne 'dv'))) {
    throw 'Choose a valid video category. Only pure DV5 has a disabled rejection test.'
}
if ($SeekSample -and $ExpectDisabled) {
    $entry = @(Get-Content "$work/plans.json" -Raw | ConvertFrom-Json | Where-Object label -eq $SeekSample)
    if ($entry.Count -ne 1 -or $entry[0].profile -eq 5) {
        throw 'Use the disabled rejection test without -SeekSample for pure DV5.'
    }
}
$prefixName = if ($SeekSample) { "$SeekSample." } else { "" }
if (!(Test-Path "$work/${prefixName}selection.json") -or (Test-Path "$work/stop")) { throw 'Start the Xbox Emby session first.' }
$buildMode = if ($ExpectDisabled) { 'Default' } else { 'Dv5' }
& "$PSScriptRoot\Test-BuildIsolation.ps1" -LayoutDirectory "$dir/console-$Revision" -Mode $buildMode -XboxIntegration -SeekProbe:$SeekProbe
$pkg = Get-IntegrationPackage
if (!$pkg -or $pkg.PackageFullName -notlike "Noira.XboxIntegration_1.0.0.$($Revision)_*") {
    Install-Integration $Revision
    $pkg = Get-IntegrationPackage
}
$path = Get-XboxPath $pkg
$items = ((Invoke-ConsoleApi "/api/filesystem/apps/files?$path").Content | ConvertFrom-Json).Items
if (!$items) {
    # First activation creates the per-user LocalState directory on the console.
    $null = Invoke-ConsoleApi "/api/taskmanager/app?appid=$(ConvertTo-PackageQuery $pkg.PackageRelativeId)" POST
    Start-Sleep -Seconds 5
    Stop-Integration
    Start-Sleep -Seconds 1
}
$receipt = "$work/${prefixName}last-stop.txt"
$ticks = if (Test-Path $receipt) { [long](Get-Content $receipt -Raw) } else { 0 }
$id = [guid]::NewGuid().ToString('N')
Write-Output "Attempt $id"
$mode = if ($ExpectDisabled) {'disabled'} else {'enabled'}
try {
    if ($SeekProbe) {
        $null = Invoke-ConsoleApi "/api/filesystem/apps/file?$path&filename=seek-stages.log" DELETE @{SkipHttpErrorCheck=$true}
    }
    Start-Integration $id $ticks
    $receiptDeadline = $null
    for ($i=0; $i -lt 50; $i++) {
        Start-Sleep -Seconds 4
        $trace = Read-Integration $id
        if ($trace -and $i -gt 2 -and $trace -eq $previousTrace -and
            $trace -notmatch '(?m)^\d+ returned\r?$') {
            $processes = (Invoke-ConsoleApi '/api/resourcemanager/processes').Content | ConvertFrom-Json
            if ($processes.Processes.Count -and !($processes.Processes.ImageName -like '*NoiraPlayer*')) { break }
        }
        $previousTrace = $trace
        if (!$trace -and $i -ge 5) { throw 'No cold start receipt.' }
        if ($trace -match ' ([\w-]+-failed|missing-control|system-suspending)\b') { break }
        if ($trace -match '(?m)^\d+ returned\r?$') {
            if ($SeekSample -or ($trace -match '(?m)^\d+ stop-report accepted play\r?$' -and
                $trace -match '(?m)^\d+ stop-report accepted replay\r?$')) { break }
            $receiptDeadline ??= $i + 2
            if ($i -ge $receiptDeadline) { break }
        }
    }
    if (!$trace) { throw 'Missing trace.' }
    $file = "$dir/fixture-$id.log"
    if ($SeekProbe -and $trace -match ' seek-result ') {
        $null = Invoke-ConsoleApi "/api/filesystem/apps/file?$path&filename=seek-stages.log" GET @{OutFile="$dir/stages-$id.log"}
    }
    if ($SeekSample) {
        $verify = @("$work/plans.json", $SeekSample, $file)
        if ($SeekReference) { $verify += $SeekReference }
        if ($SeekProbe) { $verify += "--stages=$dir/stages-$id.log" }
        & node "$PSScriptRoot/../seek/check-seeks.mjs" @verify
        if ($LASTEXITCODE) { throw 'Incomplete seek comparison.' }
        $clock = Get-Content $file | Where-Object { $_ -match ' seek-result ' } | Select-Object -Last 1
        if ($clock -match ' audio=(\d+)') { $Matches[1] | Set-Content $receipt }
        return
    }
    & node "$PSScriptRoot/check-console.mjs" $file $mode $cfg.category
    if ($LASTEXITCODE) { throw 'Xbox integration check failed.' }
    if (!$ExpectDisabled) {
        $clock = Get-Content $file | Where-Object { $_ -match ' replay-clock ' } | Select-Object -Last 1
        $clock.Split(' ')[3] | Set-Content $receipt
    }
} finally {
    Stop-Integration
    $null = Invoke-ConsoleApi "/api/filesystem/apps/file?$path&filename=integration.json" DELETE @{SkipHttpErrorCheck=$true}
}
