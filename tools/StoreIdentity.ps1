# Operate only on the staged copy. Debug registration and the tracked
# development identity must never point to a customer's Store installation.
function Read-NoiraStoreIdentity([string]$Path) {
    $value = Get-Content -LiteralPath $Path -Encoding UTF8 -Raw | ConvertFrom-Json -AsHashtable
    if ($value -isnot [System.Collections.IDictionary] -or
        ($value.Keys | Sort-Object) -join ',' -cne 'Name,Publisher,PublisherDisplayName,Version') {
        throw 'Expected Name, Publisher, PublisherDisplayName and Version from Partner Center'
    }
    foreach ($key in $value.Keys) {
        $field = $value[$key]
        if ($field -isnot [string] -or !$field.Trim() -or $field.Trim() -cne $field -or $field -match '\p{Cc}') {
            throw "Invalid Store field: $key"
        }
    }
    if ($value.Name -notmatch '^[a-zA-Z0-9.-]{3,50}$' -or $value.Name -eq 'NoiraPlayer.App' -or
        $value.Publisher -notmatch '^CN=.+' -or $value.Publisher -eq 'CN=NoiraPlayer' -or
        $value.PublisherDisplayName -eq 'Personal' -or $value.PublisherDisplayName.Length -gt 256) {
        throw 'Invalid or placeholder Partner Center identity'
    }
    Assert-NoiraStoreVersion $value.Version
    return $value
}

function Assert-NoiraStoreVersion([string]$Number) {
    if ($Number -notmatch '^[1-9][0-9]{0,4}\.(0|[1-9][0-9]{0,4})\.(0|[1-9][0-9]{0,4})\.0\z' -or
        ([version]$Number).Major -gt 65535 -or ([version]$Number).Minor -gt 65535 -or
        ([version]$Number).Build -gt 65535) {
        throw 'Use a UWP Store version with a positive major, components <=65535 and fourth component 0'
    }
}

function Set-NoiraStoreVersion($Identity, [string]$Number) {
    Assert-NoiraStoreVersion $Number
    if ([version]$Number -lt [version]$Identity.Version) { throw 'Version below configured baseline' }
    $Identity.Version = $Number
}

function Set-NoiraCandidateIdentity([xml]$Document, $Identity) {
    foreach ($key in 'Name','Publisher','Version') {
        $Document.Package.Identity.SetAttribute($key, $Identity[$key])
    }
    $Document.Package.Properties.PublisherDisplayName = $Identity.PublisherDisplayName
    $Document.Package.Properties.DisplayName = 'Noira Player'
    $Document.Package.Applications.Application.VisualElements.SetAttribute('DisplayName','Noira Player')
}

function Assert-NoiraCandidateManifest([xml]$Document, $Identity) {
    $package = $Document.Package
    if ($Identity -and ($package.Identity.Name -cne $Identity.Name -or
        $package.Identity.Publisher -cne $Identity.Publisher -or
        $package.Identity.Version -cne $Identity.Version -or
        $package.Properties.PublisherDisplayName -cne $Identity.PublisherDisplayName -or
        $package.Properties.DisplayName -cne 'Noira Player' -or
        $package.Applications.Application.VisualElements.DisplayName -cne 'Noira Player')) {
        throw 'Packaged identity differs from the supplied Partner Center identity'
    }
    $device = @($package.Dependencies.TargetDeviceFamily)
    $apps = @($package.Applications.Application)
    if ($device.Count -ne 1 -or $device[0].Name -cne 'Windows.Universal' -or
        [version]$device[0].MinVersion -gt [version]$device[0].MaxVersionTested -or
        $apps.Count -ne 1 -or $apps[0].EntryPoint -cne 'NoiraPlayer.App.App' -or
        $apps[0].Executable -cne 'NoiraPlayer.App.exe' -or $package.Identity.ProcessorArchitecture -cne 'x64') {
        throw 'Unexpected Xbox UWP target family, architecture or activation entry point'
    }
}

# Compare the full resource tree, including embedded XBF. Only the package
# namespace and its derived map checksum may change when reindexing.
function Get-NoiraResourceContent([xml]$Dump, [string]$PackageName) {
    $maps = @($Dump.SelectNodes('/PriInfo/ResourceMap'))
    $map = $maps[0]
    if ($maps.Count -ne 1 -or $map.name -cne $PackageName -or $map.primary -cne 'true' -or
        $map.uniqueName -cne "ms-appx://$PackageName/") { throw 'PRI identity differs from manifest' }
    $resources = @($map.SelectNodes('.//NamedResource'))
    if (!$resources.Count -or $resources.Count -ne [int]$map.VersionInfo.numItems) { throw 'Incomplete resource index' }
    $prefix = "ms-resource://$PackageName/"
    foreach ($item in $resources) {
        if (!$item.uri.StartsWith($prefix,[StringComparison]::Ordinal)) { throw 'Wrong package in resource URI' }
        $item.SetAttribute('uri',$item.uri.Substring($prefix.Length))
    }
    $map.RemoveAttribute('name')
    $map.RemoveAttribute('uniqueName')
    $map.VersionInfo.RemoveAttribute('checksum')
    return $Dump.OuterXml
}
