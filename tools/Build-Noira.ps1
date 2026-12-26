param(
    [ValidateSet('Build', 'Publish')]
    [string]$Target = 'Build',

    [ValidateSet('Debug', 'Release')]
    [string]$Configuration = 'Debug',

    [ValidateSet('x64')]
    [string]$Platform = 'x64',

    [string]$MsBuildPath = ''
)

$ErrorActionPreference = 'Stop'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$modernSolutionPath = Join-Path $repoRoot 'NoiraPlayer.sln'
$modernBuildScriptPath = Join-Path $repoRoot 'tools\Build-NoiraModernUwp.ps1'
$modernToolchainScriptPath = Join-Path $PSScriptRoot 'NoiraModernToolchain.ps1'

if ($Target -eq 'Publish') {
    & $modernBuildScriptPath -Target Publish -Configuration $Configuration -Platform $Platform -MsBuildPath $MsBuildPath
    return
}

. $modernToolchainScriptPath
Assert-DotNetSdkSupportsModernNet
$msbuild = Resolve-ModernMsBuildPath $MsBuildPath
$arguments = @(
    $modernSolutionPath,
    '/restore',
    "/p:Configuration=$Configuration",
    "/p:Platform=$Platform",
    '/p:AppxBundle=Never',
    '/p:AppxPackageSigningEnabled=false',
    '/m',
    '/v:minimal'
)
& $msbuild @arguments
if ($LASTEXITCODE -ne 0) {
    throw "MSBuild failed with exit code $LASTEXITCODE"
}
