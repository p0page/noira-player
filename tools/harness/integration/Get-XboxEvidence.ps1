#Requires -Version 7.0
# Assisted, read-only evidence. The portal does not attest the installed bytes or user actions.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ipaddress]$Console,
    [Parameter(Mandatory)][pscredential]$Credential,
    [Parameter(Mandatory)][string]$LayoutDirectory,
    [Parameter(Mandatory)][DateTimeOffset]$Since,
    [switch]$TrustDevelopmentConsole
)
$ErrorActionPreference = 'Stop'
$report = [ordered]@{
    platform='xbox'; input='assisted'; status='unverified'; reason='candidate-manifest'
    packageIdentityMatched=$false; binaryVerified=$false; external=$false; counts=$null
}
function Get-PortalData([string]$Path) {
    $response = Invoke-WebRequest -Uri "https://$($Console):11443$Path" -Method Get -Headers $auth -TimeoutSec 30 -MaximumRedirection 0 -SkipCertificateCheck:$TrustDevelopmentConsole -Verbose:$false -Debug:$false
    if ($response.StatusCode -ne 200) { throw 'Portal unavailable' }
    if ($response.Content -is [byte[]]) { return [Text.Encoding]::UTF8.GetString($response.Content) }
    return [string]$response.Content
}
function Get-PublisherId([string]$Publisher) {
    # Windows package publisher IDs encode the first 64 bits plus one trailing zero.
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $digest = $sha.ComputeHash([Text.Encoding]::Unicode.GetBytes($Publisher)) }
    finally { $sha.Dispose() }
    $bits = -join ($digest[0..7] | ForEach-Object { [Convert]::ToString($_,2).PadLeft(8,'0') })
    $bits += '0'
    -join (0..12 | ForEach-Object { '0123456789abcdefghjkmnpqrstvwxyz'[[Convert]::ToInt32($bits.Substring(5*$_,5),2)] })
}
try {
    . "$PSScriptRoot/../../StoreIdentity.ps1"
    $manifest = Join-Path $LayoutDirectory 'AppxManifest.xml'
    [xml]$document = Get-Content -LiteralPath $manifest -Raw -Encoding UTF8
    Assert-NoiraCandidateManifest $document $null
    $id = $document.Package.Identity
    if ($id.Name -cnotmatch '^[A-Za-z0-9.-]{3,50}$' -or $id.Name -match '^Noira\.(Xbox)?Integration$' -or
        $id.Publisher -notmatch '^CN=.+' -or $id.Version -notmatch '^\d+\.\d+\.\d+\.\d+$') { throw 'Invalid manifest' }
    $report.manifestSha256 = (Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash
    $report.version = $id.Version
    $fullName = "$($id.Name)_$($id.Version)_x64__$(Get-PublisherId $id.Publisher)"
    $report.reason = 'invalid-console-or-window'
    if ($Console.ToString() -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)' -or $Since -ge [DateTimeOffset]::UtcNow) { throw 'Invalid parameters' }
    $auth = @{ Authorization = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(
        $Credential.UserName + ':' + $Credential.GetNetworkCredential().Password)) }
    $report.reason = 'package-inventory-unavailable'
    $inventory = Get-PortalData '/api/app/packagemanager/packages' | ConvertFrom-Json
    $matchesFound = @($inventory.InstalledPackages | Where-Object { $_.RegisteredUsers.Count -gt 0 -and $_.PackageFullName -ceq $fullName })
    $report.reason = 'candidate-package-not-confirmed'
    if ($matchesFound.Count -ne 1) { throw 'Package missing' }
    $report.packageIdentityMatched = $true
    $report.reason = 'localstate-unavailable'
    $path = "knownfolderid=LocalAppData&packagefullname=$([Uri]::EscapeDataString($fullName))&path=%5CLocalState"
    $files = Get-PortalData "/api/filesystem/apps/files?$path" | ConvertFrom-Json
    $entries = @($files.Items | Where-Object { $_.Name -cmatch '^diagnostics-[1-9][0-9]{0,9}\.log\z' })
    $report.reason = 'log-missing-or-ambiguous'
    if (!$entries.Count -or $entries.Count -gt 3) { throw 'Unexpected log inventory' }
    $fresh = @()
    foreach ($entry in $entries) {
        $report.reason = 'diagnostics-incomplete'
        $data = Get-PortalData "/api/filesystem/apps/file?$path&filename=$($entry.Name)"
        if ($data.Length -gt 2200000 -or !$data.EndsWith([char]10)) { throw 'Invalid log size' }
        # Only the filename, time bound and candidate version are command arguments.
        $parsed = $data | & node "$PSScriptRoot/summarize-xbox.mjs" $entry.Name $id.Version $Since.ToUnixTimeMilliseconds() 2>$null
        if ($LASTEXITCODE -or !$parsed) { throw 'Invalid log' }
        $summary = $parsed | ConvertFrom-Json
        if (!$summary.stale) { $fresh += $summary }
    }
    $report.reason = 'no-unique-fresh-launch'
    if ($fresh.Count -ne 1 -or !$fresh[0].counts.launch) { throw 'Fresh launch required' }
    $report.counts = $fresh[0].counts
    $report.reason = 'assisted-no-input-or-external-verification'
} catch {
    # Transport exceptions may include response bodies. Only return the current stage.
}
$report | ConvertTo-Json -Depth 4 -Compress
exit 2
