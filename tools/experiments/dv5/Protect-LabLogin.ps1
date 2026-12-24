# Windows PowerShell exposes the WinRT data protection provider used by the test package.
param([Parameter(Mandatory)][guid]$Run, [Parameter(Mandatory)][string]$Lab)
$ErrorActionPreference = 'Stop'
$package = Get-AppxPackage -Name Noira.DV5.Integration
if (!$package -or !$package.IsDevelopmentMode) { throw 'Missing development integration package.' }
$destination = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$($Run.ToString('N')).login"
$secret = Get-Content -LiteralPath (Join-Path $Lab 'password.dpapi') -Raw
$password = [Net.NetworkCredential]::new('', (ConvertTo-SecureString $secret.Trim())).Password
if ($password -cnotmatch '^[A-F0-9]{64}$') { throw 'Invalid lab login.' }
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
[IO.File]::WriteAllBytes($destination, [ProtectLogin]::Protect($password))
