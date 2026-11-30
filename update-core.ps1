Set-StrictMode -Version Latest
$script:NormalSplitRepo = 'mercutov/NormalSplit'

function ConvertTo-NormalSplitVersion {
    param([string]$Tag)
    if ($Tag -notmatch '^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') { throw 'Invalid stable release version.' }
    return [version]($Tag -replace '^v','')
}

function Get-NormalSplitReleaseInfo {
    param($Release)
    if ($Release.draft -or $Release.prerelease) { throw 'Expected a stable published release.' }
    $version = (ConvertTo-NormalSplitVersion $Release.tag_name).ToString()
    $name = 'normal-split-v' + $version + '-windows.zip'
    $baseUrl = 'https://github.com/' + $script:NormalSplitRepo + '/releases/download/v' + $version + '/'
    $asset = @($Release.assets | Where-Object name -eq $name)
    $checksum = @($Release.assets | Where-Object name -eq 'SHA256SUMS.txt')
    if ($asset.Count -ne 1 -or $checksum.Count -ne 1) { throw 'Release package or checksum is missing.' }
    if ($asset[0].browser_download_url -cne ($baseUrl + $name) -or $checksum[0].browser_download_url -cne ($baseUrl + 'SHA256SUMS.txt')) {
        throw 'Unexpected download URL.'
    }
    return [pscustomobject]@{ Version=$version; Name=$name; Asset=$asset[0]; Checksum=$checksum[0] }
}

function Assert-NormalSplitArchive {
    param([string]$ArchivePath)
    Add-Type -AssemblyName System.IO.Compression
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $archive = [IO.Compression.ZipFile]::OpenRead($ArchivePath)
    try {
        $seen = @{}
        $total = 0L
        foreach ($entry in $archive.Entries) {
            $name = $entry.FullName.Replace('\','/')
            if ($name.StartsWith('/') -or $name.Contains(':') -or @($name.Split('/') | Where-Object { $_ -eq '..' }).Count -gt 0) {
                throw 'Archive contains an unsafe path.'
            }
            if ($seen.ContainsKey($name)) { throw 'Archive contains duplicate paths.' }
            $seen[$name] = $true
            $total += $entry.Length
            if ($total -gt 50MB) { throw 'Archive is larger than expected.' }
        }
        if (-not $seen.ContainsKey('manifest.json')) { throw 'Archive root manifest is missing.' }
    } finally { $archive.Dispose() }
}

function Save-NormalSplitRelease {
    param($Info, [string]$StagingRoot)
    New-Item -ItemType Directory -Path $StagingRoot -Force | Out-Null
    $archivePath = Join-Path $StagingRoot $Info.Name
    $checksumPath = Join-Path $StagingRoot 'SHA256SUMS.txt'
    Invoke-WebRequest -Uri $Info.Asset.browser_download_url -OutFile $archivePath -UseBasicParsing -TimeoutSec 180
    Invoke-WebRequest -Uri $Info.Checksum.browser_download_url -OutFile $checksumPath -UseBasicParsing -TimeoutSec 60
    $line = @(Get-Content -LiteralPath $checksumPath | Where-Object { $_ -match ('^[a-fA-F0-9]{64}  ' + [regex]::Escape($Info.Name) + '$') })
    if ($line.Count -ne 1) { throw 'Checksum entry is missing or ambiguous.' }
    $expected = $line[0].Substring(0,64)
    $actual = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash
    if ($actual -ine $expected) { throw 'SHA-256 verification failed. Nothing was installed.' }
    if ($Info.Asset.PSObject.Properties['digest'] -and $Info.Asset.digest) {
        if ($Info.Asset.digest -ine ('sha256:' + $actual)) { throw 'GitHub asset digest does not match.' }
    }
    Assert-NormalSplitArchive $archivePath
    $package = Join-Path $StagingRoot 'package'
    if (Test-Path -LiteralPath $package) { throw 'Staging package already exists; choose a fresh staging directory.' }
    Expand-Archive -LiteralPath $archivePath -DestinationPath $package
    $manifest = Get-NormalSplitManifest $package
    if ($manifest.version -cne $Info.Version) { throw 'Archive version differs from the release tag.' }
    return $package
}
