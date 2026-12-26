param([Parameter(Mandatory)][guid]$Run, [Parameter(Mandatory)][int]$Port,
    [ValidateSet('normal','navigation','discover','hdr','remote','controls')][string]$Mode = 'normal',
    [string]$Target, [switch]$Qa)
$ErrorActionPreference = 'Stop'
$lab = $Mode -eq 'remote' -and $env:NOIRA_INTEGRATION_LAB
if ($Qa -and ($Mode -notin 'remote','hdr','discover' -or $lab)) { throw 'Invalid QA target.' }
. "$PSScriptRoot\integration\FixturePackage.ps1"
$package = Get-PCIntegrationPackage
if (!$package -or !$package.IsDevelopmentMode) { throw 'Expected local development package' }
$processes = Get-Process NoiraPlayer.App -ErrorAction SilentlyContinue
$processes = $processes | Where-Object { !$_.Path -or $_.Path -eq (Join-Path $package.InstallLocation 'NoiraPlayer.App.exe') }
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
$loopback = ($lab -or $Mode -in 'normal','controls','navigation')

$state = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState"
if (!(Test-Path -LiteralPath $state)) { New-Item -ItemType Directory -Path $state -Force | Out-Null }
try {
    if ($Mode -eq 'remote' -or $Qa) {
        $destination = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$id.target.json"
        if ($Qa) {
            # The helper inherits only this process's stdin. Never put a secret on argv.
            & powershell.exe -NoProfile -NonInteractive -File "$PSScriptRoot\integration\Protect-Login.ps1" -Qa -Run $id
            if ($LASTEXITCODE) { throw 'Could not protect login for the isolated package.' }
        } elseif ($lab) {
            $root = $env:NOIRA_INTEGRATION_LAB
            if ($Port -eq 1024) { $Port = (Get-Content -LiteralPath (Join-Path $root 'lab.local.json') -Raw | ConvertFrom-Json).port }
            & powershell.exe -NoProfile -File "$PSScriptRoot\integration\Protect-Login.ps1" -Lab $root -Run $id
            if ($LASTEXITCODE) { throw 'Could not protect login for the isolated package.' }
        }
        if ($Mode -eq 'remote') { Copy-Item -LiteralPath $Target -Destination $destination -ErrorAction Stop }
    }
    if ($loopback) { Set-FixtureLoopback $package $Run }
    $loginKind = if ($Qa) { 'qa' } elseif ($lab) { 'lab' } else { 'none' }
    $processId = [Launcher]::Start("$($package.PackageFamilyName)!App", "noira-fixture:${id}:${Port}:${Mode}:$loginKind")
    $started = (Get-Process -Id $processId).StartTime.ToFileTimeUtc().ToString()
} catch {
    if ($destination) {
        $login = Join-Path (Split-Path -Parent $destination) "fixture-$id.login"
        Remove-Item -LiteralPath $login,$destination -Force -ErrorAction SilentlyContinue
    }
    if ($loopback) { Set-FixtureLoopback $package $Run -Restore }
    throw
}
@{ pid = $processId; started = $started
   files = $fingerprints; version = $package.Version.ToString()
   trace = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState\fixture-$id.log" } |
    ConvertTo-Json -Compress
