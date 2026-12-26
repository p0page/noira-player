$ErrorActionPreference = 'Stop'

$scriptPath = Join-Path $PSScriptRoot 'Test-NoiraHybridTransport.ps1'
if (-not (Test-Path -LiteralPath $scriptPath)) {
    throw 'Hybrid transport probe script is missing.'
}

. $scriptPath -LoadFunctionsOnly

$probeSource = Get-Content -LiteralPath $scriptPath -Raw
if ($probeSource -match '(\$env:|Get-Credential|UseDefaultCredentials|AuthenticateByName|HttpMethod\]::Post)') {
    throw 'The anonymous probe must not authenticate, change the login environment or post data.'
}
foreach ($name in 'Credential','UserName','Password','SampleCount') {
    if ((Get-Command $scriptPath).Parameters.ContainsKey($name)) { throw 'Unexpected probe option.' }
}

$corsSupported = Test-CorsCapability `
    -Origin 'https://app.example' `
    -GetStatus 200 `
    -GetAllowOrigin 'https://app.example' `
    -OptionsStatus 204 `
    -OptionsAllowOrigin 'https://app.example' `
    -OptionsAllowMethods 'GET, OPTIONS' `
    -OptionsAllowHeaders 'Authorization, X-Emby-Token'
if (-not $corsSupported) {
    throw 'Expected complete CORS headers to permit direct access.'
}

$corsRejected = Test-CorsCapability `
    -Origin 'https://app.example' `
    -GetStatus 200 `
    -GetAllowOrigin '' `
    -OptionsStatus 404 `
    -OptionsAllowOrigin '' `
    -OptionsAllowMethods '' `
    -OptionsAllowHeaders ''
if ($corsRejected) {
    throw 'Expected missing CORS headers and a failed preflight to reject direct access.'
}

foreach ($address in @('https://viewer:secret@example.invalid','https://example.invalid/?api_key=secret',
        'https://example.invalid/#secret','')) {
    $rejected = $false
    try { & $scriptPath -ServerUrl $address }
    catch {
        $rejected = $_.Exception.Message -in @('A valid absolute server URL is required.',
            'Expected an anonymous server address without credentials, query or fragment.')
    }
    if (!$rejected) { throw 'The probe must reject invalid or private addresses before network access.' }
}

$httpRejected = $false
try {
    & $scriptPath -ServerUrl 'http://example.invalid'
}
catch {
    $httpRejected = $_.Exception.Message -eq 'Hybrid transport probes require an HTTPS server URL.'
}

if (-not $httpRejected) {
    throw 'Expected insecure server URLs to be rejected before network access.'
}

$probe = New-SanitizedProbeResult -CorsResults @(
    [pscustomobject]@{ originKind = 'packaged'; getStatus = 200; preflightStatus = 404; supported = $false }
)
$json = $probe | ConvertTo-Json -Depth 8
$allowedTopLevel = @('schemaVersion', 'cors', 'benchmark')
$unexpectedTopLevel = @($probe.psobject.Properties.Name | Where-Object { $_ -notin $allowedTopLevel })
if ($unexpectedTopLevel.Count -ne 0) {
    throw ('Probe output contains unexpected top-level fields: ' + ($unexpectedTopLevel -join ', '))
}

if ($null -ne $probe.benchmark -or $probe.cors.Count -ne 1) {
    throw 'Only anonymous CORS evidence belongs in this report.'
}

foreach ($forbiddenName in @('serverUrl', 'username', 'password', 'accessToken', 'userId', 'itemId', 'responseBody', 'requestUrl')) {
    if ($json -match ('"' + [regex]::Escape($forbiddenName) + '"')) {
        throw ('Probe output contains forbidden identity field: ' + $forbiddenName)
    }
}

Write-Output 'noira hybrid transport probe tests ok'
