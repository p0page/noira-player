# Used by both PowerShell 7 and the Windows PowerShell WinRT helper.
function Get-FixturePackage {
    $package = @(Get-AppxPackage -Name NoiraPlayer.App -ErrorAction Stop)
    if ($package.Count -ne 1) { throw 'Expected one registered Noira Debug layout.' }
    $package = $package[0]
    $root = (Resolve-Path -LiteralPath "$PSScriptRoot\..\..\..").Path
    $expected = Join-Path $root 'src\NoiraPlayer.App\bin\Dv5\AppxLayouts\Debug\x64\NativeAot'
    if (!$package.IsDevelopmentMode -or $package.PackageFamilyName -notmatch '^NoiraPlayer\.App_[a-z0-9]{13}$' -or
        !$package.InstallLocation -or [IO.Path]::GetFullPath($package.InstallLocation).TrimEnd('\') -ine $expected) {
        throw 'This fixture requires the ordinary Debug layout from this worktree.'
    }
    return $package
}

function Assert-FixtureLoopback($Package) {
    # Read only. Never grant or revoke a network exemption on the user's app.
    $pattern = '(?<![\w.])' + [regex]::Escape($Package.PackageFamilyName) + '(?![\w.])'
    $match = CheckNetIsolation.exe LoopbackExempt -s | Select-String -Pattern $pattern
    if ($LASTEXITCODE -ne 0 -or !$match) { throw 'Debug fixture loopback is unavailable.' }
}
