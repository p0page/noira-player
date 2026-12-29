#Requires -Version 7.0
# Interactive setup and the read-only collector share the primary checkout's
# private file. Never return credentials or raw exceptions to a report.
function Get-NoiraXboxSettingsPath {
    $common = & git -C $PSScriptRoot rev-parse --path-format=absolute --git-common-dir 2>$null
    if ($LASTEXITCODE -or !$common -or (Split-Path $common -Leaf) -ne '.git') { throw 'Primary checkout not found.' }
    $primary = Split-Path $common -Parent
    & git -C $primary check-ignore -q -- .private/xbox-qa.json
    if ($LASTEXITCODE) { throw 'The private Xbox configuration must be ignored by Git.' }
    Join-Path $primary '.private/xbox-qa.json'
}

function Assert-NoiraXboxEndpoint([string]$Address, [int]$Port) {
    $ip = $null
    if (![IPAddress]::TryParse($Address, [ref]$ip) -or $ip.ToString() -cne $Address -or
        $Address -notmatch '^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)' -or
        $Port -lt 1 -or $Port -gt 65535) { throw 'Expected a private IPv4 address and a valid port.' }
}

function Initialize-NoiraPortalClient {
    if ('NoiraQa.Portal' -as [type]) { return }
    Add-Type -TypeDefinition @"
using System;
using System.Net;
using System.Net.Http;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
namespace NoiraQa {
    public static class Portal {
        // This first, unauthenticated handshake is only for deliberate pairing.
        public static string Fingerprint(string host, int port) {
            using var client = new TcpClient();
            client.ConnectAsync(IPAddress.Parse(host), port).WaitAsync(TimeSpan.FromSeconds(6)).GetAwaiter().GetResult();
            using var tls = new SslStream(client.GetStream(), false, (s,c,chain,e) => c != null);
            tls.AuthenticateAsClientAsync(host).WaitAsync(TimeSpan.FromSeconds(8)).GetAwaiter().GetResult();
            return tls.RemoteCertificate.GetCertHashString(HashAlgorithmName.SHA256);
        }
        public static string Get(string host, int port, string pin, NetworkCredential login, string path) {
            using var handler = new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false };
            handler.ServerCertificateCustomValidationCallback = (r,c,chain,e) =>
                c != null && c.GetCertHashString(HashAlgorithmName.SHA256) == pin;
            using var http = new HttpClient(handler) { Timeout = TimeSpan.FromSeconds(20), MaxResponseContentBufferSize = 8*1024*1024 };
            var url = new UriBuilder("https", host, port).Uri;
            using var request = new HttpRequestMessage(HttpMethod.Get, new Uri(url,path));
            if (request.RequestUri.Authority != url.Authority || request.RequestUri.Scheme != Uri.UriSchemeHttps)
                throw new InvalidOperationException();
            var encoded = Convert.ToBase64String(Encoding.UTF8.GetBytes(login.UserName + ":" + login.Password));
            request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Basic", encoded);
            using var response = http.SendAsync(request).GetAwaiter().GetResult();
            if (response.StatusCode != HttpStatusCode.OK) throw new HttpRequestException("Portal GET failed", null, response.StatusCode);
            return Encoding.UTF8.GetString(response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult());
        }
    }
}
"@
}

function Get-NoiraXboxPortalData($Connection, [string]$Path) {
    Assert-NoiraXboxEndpoint $Connection.Address $Connection.Port
    if ($Connection.Pin -cnotmatch '^[A-F0-9]{64}$' -or $Path -cnotmatch '^/api/(?:app/packagemanager/packages$|filesystem/apps/files?\?)') {
        throw 'Invalid Xbox request.'
    }
    Initialize-NoiraPortalClient
    try {
        [NoiraQa.Portal]::Get($Connection.Address, $Connection.Port, $Connection.Pin,
            $Connection.Credential.GetNetworkCredential(), $Path)
    } catch {
        $failure = $_.Exception.GetBaseException()
        if ($failure -is [Net.Http.HttpRequestException] -and $failure.StatusCode) {
            throw "Xbox portal request refused (HTTP $([int]$failure.StatusCode))."
        }
        throw 'Xbox connection failed. Check the console and the pinned certificate.'
    }
}

function Read-NoiraXboxConnection {
    if (!$IsWindows) { throw 'Windows user protection required.' }
    $path = Get-NoiraXboxSettingsPath
    if (!(Test-Path -LiteralPath $path -PathType Leaf)) { throw 'Run Set-XboxPortal.ps1 once to pair this console.' }
    try {
        $record = [IO.File]::ReadAllText($path) | ConvertFrom-Json -ErrorAction Stop
        if ($record.version -ne 1) { throw 'Bad version' }
        $protected = ConvertTo-SecureString -String $record.protectedSettings -ErrorAction Stop
        $config = [Net.NetworkCredential]::new('', $protected).Password | ConvertFrom-Json -ErrorAction Stop
        Assert-NoiraXboxEndpoint $config.address $config.port
        if ($config.pin -cnotmatch '^[A-F0-9]{64}$' -or !$config.username -or !$config.password) { throw 'Invalid settings' }
        $secret = ConvertTo-SecureString -String $config.password -ErrorAction Stop
        return [pscustomobject]@{Address=$config.address;Port=[int]$config.port;Pin=$config.pin;
            Credential=[pscredential]::new($config.username,$secret)}
    } catch { throw 'Cannot read Xbox settings for this Windows user. Re-run Set-XboxPortal.ps1.' }
}
