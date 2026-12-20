# Inputs approved for the local x64 candidate. Never execute packaged code to inspect it.
function Get-NoiraStoreDependencies([string]$Root) {
    $native = Join-Path $Root 'src\NoiraPlayer.Native'
    $web = Join-Path $Root 'src\NoiraPlayer.Web'
    $assets = Get-Content -Raw -LiteralPath "$Root\src\NoiraPlayer.App\obj\Modern\project.assets.json" | ConvertFrom-Json
    $packages = ([xml](Get-Content -Raw -LiteralPath "$native\packages.config")).packages.package
    $versions = [ordered]@{}
    $notices = [ordered]@{ 'LICENSE' = "$Root\LICENSE"; 'NOTICE.md' = "$Root\NOTICE.md" }
    $binaries = [ordered]@{}

    function Resolve-Package([string]$Name) {
        $libraries = @($assets.libraries.PSObject.Properties | Where-Object Name -like "$Name/*")
        if ($libraries.Count -eq 1) {
            $versions[$Name] = $libraries[0].Name.Split('/')[1]
            $relative = $libraries[0].Value.path
        } else {
            $dependency = @($assets.project.frameworks.PSObject.Properties.Value.downloadDependencies |
                Where-Object name -eq $Name)
            if ($dependency.Count -ne 1) { throw "Missing or ambiguous dependency $Name" }
            $versions[$Name] = $dependency[0].version.TrimStart('[').Split(',')[0]
            $relative = "$Name\$($versions[$Name])"
        }
        foreach ($folder in $assets.packageFolders.PSObject.Properties.Name) {
            $path = Join-Path $folder $relative
            if (Test-Path -LiteralPath $path -PathType Container) { return $path }
        }
        throw "Package not restored: $Name"
    }

    $wv = Resolve-Package 'Microsoft.Web.WebView2'
    $ui = Resolve-Package 'Microsoft.UI.Xaml'
    $cs = Resolve-Package 'Microsoft.Windows.CsWinRT'
    $runtime = Resolve-Package 'Microsoft.NETCore.App.Runtime.NativeAOT.win-x64'
    $binaries['WebView2Loader.dll'] = "$wv\runtimes\win-x64\native\WebView2Loader.dll"
    $binaries['Microsoft.Web.WebView2.Core.dll'] = "$wv\runtimes\win-x64\native_uap\Microsoft.Web.WebView2.Core.dll"
    $binaries['Microsoft.UI.Xaml.winmd'] = "$ui\lib\uap10.0\Microsoft.UI.Xaml.winmd"
    $notices['WebView2-LICENSE.txt'] = "$wv\LICENSE.txt"
    $notices['WebView2-NOTICE.txt'] = "$wv\NOTICE.txt"
    $notices['WinUI-LICENSE.txt'] = "$ui\license.txt"
    $notices['CsWinRT-LICENSE.txt'] = "$cs\LICENSE"
    $notices['CsWinRT-NOTICE.txt'] = "$cs\NOTICE.txt"
    $notices['dotnet-LICENSE.txt'] = "$runtime\LICENSE.TXT"
    $notices['dotnet.txt'] = "$runtime\THIRD-PARTY-NOTICES.TXT"
    foreach ($package in $packages) {
        $versions[$package.id] = $package.version
        $path = "$native\packages\$($package.id).$($package.version)"
        switch ($package.id) {
            'Microsoft.Windows.CppWinRT' { $notices['CppWinRT-LICENSE.txt'] = "$path\LICENSE" }
            'FFmpegInteropX.UWP.FFmpeg' { $ffmpeg = "$path\$($package.id).$($package.version).nupkg" }
            default { throw "Review new native package: $($package.id)" }
        }
    }

    $lock = Get-Content -Raw -LiteralPath "$web\package-lock.json" | ConvertFrom-Json -AsHashtable
    $norigin = '@noriginmedia/norigin-spatial-navigation'
    foreach ($entry in $lock.packages.GetEnumerator()) {
        if (!$entry.Key -or $entry.Value.dev) { continue }
        $name = $entry.Key -replace '^node_modules/', ''
        if ($name -cin @('react','react-dom','lucide-react','scheduler','lodash-es')) {
            $notices["Web/$name.txt"] = "$web\node_modules\$name\LICENSE"
        } elseif ($name -cnotin @($norigin,"$norigin-react","$norigin-core")) {
            throw "Review new Web dependency: $name"
        }
        $expected = if ($name -eq 'lucide-react') { 'ISC' } else { 'MIT' }
        $installed = Get-Content -Raw -LiteralPath "$web\$($entry.Key)\package.json" | ConvertFrom-Json
        if ($installed.name -cne $name -or $installed.version -cne $entry.Value.version -or
            $entry.Value.license -cne $expected -or $installed.license -cne $expected) {
            throw "Dependency or license mismatch: $name"
        }
        $versions[$name] = $installed.version
    }
    if (!$versions.Contains($norigin) -or !$versions.Contains('Microsoft.Windows.CppWinRT')) {
        throw 'Missing known dependency'
    }
    [pscustomobject]@{ Versions=$versions; Notices=$notices; Binaries=$binaries; FFmpeg=$ffmpeg }
}

# Compare against the original archive, not a second copy of the loose build output.
function Get-NoiraFFmpegEntries([string]$Archive) {
    $expected = 'EB6C4B87DF76916663D975F3FF78C64B4764C8C9A4AB4089B63470730A24D1F1'
    if ((Get-FileHash -LiteralPath $Archive).Hash -ne $expected) { throw 'Review changed FFmpeg distribution' }
    $zip = [IO.Compression.ZipFile]::OpenRead($Archive)
    try {
        foreach ($entry in $zip.Entries) {
            if ($entry.FullName -cmatch '^licenses/[^/]+\.txt$') { $relative = "Licenses/FFmpeg/$($entry.Name)" }
            elseif ($entry.FullName -cmatch '^runtimes/win-x64/native/[^/]+\.dll$') { $relative = $entry.Name }
            else { continue }
            $stream = $entry.Open()
            try {
                [pscustomobject]@{ Relative=$relative; Hash=(Get-FileHash -InputStream $stream).Hash }
            } finally { $stream.Dispose() }
        }
    } finally { $zip.Dispose() }
}

function Test-NoiraStoreDependencies([string]$Verify, $Dependencies, [array]$FFmpegEntries) {
    $hashes = [ordered]@{}
    foreach ($entry in $Dependencies.Notices.GetEnumerator()) {
        $hashes["Licenses/$($entry.Key)"] = (Get-FileHash -LiteralPath $entry.Value).Hash
    }
    foreach ($entry in $Dependencies.Binaries.GetEnumerator()) {
        $hashes[$entry.Key] = (Get-FileHash -LiteralPath $entry.Value).Hash
    }
    foreach ($entry in $FFmpegEntries) { $hashes.Add($entry.Relative, $entry.Hash) }
    foreach ($entry in $hashes.GetEnumerator()) {
        $file = Get-Item -LiteralPath (Join-Path $Verify $entry.Key) -ErrorAction Stop
        if (!$file.Length -or (Get-FileHash -LiteralPath $file.FullName).Hash -ne $entry.Value) {
            throw "Mismatched package dependency: $($entry.Key)"
        }
    }
    # Reject additional DLLs, metadata or notices not accounted for by the inventory.
    foreach ($file in Get-ChildItem -LiteralPath $Verify -Recurse -File) {
        $key = [IO.Path]::GetRelativePath($Verify,$file.FullName).Replace('\','/')
        if ($key -in @('NoiraPlayer.Native.dll','NoiraPlayer.Native.winmd','NoiraPlayer.App.exe')) { continue }
        if ($key -match '^Licenses/|\.(dll|exe|winmd)$' -and !$hashes.Contains($key)) {
            throw "Unreviewed package file: $key"
        }
    }
    [ordered]@{ versions=$Dependencies.Versions; files=$hashes }
}
