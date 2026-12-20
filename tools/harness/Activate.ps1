param([Parameter(Mandatory)][guid]$Run, [Parameter(Mandatory)][int]$Port,
    [ValidateSet('normal','navigation','discover','hdr','remote','controls')][string]$Mode = 'normal',
    [string]$Target)
$ErrorActionPreference = 'Stop'
$package = Get-AppxPackage -Name NoiraPlayer.App
if (!$package -or !$package.IsDevelopmentMode) { throw 'Expected local development package' }
if (Get-Process NoiraPlayer.App -ErrorAction SilentlyContinue) { throw 'Noira is already running; cold start required.' }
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
if ($Mode -eq 'remote') {
    $destination = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$id.target.json"
    Copy-Item -LiteralPath $Target -Destination $destination -ErrorAction Stop
}
$processId = [Launcher]::Start("$($package.PackageFamilyName)!App", "noira-fixture:${id}:${Port}:$Mode")
@{ pid = $processId; started = (Get-Process -Id $processId).StartTime.ToFileTimeUtc().ToString()
   files = $fingerprints; version = $package.Version.ToString()
   trace = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$id.log" } |
    ConvertTo-Json -Compress
