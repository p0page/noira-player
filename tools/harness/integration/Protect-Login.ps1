# Windows PowerShell exposes the WinRT provider used by the isolated app.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][guid]$Run,
    [Parameter(Mandatory, ParameterSetName='Lab')][string]$Lab,
    [Parameter(Mandatory, ParameterSetName='Qa')][switch]$Qa
)
$ErrorActionPreference = 'Stop'
try {
    . "$PSScriptRoot\FixturePackage.ps1"
    $package = Get-PCIntegrationPackage
    $id = $Run.ToString('N')
    $destination = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$id.login"
    if ($Qa) {
        [Console]::InputEncoding = [Text.UTF8Encoding]::new($false, $true)
        $payload = [Console]::In.ReadToEnd().Trim()
        $login = $payload | ConvertFrom-Json
        $keys = @($login.PSObject.Properties.Name)
        if ($login -isnot [pscustomobject] -or $keys.Count -notin 4,5 -or
            @($keys | Where-Object { $_ -cnotin 'run','serverUrl','username','password','alternate' }).Count -or
            $login.run -isnot [string] -or $login.run -cne $id -or
            $login.username -isnot [string] -or $login.password -isnot [string] -or
            !$login.username -or !$login.password) {
            throw 'Invalid account payload.'
        }
        foreach ($key in 'serverUrl','alternate') {
            if ($key -eq 'alternate' -and $keys -cnotcontains $key) { continue }
            $address = $login.$key
            if ($address -isnot [string] -or $address -notmatch '^https://' -or $address -match '[\s\\?#]') {
                throw 'Invalid server URL.'
            }
            $server = [uri]$address
            if (!$server.IsAbsoluteUri -or $server.Scheme -ne 'https' -or $server.UserInfo -or $server.Query -or $server.Fragment) {
                throw 'Invalid server URL.'
            }
        }
    } else {
        $secret = Get-Content -LiteralPath (Join-Path $Lab 'password.dpapi') -Raw
        $payload = [Net.NetworkCredential]::new('', (ConvertTo-SecureString $secret.Trim())).Password
        if ($payload -cnotmatch '^[A-F0-9]{64}$') { throw 'Invalid lab login.' }
    }
    $runtime = [Runtime.InteropServices.RuntimeEnvironment]::GetRuntimeDirectory()
    $kits = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
    $meta = Get-ChildItem "$kits\UnionMetadata\10.*\Windows.winmd" | Sort-Object FullName | Select-Object -Last 1
    $references = @(
      $meta.FullName,
      (Join-Path $runtime 'System.Runtime.WindowsRuntime.dll'),
      (Join-Path $runtime 'System.Runtime.dll')
    )
    $options = [System.CodeDom.Compiler.CompilerParameters]::new()
    $options.GenerateInMemory = $true
    foreach ($ref in $references) { [void]$options.ReferencedAssemblies.Add($ref) }
    Add-Type -CompilerParameters $options -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices.WindowsRuntime;
using Windows.Security.Cryptography.DataProtection;
public static class ProtectLogin {
    public static byte[] Protect(string value) {
        var provider = new DataProtectionProvider("LOCAL=user");
        var operation = provider.ProtectAsync(Encoding.UTF8.GetBytes(value).AsBuffer());
        return operation.AsTask().GetAwaiter().GetResult().ToArray();
    }
}
'@
    $protected = [ProtectLogin]::Protect($payload)
    $stream = [IO.File]::Open($destination, 'CreateNew', 'Write', 'None')
    try { $stream.Write($protected, 0, $protected.Length) }
    finally { $stream.Dispose() }
} catch {
    # Never forward errors from parsing or decrypting private input.
    throw 'Could not protect the integration login.'
}
