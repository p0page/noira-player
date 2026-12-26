#Requires -Version 7.0
# Run from the harness worktree. Never build in or write to the recovery checkout.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$RecoveryRoot,
    [Parameter(Mandatory)][ValidateRange(1,65535)][int]$BaseRevision,
    [Parameter(Mandatory)][ValidateRange(1,65532)][int]$Revision,
    [switch]$Current,
    [switch]$StageOnly
)
$ErrorActionPreference = 'Stop'
$lab = Split-Path $PSScriptRoot
$root = (Resolve-Path "$lab/../../..").Path
if ($PWD.Path -ne $root) { throw 'Run from the root of the harness worktree.' }
$folder = "$root/.private/integration"
$layout = "$folder/console-$BaseRevision"
if (!$StageOnly) {
    & "$lab/../integration/Test-BuildIsolation.ps1" -LayoutDirectory $layout -XboxIntegration -Mode Dv5
    if ((Get-Item "$layout/NoiraPlayer.Native.dll").Length -le 0) { throw 'Missing base DLL.' }
}
$stages = if ($Current) { @('reference','candidate') } else { @('reference','defer','window','candidate') }
foreach ($offset in 0..($stages.Count-1)) {
    $name = "$folder/console-$($Revision+$offset)"
    if ((Test-Path $name) -or (Test-Path "$name.appx")) { throw 'Choose four unused revisions.' }
}
$mode = if ($Current) { 'current' } else { 'both' }
$trial = & node "$lab/prepare-seek-read.mjs" $RecoveryRoot $mode | ConvertFrom-Json
if ($LASTEXITCODE -or !$trial.dir) { throw 'Could not combine the two worktrees.' }
$dir = $trial.dir
Write-Output "Trial directory $dir"
$tree = "$dir/build"
$n = 'src/NoiraPlayer.Native'
$project = "$tree/$n"
$files = git ls-files --cached --others --exclude-standard -- $n src/NoiraPlayer.App src/NoiraPlayer.Core src/NoiraPlayer.Web/src contracts tools/contracts tools/Build-NoiraModernUwp.ps1 tools/NoiraModernToolchain.ps1 tools/harness/integration/Test-XboxIntegration.ps1 tools/harness/integration/Test-BuildIsolation.ps1 global.json NuGet.Config Directory.Build.props
if ($LASTEXITCODE) { throw 'Could not list build inputs.' }
foreach ($file in $files) {
    if (!(Test-Path -LiteralPath $file)) { continue }
    $dest = "$tree/$file"
    $null = New-Item -ItemType Directory -Path (Split-Path $dest) -Force
    Copy-Item -LiteralPath $file -Destination $dest
}
function Apply-TrialPatch([string]$Subtree,[string]$Patch,[switch]$Reverse) {
    $dest = [IO.Path]::GetRelativePath($root,$Subtree).Replace('\','/')
    $flags = @()
    if ($Reverse) { $flags += '-R' }
    git -c core.autocrlf=false apply @flags --directory=$dest $Patch
    if ($LASTEXITCODE) { throw 'Checkout drifted. Inspect the patch before continuing.' }
}
# The checked-out host can be CRLF. Only normalize the disposable patch inputs.
foreach ($file in 'tools/harness/integration/Test-XboxIntegration.ps1','src/NoiraPlayer.App/Views/PlaybackPage.xaml.cs','src/NoiraPlayer.App/Services/HarnessSession.cs') {
    $copy = Join-Path $tree $file
    [IO.File]::WriteAllText($copy, [IO.File]::ReadAllText($copy).Replace("`r`n","`n"))
}
Apply-TrialPatch $tree "$lab/archive/Trial.patch"
if (!$Current) {
Copy-Item -LiteralPath $trial.cand -Destination "$dir/window" -Recurse
Apply-TrialPatch "$dir/window" "$lab/archive/SeekPreparedRetry.patch" -Reverse
Copy-Item -LiteralPath "$dir/window" -Destination "$dir/defer" -Recurse
$secure = "$dir/defer/$n/Media/SecureMediaStream.h"
$before = [IO.File]::ReadAllText($secure)
$after = $before.Replace('if (demuxSeek && !saved && CanResume()', 'if (false && demuxSeek && !saved && CanResume()')
if ($after -eq $before) { throw 'Missing retention guard' }
[IO.File]::WriteAllText($secure,$after)
}
if (!$StageOnly) {
    Copy-Item -LiteralPath "$n/packages" -Destination "$project/packages" -Recurse
    . "$root/tools/NoiraModernToolchain.ps1"
    $ms = Resolve-ModernMsBuildPath ''
}
foreach ($kind in $stages) {
    Get-ChildItem "$dir/$kind/$n/Media" -File | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName "$project/Media" -Force
    }
    Copy-Item "$PSScriptRoot/NetworkTrial.h" "$project/Media" -Force
    node "$PSScriptRoot/inject.mjs" "$project/Media"
    if ($LASTEXITCODE) { throw 'Could not instrument the disposable reader.' }
    $file = "$project/Media/HttpMediaInput.cpp"
    $text = [IO.File]::ReadAllText($file)
    $router = 'bool windowsTransport = https || (source.starts_with("http://") && source.find(":18943/") == source.find_first_of("/", 7) - 6);'
    if (!$text.Contains('bool windowsTransport = https;')) { throw 'Transport selection changed' }
    [IO.File]::WriteAllText($file,$text.Replace('bool windowsTransport = https;', $router))
    if ($StageOnly) { continue }
    Get-ChildItem "$project/Media" -File | ForEach-Object { $_.LastWriteTime = Get-Date }
    & $ms "$project/NoiraPlayer.Native.vcxproj" /t:Build /p:NoiraEnableDv5=true /p:Configuration=Release /p:Platform=x64 /v:minimal
    if ($LASTEXITCODE) { throw "Native build failed for $kind." }
    Copy-Item "$project/x64/Release/NoiraPlayer.Native/Dv5/NoiraPlayer.Native.dll" "$dir/trial-$kind.dll"
}
$runner = "$tree/tools/harness/integration/Test-XboxIntegration.ps1"
$errors = $null
$null = [Management.Automation.Language.Parser]::ParseFile($runner,[ref]$null,[ref]$errors)
if ($errors.Count) { throw 'Invalid trial runner' }
if ($StageOnly) { return }
& "$tree/tools/Build-NoiraModernUwp.ps1" -Target Publish -Configuration Debug -EnableDv5 -SkipNativeRestore
$exe = Get-Item "$tree/src/NoiraPlayer.App/bin/Dv5/Debug/net*-windows*/win-x64/publish/NoiraPlayer.App.exe"
foreach ($kind in $stages) {
    $out = "$folder/console-$Revision"
    Copy-Item -LiteralPath $layout -Destination $out -Recurse
    Copy-Item -LiteralPath $exe.FullName -Destination $out -Force
    Copy-Item -LiteralPath "$dir/trial-$kind.dll" -Destination "$out/NoiraPlayer.Native.dll" -Force
    [xml]$xml = Get-Content "$out/AppxManifest.xml" -Raw
    $xml.Package.Identity.Version = "1.0.0.$Revision"
    $xml.Save("$out/AppxManifest.xml")
    & "$lab/../integration/Test-BuildIsolation.ps1" -Mode Dv5 -LayoutDirectory $out -XboxIntegration
    & "$lab/../integration/Pack-TestApp.ps1" -Layout $out -Package "$out.appx" -Publisher $xml.Package.Identity.Publisher
    @{kind=$kind;hash=(Get-FileHash "$out.appx").Hash} | ConvertTo-Json | Set-Content "$dir/console-$Revision.json"
    $Revision++
}
Write-Output "Runner $runner"
