param(
    [ValidateSet('Debug', 'Release')]
    [string]$Configuration = 'Debug',

    [ValidateSet('x64')]
    [string]$Platform = 'x64',

    [string]$ProjectPath = '',
    [string]$MsBuildPath = '',
    [string]$LayoutDirectory = '',
    [switch]$SkipBuild,
    [switch]$EnableDv5 = $true,
    [switch]$Candidate,
    [switch]$ValidateOnly,
    [switch]$Launch,
    [switch]$DisableDv5
)

$ErrorActionPreference = 'Stop'
if ($DisableDv5) {
    if ($PSBoundParameters.ContainsKey('EnableDv5') -and $EnableDv5) {
        throw 'DisableDv5 cannot be combined with EnableDv5.'
    }
    $EnableDv5 = $false
}
$useDefaultLayout = !$PSBoundParameters.ContainsKey('LayoutDirectory')
if (!$useDefaultLayout -and [string]::IsNullOrWhiteSpace($LayoutDirectory)) {
    throw 'An explicit layout directory cannot be empty.'
}
if ($Candidate -and ($Configuration -ne 'Release' -or !$ValidateOnly -or $useDefaultLayout)) {
    throw "Candidate staging requires Release, ValidateOnly and a fresh explicit layout."
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$modernToolchainScriptPath = Join-Path $PSScriptRoot 'NoiraModernToolchain.ps1'
. $modernToolchainScriptPath

if ([string]::IsNullOrWhiteSpace($ProjectPath)) {
    $ProjectPath = Join-Path $repoRoot 'src\NoiraPlayer.App\NoiraPlayer.App.Modern.csproj'
}
elseif (-not [System.IO.Path]::IsPathRooted($ProjectPath)) {
    $ProjectPath = Join-Path $repoRoot $ProjectPath
}

$projectFullPath = (Resolve-Path -LiteralPath $ProjectPath).Path
$projectDirectory = Split-Path -Parent $projectFullPath
$buildScriptPath = Join-Path $repoRoot 'tools\Build-NoiraModernUwp.ps1'

function Invoke-CheckedProcess([string]$FilePath, [string[]]$Arguments) {
    & $FilePath @Arguments
    if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) {
        throw "$FilePath failed with exit code $LASTEXITCODE"
    }
}

function Assert-NoiraStopped {
    if (Get-Process -Name 'NoiraPlayer.App' -ErrorAction SilentlyContinue) {
        throw 'Close the running Noira app before explicitly registering a new layout.'
    }
}

function Assert-NoiraLayout([string]$Path) {
    for ($dir = [IO.DirectoryInfo]$Path; $null -ne $dir; $dir = $dir.Parent) {
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Refusing to replace a linked layout: $dir"
        }
    }
    if (Get-ChildItem -LiteralPath $Path -Force -Recurse -Attributes ReparsePoint | Select-Object -First 1) {
        throw "Refusing to replace a layout containing links: $Path"
    }

    $previous = [xml](Get-Content -LiteralPath (Join-Path $Path 'AppxManifest.xml') -Raw -Encoding UTF8)
    if ($previous.Package.Identity.Name -cne 'NoiraPlayer.App' -or
        !(Test-Path -LiteralPath (Join-Path $Path 'NoiraPlayer.App.exe') -PathType Leaf)) {
        throw "Refusing to replace an unrecognized layout: $Path"
    }
}

function Copy-PackageFile([string]$SourcePath, [string]$PackagePath, [string]$DestinationRoot) {
    $resolvedSource = [System.Uri]::UnescapeDataString($SourcePath)
    if (-not (Test-Path -LiteralPath $resolvedSource)) {
        throw "Packaged source file not found: $resolvedSource"
    }

    if ([IO.Path]::IsPathRooted($PackagePath) -or $PackagePath -match '(^|[\\/])\.\.([\\/]|$)') {
        throw "Package path must stay inside the new layout: $PackagePath"
    }
    $destinationPath = Join-Path $DestinationRoot $PackagePath
    $destinationDirectory = Split-Path -Parent $destinationPath
    if (-not (Test-Path -LiteralPath $destinationDirectory)) {
        New-Item -ItemType Directory -Force -Path $destinationDirectory | Out-Null
    }

    Copy-Item -LiteralPath $resolvedSource -Destination $destinationPath -Force
}

function Get-MsBuildProperties(
    [string]$Project,
    [string]$Configuration,
    [string]$Platform,
    [string]$MsBuild
) {
    $arguments = @(
        $Project,
        "/p:Configuration=$Configuration",
        "/p:Platform=$Platform",
        "/p:RuntimeIdentifier=win-$Platform",
        "/p:NoiraEnableDv5=$($EnableDv5.IsPresent)",
        '/getProperty:MSBuildProjectName,OutDir,NativeOutputPath,PublishDir,IntermediateOutputPath',
        '/nologo'
    )

    $output = & $MsBuild @arguments

    if ($null -ne $LASTEXITCODE -and $LASTEXITCODE -ne 0) {
        throw "MSBuild property query failed with exit code $LASTEXITCODE"
    }

    return ($output | Out-String | ConvertFrom-Json).Properties
}

# Stage from scratch even for registration. A failed validation must leave NativeAot intact.
if ($useDefaultLayout) {
    $flavor = if ($EnableDv5) { 'Dv5' } else { 'Modern' }
    $layoutRoot = Join-Path $projectDirectory "bin\$flavor\AppxLayouts\$Configuration\$Platform"
    $prefix = if ($ValidateOnly) { 'Validate' } else { 'Register' }
    $LayoutDirectory = Join-Path $layoutRoot "$prefix-$([guid]::NewGuid().ToString('N'))"
}
elseif (-not [IO.Path]::IsPathRooted($LayoutDirectory)) {
    $LayoutDirectory = Join-Path $repoRoot $LayoutDirectory
}
if (Test-Path -LiteralPath $LayoutDirectory) {
    throw "Layout directory already exists: $LayoutDirectory"
}
if (!$ValidateOnly) { Assert-NoiraStopped }

Assert-DotNetSdkSupportsModernNet
$resolvedMsBuildPath = Resolve-ModernMsBuildPath $MsBuildPath

if (-not $SkipBuild) {
    $buildArguments = @(
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        $buildScriptPath,
        '-Configuration',
        $Configuration,
        '-Platform',
        $Platform,
        '-Target',
        'Publish'
    )

    $buildArguments += @('-MsBuildPath', $resolvedMsBuildPath)

    if (!$EnableDv5) { $buildArguments += '-DisableDv5' }
    Invoke-CheckedProcess 'powershell' $buildArguments
}

$properties = Get-MsBuildProperties $projectFullPath $Configuration $Platform $resolvedMsBuildPath
$outDir = $properties.OutDir
$nativeOutputPath = $properties.NativeOutputPath
$publishDir = $properties.PublishDir
$projectName = $properties.MSBuildProjectName

if (-not [System.IO.Path]::IsPathRooted($outDir)) {
    $outDir = Join-Path $projectDirectory $outDir
}
if (-not [System.IO.Path]::IsPathRooted($nativeOutputPath)) {
    $nativeOutputPath = Join-Path $projectDirectory $nativeOutputPath
}
if (-not [System.IO.Path]::IsPathRooted($publishDir)) {
    $publishDir = Join-Path $projectDirectory $publishDir
}

$recipePath = Join-Path $outDir "$projectName.build.appxrecipe"
if (-not (Test-Path -LiteralPath $recipePath)) {
    throw "Modern appx recipe not found: $recipePath. Build the modern project first."
}

$nativeExePath = Join-Path $nativeOutputPath 'NoiraPlayer.App.exe'
if (-not (Test-Path -LiteralPath $nativeExePath)) {
    $nativeExePath = Join-Path $publishDir 'NoiraPlayer.App.exe'
}
if (-not (Test-Path -LiteralPath $nativeExePath)) {
    throw "Native AOT executable not found under $nativeOutputPath or $publishDir."
}

New-Item -ItemType Directory -Path $LayoutDirectory | Out-Null

$recipe = [xml](Get-Content -LiteralPath $recipePath -Encoding UTF8 -Raw)
$manifestItem = @($recipe.Project.ItemGroup.AppXManifest)[0]
if ($null -eq $manifestItem) {
    throw "AppXManifest item not found in recipe: $recipePath"
}

Copy-PackageFile $manifestItem.Include 'AppxManifest.xml' $LayoutDirectory
foreach ($file in @($recipe.Project.ItemGroup.AppxPackagedFile)) {
    if ($null -eq $file -or [string]::IsNullOrWhiteSpace($file.Include)) {
        continue
    }

    $packagePath = $file.PackagePath
    if ([string]::IsNullOrWhiteSpace($packagePath)) {
        continue
    }

    if ($Candidate -and $packagePath -notmatch '^(Assets[\\/]|WebCode[\\/]|resources\.pri$|NoiraPlayer\.Native\.(dll|winmd)$|Microsoft\.UI\.Xaml\.winmd$|Microsoft\.Web\.WebView2\.Core\.dll$|WebView2Loader\.dll$|(avcodec|avformat|avutil|avfilter|avdevice|swresample|swscale)-\d+\.dll$)') {
        continue
    }
    Copy-PackageFile $file.Include $packagePath $LayoutDirectory
}

Copy-Item -LiteralPath $nativeExePath -Destination (Join-Path $LayoutDirectory 'NoiraPlayer.App.exe') -Force
$nativePdbPath = [System.IO.Path]::ChangeExtension($nativeExePath, '.pdb')
if (!$Candidate -and (Test-Path -LiteralPath $nativePdbPath)) {
    Copy-Item -LiteralPath $nativePdbPath -Destination (Join-Path $LayoutDirectory 'NoiraPlayer.App.pdb') -Force
}

$manifestPath = Join-Path $LayoutDirectory 'AppxManifest.xml'
$manifest = [xml](Get-Content -LiteralPath $manifestPath -Encoding UTF8 -Raw)
$application = @($manifest.Package.Applications.Application)[0]
$applicationId = $application.Id
if ([string]::IsNullOrWhiteSpace($applicationId)) {
    $applicationId = 'App'
}

$packageName = $manifest.Package.Identity.Name
$packageVersion = [version]$manifest.Package.Identity.Version
$executable = $application.Executable
$executablePath = Join-Path $LayoutDirectory $executable
if (-not (Test-Path -LiteralPath $executablePath)) {
    throw "Manifest executable not found in staged layout: $executablePath"
}

foreach ($requiredFile in @(
        'NoiraPlayer.Native.dll',
        'NoiraPlayer.Native.winmd',
        'resources.pri',
        'avcodec-62.dll',
        'WebCode\index.html')) {
    $requiredPath = Join-Path $LayoutDirectory $requiredFile
    if (-not (Test-Path -LiteralPath $requiredPath)) {
        throw "Required staged package file not found: $requiredPath"
    }
}

$report = [ordered]@{
    configuration = $Configuration
    platform = $Platform
    projectPath = $projectFullPath
    recipePath = (Resolve-Path -LiteralPath $recipePath).Path
    nativeExePath = (Resolve-Path -LiteralPath $nativeExePath).Path
    layoutDirectory = (Resolve-Path -LiteralPath $LayoutDirectory).Path
    manifestPath = (Resolve-Path -LiteralPath $manifestPath).Path
    packageName = $packageName
    packageVersion = $packageVersion.ToString()
    executable = $executable
    registrationAction = ''
    registered = $false
    launched = $false
}

if ($ValidateOnly) {
    if ($Candidate) {
        $report['priConfig'] = [IO.Path]::GetFullPath(
            (Join-Path $properties.IntermediateOutputPath 'priconfig.xml'), $projectDirectory)
    }
    $report.registrationAction = 'validated'
    $report | ConvertTo-Json -Depth 4
    return
}

$installedPackages = @(Get-AppxPackage -Name $packageName)
$sameVersionPackages = @($installedPackages |
    Where-Object { $null -ne $_.Version -and ([version]$_.Version) -eq $packageVersion })

# Keep the previous layout intact until Windows accepts the replacement.
$backup = $null
$staged = $report.layoutDirectory
try {
    if ($useDefaultLayout) {
        $registeredLayout = Join-Path $layoutRoot 'NativeAot'
        if (Test-Path -LiteralPath $registeredLayout) {
            Assert-NoiraLayout $registeredLayout
            Assert-NoiraStopped
            $backup = Join-Path $layoutRoot "Previous-$([guid]::NewGuid().ToString('N'))"
            [IO.Directory]::Move($registeredLayout, $backup)
        }
        [IO.Directory]::Move($staged, $registeredLayout)
        $report.layoutDirectory = $registeredLayout
        $report.manifestPath = Join-Path $registeredLayout 'AppxManifest.xml'
    }
    Assert-NoiraStopped
    Add-AppxPackage -Register $report.manifestPath
}
catch {
    if ($backup -and (Test-Path -LiteralPath $backup)) {
        # Never move an active layout. A new instance may have started during registration.
        Assert-NoiraStopped
        if ($report.layoutDirectory -eq $registeredLayout) {
            [IO.Directory]::Move($registeredLayout, $staged)
        }
        [IO.Directory]::Move($backup, $registeredLayout)
    }
    throw
}

$package = Get-AppxPackage -Name $packageName | Where-Object {
    ([version]$_.Version) -eq $packageVersion -and $_.InstallLocation -and
    $_.InstallLocation.TrimEnd('\') -ieq $report.layoutDirectory.TrimEnd('\')
} | Select-Object -First 1
if ($null -eq $package) {
    throw "Could not verify the registered package version and layout: $packageName"
}

if ($backup) {
    Assert-NoiraLayout $backup
    Remove-Item -LiteralPath $backup -Recurse -Force
}

$appUserModelId = "$($package.PackageFamilyName)!$applicationId"
$report.registered = $true
$report.registrationAction = if ($sameVersionPackages.Count -gt 0) { 'reregistered' } else { 'registered' }
$report.packageFullName = $package.PackageFullName
$report.packageFamilyName = $package.PackageFamilyName
$report.appUserModelId = $appUserModelId

if ($Launch) {
    Start-Process explorer.exe -ArgumentList "shell:AppsFolder\$appUserModelId"
    $report.launched = $true
}

$report | ConvertTo-Json -Depth 4
