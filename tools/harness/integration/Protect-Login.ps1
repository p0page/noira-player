# Only the temporary non-administrator viewer on a local seek fixture.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][guid]$Run,
    [Parameter(Mandatory)][ValidatePattern('^xbox-[a-f0-9]{32}$')][string]$SessionFolder
)
$ErrorActionPreference = 'Stop'
try {
    . "$PSScriptRoot\FixturePackage.ps1"
    $package = Get-FixturePackage
    $id = $Run.ToString('N')
    $destination = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$id.login"
    $lab = Join-Path $PSScriptRoot "..\..\..\.private\integration\$SessionFolder\.private\emby"
    $secret = Get-Content -LiteralPath (Join-Path $lab 'viewer.dpapi') -Raw
    $payload = [Net.NetworkCredential]::new('', (ConvertTo-SecureString $secret.Trim())).Password
    if ($payload -cnotmatch '^[A-F0-9]{64}$') { throw 'Invalid lab login.' }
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
    throw 'Could not protect the local seek login.'
}
