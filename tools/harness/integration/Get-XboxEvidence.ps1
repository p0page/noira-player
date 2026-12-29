#Requires -Version 7.0
# Assisted, read-only evidence. The portal does not attest the installed bytes or user actions.
[CmdletBinding()]
param(
    [ipaddress]$Console,
    [pscredential]$Credential,
    [Parameter(Mandatory)][string]$LayoutDirectory,
    [Parameter(Mandatory)][DateTimeOffset]$Since,
    [switch]$TrustDevelopmentConsole,
    [ValidateRange(1,65535)][int]$Port = 11443,
    [switch]$IncludeSync
)
$ErrorActionPreference = 'Stop'
$report = [ordered]@{
    platform='xbox'; input='assisted'; status='unverified'; reason='candidate-manifest'
    packageIdentityMatched=$false; binaryVerified=$false; external=$false; counts=$null
}
function Get-PortalData([string]$Path) {
    if ($paired) { return Get-NoiraXboxPortalData $paired $Path }
    $response = Invoke-WebRequest -Uri "https://$($Console):$Port$Path" -Method Get -Headers $auth -TimeoutSec 30 -MaximumRedirection 0 -SkipCertificateCheck:$TrustDevelopmentConsole -Verbose:$false -Debug:$false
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
    if ($Since -ge [DateTimeOffset]::UtcNow) { throw 'Invalid window' }
    . "$PSScriptRoot/XboxPortal.ps1"
    $paired = $null
    if ($PSBoundParameters.ContainsKey('Console') -or $PSBoundParameters.ContainsKey('Credential') -or
        $PSBoundParameters.ContainsKey('Port') -or $TrustDevelopmentConsole) {
        # Do not combine an explicit endpoint or a TLS override with a saved login.
        if (!$Console -or !$Credential) { throw 'Supply both console and credential' }
        Assert-NoiraXboxEndpoint $Console.ToString() $Port
        $auth = @{ Authorization = 'Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes(
            $Credential.UserName + ':' + $Credential.GetNetworkCredential().Password)) }
    } else {
        $report.reason = 'xbox-settings-unavailable'
        $paired = Read-NoiraXboxConnection
    }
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
    $schema = Get-Content -LiteralPath "$PSScriptRoot/../../../contracts/playback-diagnostics.json" -Raw | ConvertFrom-Json
    foreach ($entry in $entries) {
        $report.reason = 'diagnostics-incomplete'
        $data = Get-PortalData "/api/filesystem/apps/file?$path&filename=$($entry.Name)"
        if ([Text.Encoding]::UTF8.GetByteCount($data) -gt $schema.maxFileBytes -or !$data.EndsWith([char]10)) { throw 'Invalid log size' }
        # Only the filename, time bound and candidate version are command arguments.
        $mode = if ($IncludeSync) { 'sync' } else { 'counts' }
        $parsed = $data | & node "$PSScriptRoot/summarize-xbox.mjs" $entry.Name $id.Version $Since.ToUnixTimeMilliseconds() $mode 2>$null
        if ($LASTEXITCODE -or !$parsed) { throw 'Invalid log' }
        $summary = $parsed | ConvertFrom-Json
        if (!$summary.stale) { $fresh += $summary }
    }
    $report.reason = 'no-unique-fresh-launch'
    if ($fresh.Count -ne 1 -or !$fresh[0].counts.launch) { throw 'Fresh launch required' }
    $report.counts = $fresh[0].counts
    if ($IncludeSync) {
        $report.sync = $fresh[0].sync
        $report.transitions = $fresh[0].transitions
    }
    $report.reason = 'assisted-no-input-or-external-verification'
} catch {
    # Transport exceptions may include response bodies. Only return the current stage.
}
# A display epoch can contain independent audio-estimate windows, each
# with its own signed sustained offsets. Preserve those objects on export.
$report | ConvertTo-Json -Depth 12 -Compress
exit 2
