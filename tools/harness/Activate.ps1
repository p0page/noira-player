#Requires -Version 7.0
[CmdletBinding(DefaultParameterSetName='Fixture')]
param(
    [Parameter(Mandatory)][guid]$Run,
    [Parameter(Mandatory, ParameterSetName='Fixture')][ValidateRange(1024,65535)][int]$Port,
    [ValidateSet('normal','navigation','controls','seek')][string]$Mode = 'normal',
    [Parameter(Mandatory, ParameterSetName='Seek')][ValidatePattern('^xbox-[a-f0-9]{32}$')][string]$SessionFolder,
    [Parameter(Mandatory, ParameterSetName='Seek')][ValidatePattern('^[a-z0-9-]{1,32}$')][string]$SeekSample
)
$ErrorActionPreference = 'Stop'
if (($Mode -eq 'seek') -ne ($PSCmdlet.ParameterSetName -eq 'Seek')) { throw 'Invalid local fixture mode.' }
. "$PSScriptRoot\integration\FixturePackage.ps1"
$package = Get-FixturePackage
Assert-FixtureLoopback $package
if (Get-Process NoiraPlayer.App -ErrorAction SilentlyContinue) { throw 'Noira is already running.' }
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
$state = Join-Path $env:LOCALAPPDATA "Packages\$($package.PackageFamilyName)\LocalState"
if (!(Test-Path -LiteralPath $state)) { New-Item -ItemType Directory -Path $state -Force | Out-Null }
$trace = Join-Path $state "fixture-$id.log"
$selection = [IO.Path]::ChangeExtension($trace, 'target.json')
$login = [IO.Path]::ChangeExtension($trace, 'login')
foreach ($file in $trace,$selection,$login) {
    if (Test-Path -LiteralPath $file) { throw 'Fixture attempt already exists.' }
}
$created = $false
$protected = $false
try {
    if ($Mode -eq 'seek') {
        $work = Join-Path $PSScriptRoot "..\..\.private\integration\$SessionFolder"
        $cfg = Get-Content -LiteralPath "$work\.private\emby\lab.local.json" -Raw | ConvertFrom-Json
        if ($cfg.port -notmatch '^\d{4,5}$' -or $cfg.version -notmatch '^\d+(\.\d+){3}$') { throw 'Invalid lab.' }
        $Port = $cfg.port
        if ($Port -lt 1024 -or $Port -gt 65535) { throw 'Invalid lab port.' }
        $owner = @(Get-NetTCPConnection -State Listen -LocalPort $Port | Select-Object -ExpandProperty OwningProcess -Unique)
        $server = Join-Path $env:LOCALAPPDATA "NoiraEmbyLab\$($cfg.version)\system\EmbyServer.exe"
        if ($owner.Count -ne 1 -or (Get-Process -Id $owner[0]).Path -ine $server) { throw 'Wrong lab instance.' }
        [IO.File]::Copy((Join-Path $work "$SeekSample.selection.json"), $selection, $false)
        $created = $true
        & powershell.exe -NoProfile -NonInteractive -File "$PSScriptRoot\integration\Protect-Login.ps1" -SessionFolder $SessionFolder -Run $id
        if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the local seek fixture.' }
        $protected = $true
    }
    if ((Get-FixturePackage).PackageFullName -ne $package.PackageFullName -or
        (Get-Process NoiraPlayer.App -ErrorAction SilentlyContinue)) { throw 'Fixture target changed.' }
    $argsText = 'noira-fixture:{0}:{1}:{2}' -f $id,$Port,$Mode.ToLowerInvariant()
    $before = [DateTime]::UtcNow.ToFileTimeUtc()
    $processId = [Launcher]::Start("$($package.PackageFamilyName)!App", $argsText)
    $process = Get-Process -Id $processId
    $started = $process.StartTime.ToFileTimeUtc()
    if ($started -lt $before -or $process.Path -ine $exe) { throw 'Cannot verify fixture ownership.' }
} catch {
    if ($protected) { Remove-Item -LiteralPath $login -Force -ErrorAction SilentlyContinue }
    if ($created) { Remove-Item -LiteralPath $selection -Force -ErrorAction SilentlyContinue }
    throw
}
@{ pid = $processId; started = $started.ToString()
   files = $fingerprints; version = $package.Version.ToString()
   trace = $trace } | ConvertTo-Json -Compress
