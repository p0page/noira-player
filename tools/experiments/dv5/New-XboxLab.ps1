#Requires -Version 7.0
[CmdletBinding()]
param(
    [Parameter(Mandatory)][ValidateRange(1, 65535)][int]$Revision,
    [string]$SamplePath,
    [switch]$CompareRgb,
    [switch]$SkipBuild
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$lab = Join-Path $root '.private\dv5'
if (!$SamplePath) { $SamplePath = Join-Path $lab 'sample.mkv' }
$sample = Get-Item -LiteralPath $SamplePath
if ($sample.Extension -ne '.mkv' -or $sample.PSIsContainer) { throw 'Expected an MKV clip.' }
# Seek to the first video packet in the clip timeline. Audio may start earlier.
$probe = & ffprobe -v error -select_streams v:0 -read_intervals '%+#1' -show_entries 'packet=pts_time,flags:stream=codec_name,width,height,avg_frame_rate:stream_side_data=dv_profile,el_present_flag,bl_present_flag,rpu_present_flag,dv_bl_signal_compatibility_id:format=start_time,duration' -of json $sample.FullName | ConvertFrom-Json
if ($LASTEXITCODE -or !$probe.packets -or $probe.packets[0].flags -notmatch 'K' -or
    $probe.streams[0].width -ne 3840 -or $probe.streams[0].height -ne 1920 -or $probe.streams[0].avg_frame_rate -ne '24000/1001') {
    throw 'Expected 3840x1920, 24000/1001 and an initial video keyframe.'
}
$video = $probe.streams[0]
$config = $video.side_data_list | Where-Object { $_.dv_profile -eq 5 }
if ($video.codec_name -ne 'hevc' -or !$config -or $config.dv_bl_signal_compatibility_id -ne 0 -or
    $config.el_present_flag -ne 0 -or $config.bl_present_flag -ne 1 -or $config.rpu_present_flag -ne 1 -or
    $null -eq $probe.packets[0].pts_time -or $null -eq $probe.format.start_time -or
    [double]$probe.format.duration -le 4) {
    throw 'The Xbox loop test needs an HEVC DV5 clip over 4s with compatibility ID 0, BL, RPU, no EL and valid timestamps.'
}
$loopStart = [Math]::Max(0L, [long](([decimal]$probe.packets[0].pts_time - [decimal]$probe.format.start_time) * 10000000))
$null = New-Item -ItemType Directory -Force -Path $lab
[xml]$template = Get-Content "$root\src\NoiraPlayer.App\Package.appxmanifest" -Raw
$identity = $template.Package.Identity
$identity.Name = 'Noira.DV5.Lab'
$identity.Publisher = 'CN=NoiraDv5Lab'
$identity.Version = '1.0.0.1'
$template.Package.PhoneIdentity.PhoneProductId = '0fd588cc-5673-44f7-831a-a3c4376bb02d'
$template.Package.Properties.DisplayName = 'Noira DV5 Lab'
$template.Package.Applications.Application.Id = 'Probe'
$template.Package.Applications.Application.VisualElements.DisplayName = 'Noira DV5 Lab'
$template.Save("$lab\Package.appxmanifest")
if (!$SkipBuild) {
    & "$root\tools\Build-NoiraModernUwp.ps1" -Configuration Release -Platform x64 -Target Publish -Dv5Lab
}
$layout = Join-Path $lab "layout-$Revision"
$package = Join-Path $lab "DV5Lab-$Revision.appx"
if (Test-Path $package) { throw 'Choose a new lab revision.' }
$report = & "$root\tools\Register-NoiraModernUwp.ps1" -Configuration Release -LayoutDirectory $layout -Dv5Lab -SkipBuild -Candidate -ValidateOnly | ConvertFrom-Json
if ($report.registered -or $report.packageName -ne $identity.Name) { throw 'Invalid staged identity.' }
& "$PSScriptRoot\Test-BuildIsolation.ps1" -LayoutDirectory $layout -Mode Lab
$manifest = Join-Path $layout 'AppxManifest.xml'
[xml]$xml = Get-Content $manifest -Raw
$xml.Package.Identity.Version = "1.0.0.$Revision"
$xml.Save($manifest)
Copy-Item -LiteralPath $sample.FullName -Destination "$layout\sample.mkv"
Set-Content -LiteralPath "$layout\loop-start.txt" -Value $loopStart -Encoding ascii
if ($CompareRgb) { New-Item -ItemType File -Path "$layout\compare-dv5.txt" | Out-Null }
& "$PSScriptRoot\Pack-TestApp.ps1" -Layout $layout -Package $package -Publisher $identity.Publisher
