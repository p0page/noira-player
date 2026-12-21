# Offline fixtures only. No credentials, registration or Partner Center access.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\StoreIdentity.ps1"
$fixture = Join-Path ([IO.Path]::GetTempPath()) ("noira-" + [guid]::NewGuid().ToString('N') + ".json")
try {
    $sample = @{Name='Fixture.Media'; Publisher='CN=Example'; PublisherDisplayName='Example & Co'; Version='1.2.3.0'}
    $sample | ConvertTo-Json | Set-Content -LiteralPath $fixture -Encoding utf8
    $identity = Read-NoiraStoreIdentity $fixture
    [xml]$manifest = Get-Content "$PSScriptRoot\..\src\NoiraPlayer.App\Package.appxmanifest" -Raw
    $manifest.Package.Identity.SetAttribute('ProcessorArchitecture','x64')
    $manifest.Package.Applications.Application.Executable = 'NoiraPlayer.App.exe'
    Set-NoiraCandidateIdentity $manifest $identity
    Assert-NoiraCandidateManifest ([xml]$manifest.OuterXml) $identity
    $manifest.Package.Dependencies.TargetDeviceFamily.Name = 'Windows.Desktop'
    $caught = $false
    try { Assert-NoiraCandidateManifest $manifest $identity } catch { $caught = $true }
    if (!$caught) { throw 'Accepted desktop-only package' }
    foreach ($invalid in @(@{Version='1.0.0.1'},@{Version='65536.0.0.0'},@{Version='0.1.2.0'},
            @{Name='NoiraPlayer.App'},@{Publisher='CN=NoiraPlayer'},@{UnexpectedField='unexpected'})) {
        $bad = $sample.Clone()
        foreach ($key in $invalid.Keys) { $bad[$key] = $invalid[$key] }
        $bad | ConvertTo-Json | Set-Content -LiteralPath $fixture -Encoding utf8
        $caught = $false
        try { Read-NoiraStoreIdentity $fixture | Out-Null } catch { $caught = $true }
        if (!$caught) { throw 'Accepted invalid identity fixture' }
    }
    Write-Output 'Store identity and target tests passed.'
} finally {
    Remove-Item -LiteralPath $fixture -ErrorAction SilentlyContinue
}
