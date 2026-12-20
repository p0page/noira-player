param([Parameter(Mandatory)][string]$Executable)
$ErrorActionPreference = 'Stop'
# The key is scoped to the test certificate. No system trust changes.
Add-Type -TypeDefinition @'
using System;
using System.Net;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Threading.Tasks;
public static class MediaTrustProbe {
  public static async Task<bool> Serve(TcpListener listener) {
    using var key=RSA.Create(2048);
    var request=new CertificateRequest("CN=localhost",key,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
    using var generated=request.CreateSelfSigned(DateTimeOffset.UtcNow.AddHours(-1),DateTimeOffset.UtcNow.AddHours(1));
    using var cert=X509CertificateLoader.LoadPkcs12(generated.Export(X509ContentType.Pfx),null);
    using var client=await listener.AcceptTcpClientAsync();
    using var ssl=new SslStream(client.GetStream());
    try {
      await ssl.AuthenticateAsServerAsync(cert);
      return (await ssl.ReadAsync(new byte[1])) == 0;
    } catch(System.Security.Authentication.AuthenticationException) {return true;}
      catch(System.IO.IOException) {return true;}
  }
}
'@
$listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback,0)
try {
    $listener.Start()
    $probe = [MediaTrustProbe]::Serve($listener)
    $result = & $Executable reject "https://localhost:$($listener.LocalEndpoint.Port)/media"
    if ($LASTEXITCODE -or !$probe.Wait(5000) -or !$probe.Result -or $result -ne 'Rejected 80072f0d') { throw "Expected Windows untrusted CA rejection, got: $result" }
    $result
} finally { $listener.Stop() }
