#Requires -Version 7.0
param([string]$Layout, [string]$Package, [string]$Publisher)
$ErrorActionPreference = 'Stop'
$kits = (Get-ItemProperty 'HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots').KitsRoot10
$bin = (Get-ChildItem "$kits\bin\10.*\x64\makeappx.exe" | Sort-Object FullName | Select-Object -Last 1).DirectoryName
if (!$bin) { throw 'Windows SDK x64 tools required.' }
& "$bin\makeappx.exe" pack /d $layout /p $package /no | Out-Null
if ($LASTEXITCODE) { throw 'Package creation failed.' }
$cert = New-SelfSignedCertificate -Subject $Publisher -Type CodeSigningCert -KeyExportPolicy NonExportable -CertStoreLocation Cert:\CurrentUser\My -HashAlgorithm SHA256 -KeyAlgorithm RSA -KeyLength 2048 -NotAfter (Get-Date).AddMonths(3)
try {
    & "$bin\signtool.exe" sign /fd SHA256 /sha1 $cert.Thumbprint $package
    if ($LASTEXITCODE) { throw 'Signing failed.' }
}
finally {
    Remove-Item -LiteralPath ("Cert:\CurrentUser\My\" + $cert.Thumbprint) -DeleteKey
}
Write-Output $package
