# Anonymous CORS diagnostics only. The test harness owns authenticated QA.
[CmdletBinding()]
param(
    [string]$ServerUrl = '',
    [string]$OutputPath = '',
    [switch]$AllowHttp,
    [switch]$LoadFunctionsOnly
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http

function Test-CorsCapability {
    param(
        [string]$Origin,
        [int]$GetStatus,
        [string]$GetAllowOrigin,
        [int]$OptionsStatus,
        [string]$OptionsAllowOrigin,
        [string]$OptionsAllowMethods,
        [string]$OptionsAllowHeaders
    )

    $getOriginAllowed = $GetAllowOrigin -eq '*' -or
        [string]::Equals($GetAllowOrigin, $Origin, [System.StringComparison]::OrdinalIgnoreCase)
    $optionsOriginAllowed = $OptionsAllowOrigin -eq '*' -or
        [string]::Equals($OptionsAllowOrigin, $Origin, [System.StringComparison]::OrdinalIgnoreCase)
    $methods = @(($OptionsAllowMethods -split ',') | ForEach-Object { $_.Trim().ToLowerInvariant() })
    $headers = @(($OptionsAllowHeaders -split ',') | ForEach-Object { $_.Trim().ToLowerInvariant() })

    return $GetStatus -ge 200 -and $GetStatus -lt 300 -and
        $getOriginAllowed -and
        $OptionsStatus -ge 200 -and $OptionsStatus -lt 300 -and
        $optionsOriginAllowed -and
        $methods -contains 'get' -and
        $headers -contains 'authorization' -and
        $headers -contains 'x-emby-token'
}

function New-SanitizedProbeResult([object[]]$CorsResults) {
    [pscustomobject][ordered]@{
        schemaVersion = 'noira.hybrid-transport-probe.v1'
        cors = @($CorsResults)
        benchmark = $null
    }
}

function New-ProbeHttpClient {
    $handler = New-Object System.Net.Http.HttpClientHandler
    $handler.AllowAutoRedirect = $false
    $handler.UseCookies = $false
    $handler.AutomaticDecompression = [System.Net.DecompressionMethods]::GZip -bor
        [System.Net.DecompressionMethods]::Deflate
    $client = New-Object System.Net.Http.HttpClient($handler)
    $client.Timeout = [TimeSpan]::FromSeconds(12)
    return $client
}

function Get-ResponseHeaderValue {
    param(
        [System.Net.Http.HttpResponseMessage]$Response,
        [string]$Name
    )

    try {
        return [string]::Join(',', $Response.Headers.GetValues($Name))
    }
    catch {
        try {
            return [string]::Join(',', $Response.Content.Headers.GetValues($Name))
        }
        catch {
            return ''
        }
    }
}

function Invoke-CorsRequestPair {
    param(
        [System.Net.Http.HttpClient]$Client,
        [string]$PublicInfoUrl,
        [string]$OriginKind,
        [string]$Origin
    )

    $getRequest = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Get, $PublicInfoUrl)
    [void]$getRequest.Headers.TryAddWithoutValidation('Origin', $Origin)
    $getResponse = $null
    try {
        $getResponse = $Client.SendAsync($getRequest, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        $getStatus = [int]$getResponse.StatusCode
        $getAllowOrigin = Get-ResponseHeaderValue -Response $getResponse -Name 'Access-Control-Allow-Origin'
    }
    finally {
        if ($null -ne $getResponse) { $getResponse.Dispose() }
        $getRequest.Dispose()
    }

    $optionsMethod = New-Object System.Net.Http.HttpMethod('OPTIONS')
    $optionsRequest = New-Object System.Net.Http.HttpRequestMessage($optionsMethod, $PublicInfoUrl)
    [void]$optionsRequest.Headers.TryAddWithoutValidation('Origin', $Origin)
    [void]$optionsRequest.Headers.TryAddWithoutValidation('Access-Control-Request-Method', 'GET')
    [void]$optionsRequest.Headers.TryAddWithoutValidation(
        'Access-Control-Request-Headers',
        'authorization,x-emby-token')
    $optionsResponse = $null
    try {
        $optionsResponse = $Client.SendAsync($optionsRequest, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult()
        $optionsStatus = [int]$optionsResponse.StatusCode
        $optionsAllowOrigin = Get-ResponseHeaderValue -Response $optionsResponse -Name 'Access-Control-Allow-Origin'
        $optionsAllowMethods = Get-ResponseHeaderValue -Response $optionsResponse -Name 'Access-Control-Allow-Methods'
        $optionsAllowHeaders = Get-ResponseHeaderValue -Response $optionsResponse -Name 'Access-Control-Allow-Headers'
    }
    finally {
        if ($null -ne $optionsResponse) { $optionsResponse.Dispose() }
        $optionsRequest.Dispose()
    }

    return [pscustomobject][ordered]@{
        originKind = $OriginKind
        getStatus = $getStatus
        preflightStatus = $optionsStatus
        supported = Test-CorsCapability `
            -Origin $Origin `
            -GetStatus $getStatus `
            -GetAllowOrigin $getAllowOrigin `
            -OptionsStatus $optionsStatus `
            -OptionsAllowOrigin $optionsAllowOrigin `
            -OptionsAllowMethods $optionsAllowMethods `
            -OptionsAllowHeaders $optionsAllowHeaders
    }
}

if ($LoadFunctionsOnly) {
    return
}

$serverUri = $null
if ([string]::IsNullOrWhiteSpace($ServerUrl) -or
    -not [uri]::TryCreate($ServerUrl.Trim(), [System.UriKind]::Absolute, [ref]$serverUri)) {
    throw 'A valid absolute server URL is required.'
}

if ($serverUri.UserInfo -or $serverUri.Query -or $serverUri.Fragment -or !$serverUri.Host) {
    throw 'Expected an anonymous server address without credentials, query or fragment.'
}

if (-not $AllowHttp -and $serverUri.Scheme -ne [uri]::UriSchemeHttps) {
    throw 'Hybrid transport probes require an HTTPS server URL.'
}

if ($serverUri.Scheme -ne [uri]::UriSchemeHttps -and $serverUri.Scheme -ne [uri]::UriSchemeHttp) {
    throw 'Hybrid transport probes require an HTTP or HTTPS server URL.'
}

if (-not [string]::IsNullOrWhiteSpace($OutputPath) -and -not $OutputPath.EndsWith('.local.json')) {
    throw 'Probe output files must use the ignored .local.json suffix.'
}

$stage = 'initialization'
$sharedClient = $null
try {
    $baseUrl = $serverUri.AbsoluteUri.TrimEnd('/')
    $publicInfoUrl = $baseUrl + '/System/Info/Public'
    $sharedClient = New-ProbeHttpClient
    $stage = 'CORS capability probe'
    $corsResults = @(
        Invoke-CorsRequestPair `
            -Client $sharedClient `
            -PublicInfoUrl $publicInfoUrl `
            -OriginKind 'packaged' `
            -Origin 'https://app.noira.local'
        Invoke-CorsRequestPair `
            -Client $sharedClient `
            -PublicInfoUrl $publicInfoUrl `
            -OriginKind 'vite-loopback' `
            -Origin 'http://127.0.0.1:5173'
    )

    $stage = 'output serialization'
    $result = New-SanitizedProbeResult -CorsResults $corsResults
    $resultJson = $result | ConvertTo-Json -Depth 8
    if ([string]::IsNullOrWhiteSpace($OutputPath)) {
        Write-Output $resultJson
    }
    else {
        $outputDirectory = Split-Path -Parent $OutputPath
        if (-not [string]::IsNullOrWhiteSpace($outputDirectory)) {
            New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
        }

        Set-Content -LiteralPath $OutputPath -Value $resultJson -Encoding UTF8
        Write-Output 'Hybrid transport probe completed; sanitized output was written to the requested local file.'
    }
}
catch {
    $exceptionType = $_.Exception.GetType().Name
    throw ('Hybrid transport probe failed during ' + $stage + ' (' + $exceptionType + ').')
}
finally {
    if ($null -ne $sharedClient) {
        $sharedClient.Dispose()
    }
}
