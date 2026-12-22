# Offline fixtures only. No credentials, registration or Partner Center access.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\StoreIdentity.ps1"
$fixture = Join-Path ([IO.Path]::GetTempPath()) ("noira-" + [guid]::NewGuid().ToString('N') + ".json")
try {
    $sample = @{Name='Fixture.Media'; Publisher='CN=Example'; PublisherDisplayName='Example & Co'; Version='1.2.3.0'}
    $sample | ConvertTo-Json | Set-Content -LiteralPath $fixture -Encoding utf8
    $identity = Read-NoiraStoreIdentity $fixture
    Set-NoiraStoreVersion $identity '1.2.10.0'
    if ($identity.Version -cne '1.2.10.0' -or (Read-NoiraStoreIdentity $fixture).Version -cne '1.2.3.0') {
        throw 'Version override failed or modified the identity file'
    }
    foreach ($invalidVersion in '1.2.9.0','1.2.10.1','1.2.65536.0','1.02.11.0','1.2.12') {
        $caught = $false
        try { Set-NoiraStoreVersion $identity $invalidVersion } catch { $caught = $true }
        if (!$caught) { throw 'Invalid Store version accepted' }
    }
    [xml]$manifest = Get-Content "$PSScriptRoot\..\src\NoiraPlayer.App\Package.appxmanifest" -Raw
    $manifest.Package.Identity.SetAttribute('ProcessorArchitecture','x64')
    $manifest.Package.Applications.Application.Executable = 'NoiraPlayer.App.exe'
    Set-NoiraCandidateIdentity $manifest $identity
    Assert-NoiraCandidateManifest ([xml]$manifest.OuterXml) $identity
    foreach ($element in $manifest.Package.Properties,$manifest.Package.Applications.Application.VisualElements) {
        if ($element.DisplayName -cne 'Noira Player') { throw 'Missing reserved Store name' }
        $element.DisplayName = 'Noira'
        $caught = $false
        try { Assert-NoiraCandidateManifest $manifest $identity } catch { $caught = $true }
        if (!$caught) { throw 'Accepted a stale Store name' }
        $element.DisplayName = 'Noira Player'
    }
    $pri = '<PriInfo><ResourceMap name="Fixture.Media" primary="true" uniqueName="ms-appx://Fixture.Media/"><VersionInfo checksum="1" numItems="1"/><NamedResource uri="ms-resource://Fixture.Media/Files/App.xbf"><Base64Value>AA==</Base64Value></NamedResource></ResourceMap></PriInfo>'
    $baseline = Get-NoiraResourceContent ([xml]$pri) $identity.Name
    $renamed = $pri.Replace('Fixture.Media','Other.Name').Replace('checksum="1"','checksum="2"')
    if ($baseline -cne (Get-NoiraResourceContent ([xml]$renamed) 'Other.Name') -or
        $baseline -ceq (Get-NoiraResourceContent ([xml]$pri.Replace('AA==','AQ==')) $identity.Name)) {
        throw 'Resource comparison ignores content or fails on a renamed map'
    }
    foreach ($broken in $renamed,$pri.Replace('ms-resource://Fixture.Media','ms-resource://Other.Name'),$pri.Replace('numItems="1"','numItems="2"')) {
        $caught = $false
        try { Get-NoiraResourceContent ([xml]$broken) $identity.Name | Out-Null } catch { $caught = $true }
        if (!$caught) { throw 'Accepted mismatched resource index' }
    }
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
