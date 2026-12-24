param([Parameter(Mandatory)][guid]$Run, [Parameter(Mandatory)][int]$Port,
    [ValidateSet('normal','navigation','discover','hdr','remote','controls')][string]$Mode = 'normal',
    [string]$Target)
$ErrorActionPreference = 'Stop'
$lab = $Mode -eq 'remote' -and $env:NOIRA_DV5_INTEGRATION -eq '1'
$package = if ($lab) { Get-AppxPackage -Name Noira.DV5.Integration } else { Get-AppxPackage -Name NoiraPlayer.App }
if (!$package -or !$package.IsDevelopmentMode) { throw 'Expected local development package' }
$processes = Get-Process NoiraPlayer.App -ErrorAction SilentlyContinue
if ($lab) {
    $processes = $processes | Where-Object { !$_.Path -or $_.Path -eq (Join-Path $package.InstallLocation 'NoiraPlayer.App.exe') }
}
if ($processes) { throw 'Noira is already running; cold start required.' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
[ComImport, Guid("2e941141-7f97-4756-ba1d-9decde894a3d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IActivation {
    void ActivateApplication([MarshalAs(UnmanagedType.LPWStr)] string app,
        [MarshalAs(UnmanagedType.LPWStr)] string args, uint options, out uint pid);
}
public static class Launcher {
    public static uint Start(string app, string args) {
        var type = Type.GetTypeFromCLSID(new Guid("45BA127D-10A8-46EA-8AB7-56EA9078943C"));
        uint pid;
        ((IActivation)Activator.CreateInstance(type)).ActivateApplication(app, args, 0, out pid);
        return pid;
    }
}
'@
$exe = Join-Path $package.InstallLocation 'NoiraPlayer.App.exe'
$bundle = Join-Path $package.InstallLocation 'WebCode'
$files = @($exe, (Join-Path $package.InstallLocation 'NoiraPlayer.Native.dll')) +
    @(Get-ChildItem $bundle -File -Recurse | Sort-Object FullName | ForEach-Object FullName)
$fingerprints = @(Get-FileHash -LiteralPath $files | ForEach-Object {
    ,@([IO.Path]::GetRelativePath($package.InstallLocation, $_.Path).Replace('\','/'), $_.Hash)
})
$id = $Run.ToString('N')
try {
    if ($Mode -eq 'remote') {
        $destination = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$id.target.json"
        if ($lab) {
            $root = $env:NOIRA_INTEGRATION_LAB
            $Port = (Get-Content -LiteralPath (Join-Path $root 'lab.local.json') -Raw | ConvertFrom-Json).port
            & powershell.exe -NoProfile -File "$PSScriptRoot\..\experiments\dv5\Protect-LabLogin.ps1" -Lab $root -Run $id
            if ($LASTEXITCODE) { throw 'Could not protect login for the isolated package.' }
        }
        Copy-Item -LiteralPath $Target -Destination $destination -ErrorAction Stop
    }
    $processId = [Launcher]::Start("$($package.PackageFamilyName)!App", "noira-fixture:${id}:${Port}:$Mode")
} catch {
    if ($lab -and $destination) {
        $login = Join-Path (Split-Path -Parent $destination) "fixture-$id.login"
        Remove-Item -LiteralPath $login,$destination -Force -ErrorAction SilentlyContinue
    }
    throw
}
@{ pid = $processId; started = (Get-Process -Id $processId).StartTime.ToFileTimeUtc().ToString()
   files = $fingerprints; version = $package.Version.ToString()
   trace = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$id.log" } |
    ConvertTo-Json -Compress
