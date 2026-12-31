function Resolve-SeekPacketCacheEnabled {
    param([System.Collections.IDictionary]$Options)

    $enabled = -not $Options.ContainsKey('EnableSeekPacketCache') -or $Options['EnableSeekPacketCache']
    if ($Options['DisableSeekPacketCache']) {
        if ($Options['EnableSeekPacketCache']) {
            throw 'Conflicting seek cache switches.'
        }
        $enabled = $false
    }
    if (-not $enabled -and ($Options['SeekCacheMiB'] -or $Options['SeekCacheSeconds'])) {
        throw 'Cannot set a budget for a disabled seek cache.'
    }
    return $enabled
}

function Get-PlaybackQualitySourceFingerprint {
    param([AllowEmptyString()][string]$Locator)

    $sha256 = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($(if ($null -eq $Locator) { '' } else { $Locator }))
        $hash = $sha256.ComputeHash($bytes)
        return 'sha256:' + ([System.BitConverter]::ToString($hash).Replace('-', '').ToLowerInvariant())
    }
    finally {
        $sha256.Dispose()
    }
}

function Get-PlaybackQualityReportPath {
    param(
        [Parameter(Mandatory = $true)][string]$ReportsDir,
        [Parameter(Mandatory = $true)][string]$CaseId
    )

    return Join-Path $ReportsDir (
        $CaseId.Replace('/', [System.IO.Path]::DirectorySeparatorChar) + '.json')
}

# The headless helper receives its media locator as a process argument. Only
# anonymous direct links and local files may cross that boundary. Logical
# manifest identifiers need an explicit runtime mapping before playback.
function Test-PlaybackQualitySource {
    param([object]$Value, [switch]$AllowLocator)
    $uri = $null
    if ($Value -isnot [string] -or $Value -match '[?#\x00-\x1f\\]' -or
        $Value -notmatch '^[a-z-]+://' -or
        -not [Uri]::TryCreate($Value, [UriKind]::Absolute, [ref]$uri) -or
        $uri.UserInfo -or $uri.Query -or $uri.Fragment) {
        return $false
    }
    if ($uri.IsFile) { return !$uri.IsUnc -and !$uri.Host -and $Value.StartsWith('file:///') }
    if (!$uri.Host -or $Value -match '^[a-z-]+://[^/]*@') { return $false }
    return $uri.Scheme -in 'http','https' -or ($AllowLocator -and $uri.Scheme -in 'emby','local-fault')
}

function Invoke-NativeHeadlessHarnessCase {
    param(
        [Parameter(Mandatory = $true)][string]$CaseId,
        [Parameter(Mandatory = $true)][string]$StreamUrl,
        [Parameter(Mandatory = $true)][string]$SourceLocatorHash,
        [Parameter(Mandatory = $true)][string]$ReportsDir,
        [Parameter(Mandatory = $true)][string]$NativeHelperExe,
        [Parameter(Mandatory = $true)][string]$HeadlessProjectPath,
        [Parameter(Mandatory = $true)][string]$ReferenceCaseBase64,
        [string]$AttemptId = '',
        [string]$HarnessScriptPath = '',
        [int]$DurationSeconds = 10,
        [long]$StartPositionTicks = 0,
        [AllowNull()][object]$SeekTargetPositionTicks = $null,
        [int]$PauseSeconds = 0,
        [ValidateSet('playback', 'timeline', 'audio-switch', 'subtitle-switch', 'pause-resume', 'end-of-stream')]
        [string]$Scenario = 'playback',
        [int]$TimeoutSeconds = 60,
        [bool]$ForceSdrOutput = $false,
        [bool]$EnableSeekPacketCache = $true,
        [int]$SeekCacheMiB,
        [int]$SeekCacheSeconds
    )

    if (!(Test-PlaybackQualitySource $StreamUrl)) { throw 'An anonymous direct media source is required.' }
    $harnessArguments = @(
        '--case-id', $CaseId,
        '--stream-url', $StreamUrl,
        '--source-locator-hash', $SourceLocatorHash,
        '--reference-case-base64', $ReferenceCaseBase64,
        '--duration-seconds', ([string]$DurationSeconds),
        '--start-position-ticks', ([string]$StartPositionTicks),
        '--scenario', $Scenario,
        '--timeout-seconds', ([string]$TimeoutSeconds),
        '--reports-dir', $ReportsDir,
        '--native-helper-exe', $NativeHelperExe
    )
    if ($null -ne $SeekTargetPositionTicks) {
        $harnessArguments += @(
            '--seek-target-position-ticks',
            ([string][long]$SeekTargetPositionTicks))
    }
    if (-not [string]::IsNullOrWhiteSpace($AttemptId)) {
        $harnessArguments += @('--attempt-id', $AttemptId)
    }
    if ($ForceSdrOutput) {
        $harnessArguments += '--force-sdr-output'
    }
    if ($EnableSeekPacketCache) {
        $harnessArguments += '--enable-seek-packet-cache'
    } else {
        $harnessArguments += '--disable-seek-packet-cache'
    }
    if ($SeekCacheMiB) { $harnessArguments += @('--seek-cache-mib', [string]$SeekCacheMiB) }
    if ($SeekCacheSeconds) { $harnessArguments += @('--seek-cache-seconds', [string]$SeekCacheSeconds) }
    if ($PauseSeconds -gt 0) {
        $harnessArguments += @('--pause-seconds', ([string]$PauseSeconds))
    }

    if (-not [string]::IsNullOrWhiteSpace($HarnessScriptPath)) {
        $commandOutput = @(& powershell -NoProfile -ExecutionPolicy Bypass -File $HarnessScriptPath @harnessArguments)
        $exitCode = $LASTEXITCODE
        $commandOutput | ForEach-Object { Write-Host $_ }
        return [int]$exitCode
    }

    $commandOutput = @(& dotnet run --project $HeadlessProjectPath --no-restore -- @harnessArguments)
    $exitCode = $LASTEXITCODE
    $commandOutput | ForEach-Object { Write-Host $_ }
    return [int]$exitCode
}

function Write-PlaybackQualitySourceResolutionError {
    param(
        [Parameter(Mandatory = $true)][string]$CaseId,
        [Parameter(Mandatory = $true)][string]$SourceLocatorHash,
        [Parameter(Mandatory = $true)][string]$ReportsDir,
        [Parameter(Mandatory = $true)][string]$ErrorCode,
        [ValidateSet('playback', 'timeline', 'audio-switch', 'subtitle-switch', 'pause-resume', 'end-of-stream')]
        [string]$Scenario = 'playback',
        [Parameter(Mandatory = $true)][string]$ErrorWriterProjectPath
    )

    $output = @(& dotnet run --project $ErrorWriterProjectPath --no-restore -- `
        write-source-resolution-error `
        --case-id $CaseId `
        --source-locator-hash $SourceLocatorHash `
        --reports-dir $ReportsDir `
        --error-code $ErrorCode `
        --scenario $Scenario)
    $exitCode = $LASTEXITCODE
    $output | ForEach-Object { Write-Host $_ }
    return [int]$exitCode
}

Export-ModuleMember -Function `
    Resolve-SeekPacketCacheEnabled, `
    Get-PlaybackQualitySourceFingerprint, `
    Get-PlaybackQualityReportPath, `
    Invoke-NativeHeadlessHarnessCase, `
    Test-PlaybackQualitySource, `
    Write-PlaybackQualitySourceResolutionError
