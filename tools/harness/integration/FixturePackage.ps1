function Get-PCIntegrationPackage {
    param([switch]$Optional)
    $Package = Get-AppxPackage -Name Noira.Integration -ErrorAction Stop
    if (!$Package -and $Optional) { return }
    $family = $Package.PackageFamilyName
    # Also loaded by Windows PowerShell 5.1 for WinRT protection.
    $prefix = (Resolve-Path "$PSScriptRoot\..\..\..").Path.TrimEnd('\') + '\'
    $layout = if ($Package.InstallLocation) { [IO.Path]::GetFullPath($Package.InstallLocation).TrimEnd('\') }
    if (@($Package).Count -ne 1 -or !$Package.IsDevelopmentMode -or $family -notmatch '^Noira\.Integration_[a-z0-9]{13}$' -or
        !$layout -or !$layout.StartsWith($prefix,[StringComparison]::OrdinalIgnoreCase) -or
        $layout.Substring($prefix.Length) -notmatch
            '^src\\NoiraPlayer\.App\\bin\\(Dv5|Modern)\\AppxLayouts\\Debug\\x64\\Integration-[0-9a-f]{32}$') {
        throw 'Expected this worktree''s isolated integration package.'
    }
    return $Package
}

# Only an isolated local fixture may change Windows loopback access.
# The per-run receipt records ownership across the two PowerShell processes.
function Set-FixtureLoopback($Package, [guid]$Run, [switch]$Restore) {
    $family = $Package.PackageFamilyName
    $receipt = Join-Path $env:LOCALAPPDATA "Packages\$family\LocalState\fixture-$($Run.ToString('N')).loopback"
    if ($Restore) {
        if (!(Test-Path -LiteralPath $receipt)) { return }
        CheckNetIsolation.exe LoopbackExempt -d "-n=$family" | Out-Null
        if ($LASTEXITCODE) { throw 'Could not restore the development loopback exemption.' }
        Remove-Item -LiteralPath $receipt
        return
    }
    $existing = CheckNetIsolation.exe LoopbackExempt -s | Select-String -Pattern ("(?<![\w.])" + [regex]::Escape($family) + "(?![\w.])")
    if ($LASTEXITCODE) { throw 'Cannot read development loopback state.' }
    if ($existing) { return }
    New-Item -ItemType File -Path $receipt -ErrorAction Stop | Out-Null
    CheckNetIsolation.exe LoopbackExempt -a "-n=$family" | Out-Null
    if ($LASTEXITCODE) { throw 'Loopback not available for the integration package.' }
}
