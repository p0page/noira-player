#Requires -Version 7.0
# Run only after checking the address on the development console itself.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Console,
    [ValidateRange(1,65535)][int]$Port = 11443,
    [pscredential]$Credential,
    [switch]$TrustDevelopmentConsole
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/XboxPortal.ps1"
if (!$IsWindows) { throw 'Windows user protection required.' }
Assert-NoiraXboxEndpoint $Console $Port
$path = Get-NoiraXboxSettingsPath
Initialize-NoiraPortalClient
try { $pin = [NoiraQa.Portal]::Fingerprint($Console, $Port) }
catch { throw 'Check that Device Portal is enabled and reachable.' }
if (!$TrustDevelopmentConsole) {
    Write-Host "Device Portal certificate SHA-256 $pin"
    if ((Read-Host 'Verify the console address and fingerprint. Type YES to pair') -cne 'YES') { return }
}
if (!$Credential) { $Credential = Get-Credential -Message 'Xbox Device Portal' }
if (!$Credential -or !$Credential.UserName -or !$Credential.Password.Length -or $Credential.UserName.Contains(':')) {
    throw 'Device Portal credentials are required.'
}
$connection = [pscustomobject]@{Address=$Console;Port=$Port;Pin=$pin;Credential=$Credential}
$inventory = Get-NoiraXboxPortalData $connection '/api/app/packagemanager/packages'
try {
    $packages = $inventory | ConvertFrom-Json -ErrorAction Stop
    if ($null -eq $packages.InstalledPackages) { throw 'No inventory' }
} catch { throw 'Unexpected portal response. Settings unchanged.' }
# Bind the endpoint, account and pinned certificate together under CurrentUser.
$settings = @{address=$Console;port=$Port;username=$Credential.UserName;pin=$pin;
    password=($Credential.Password | ConvertFrom-SecureString)} | ConvertTo-Json -Compress
$encrypted = ConvertTo-SecureString $settings -AsPlainText -Force | ConvertFrom-SecureString
$record = @{version=1;protectedSettings=$encrypted} | ConvertTo-Json -Compress
$null = [IO.Directory]::CreateDirectory((Split-Path $path -Parent))
$temp = "$path.$([guid]::NewGuid().ToString('N')).tmp"
try {
    [IO.File]::WriteAllText($temp,$record)
    [IO.File]::Move($temp,$path,$true)
} finally {
    if (Test-Path -LiteralPath $temp) { Remove-Item -LiteralPath $temp }
}
Write-Host 'Xbox Device Portal verified. Private settings saved for this Windows user.'
