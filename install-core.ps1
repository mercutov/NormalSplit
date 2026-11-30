# Windows PowerShell 5.1 compatible. Keep source ASCII; manifest carries Unicode.
Set-StrictMode -Version Latest

function Assert-NormalSplitChildPath {
    param([string]$Path, [string]$Root)
    $full = [IO.Path]::GetFullPath($Path)
    $base = [IO.Path]::GetFullPath($Root).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
    if (-not $full.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) {
        throw "Path is outside the intended directory: $full"
    }
    return $full
}

function Get-NormalSplitManifest {
    param([string]$SourcePath)
    $manifest = Get-Content -LiteralPath (Join-Path $SourcePath 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.id -ne 'com.imerc.splitstack' -or $manifest.version -notmatch '^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$') {
        throw 'Invalid Normal Split manifest.'
    }
    return $manifest
}

function Install-NormalSplit {
    param([Parameter(Mandatory=$true)][string]$SourcePath,
          [Parameter(Mandatory=$true)][string]$AppDataRoot)
    $manifest = Get-NormalSplitManifest $SourcePath
    $runtimeFiles = @('manifest.json','main.js','index.html','styles.css','split-layouts.js',
        'release-info.js','updater.js','install.ps1','install.cmd','install-core.ps1',
        'update.ps1','update.cmd','update-core.ps1','README.md')
    foreach ($file in $runtimeFiles) {
        if (-not (Test-Path -LiteralPath (Join-Path $SourcePath $file) -PathType Leaf)) { throw "Missing package file: $file" }
    }
    if (-not (Test-Path -LiteralPath (Join-Path $SourcePath 'icons') -PathType Container)) { throw 'Missing icons folder.' }

    $external = Join-Path $AppDataRoot 'Adobe/UXP/Plugins/External'
    $infoDir = Join-Path $AppDataRoot 'Adobe/UXP/PluginsInfo/v1'
    $infoPath = Join-Path $infoDir 'premierepro.json'
    $folderName = $manifest.id + '_' + $manifest.version
    $destination = Assert-NormalSplitChildPath (Join-Path $external $folderName) $external
    $stamp = (Get-Date -Format 'yyyyMMdd-HHmmss') + '-' + [guid]::NewGuid().ToString('N')
    $stage = Assert-NormalSplitChildPath (Join-Path $external ('.normal-split-' + $stamp)) $external
    $backupRoot = Join-Path $AppDataRoot 'NormalSplit/backups'
    $backup = Assert-NormalSplitChildPath (Join-Path $backupRoot ($folderName + '-' + $stamp)) $backupRoot

    # Parse first. Never silently overwrite an unreadable registry or other plugins.
    $registry = [pscustomobject]@{ plugins = @() }
    if (Test-Path -LiteralPath $infoPath) {
        $registry = Get-Content -LiteralPath $infoPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if (-not $registry -or -not $registry.PSObject.Properties['plugins']) { throw 'Invalid premierepro.json; left untouched.' }
    }
    $otherPlugins = @($registry.plugins | Where-Object { $_ -and $_.pluginId -ne $manifest.id })
    $entry = [pscustomobject]@{
        hostMinVersion = $manifest.host.minVersion
        name = $manifest.name
        path = '$localPlugins\External\' + $folderName
        pluginId = $manifest.id
        status = 'enabled'
        type = 'uxp'
        versionString = $manifest.version
    }
    $registry.plugins = @($otherPlugins) + @($entry)
    $json = $registry | ConvertTo-Json -Depth 40 -Compress
    New-Item -ItemType Directory -Path $external,$infoDir,$backupRoot -Force | Out-Null
    New-Item -ItemType Directory -Path $stage | Out-Null
    foreach ($file in $runtimeFiles) { Copy-Item -LiteralPath (Join-Path $SourcePath $file) -Destination $stage }
    Copy-Item -LiteralPath (Join-Path $SourcePath 'icons') -Destination $stage -Recurse
    foreach ($file in $runtimeFiles) {
        if ((Get-FileHash -LiteralPath (Join-Path $SourcePath $file)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $stage $file)).Hash) {
            throw "Copy verification failed: $file"
        }
    }

    $oldMoved = $false
    $newMoved = $false
    try {
        if (Test-Path -LiteralPath $destination) {
            # Both fully resolved paths are checked before moving a directory.
            $null = Assert-NormalSplitChildPath $destination $external
            $null = Assert-NormalSplitChildPath $backup $backupRoot
            Move-Item -LiteralPath $destination -Destination $backup
            $oldMoved = $true
        }
        Move-Item -LiteralPath $stage -Destination $destination
        $newMoved = $true
        $registryTemp = Join-Path $infoDir ('premierepro-' + $stamp + '.tmp')
        [IO.File]::WriteAllText($registryTemp, $json, [Text.UTF8Encoding]::new($false))
        if (Test-Path -LiteralPath $infoPath) {
            [IO.File]::Replace($registryTemp, $infoPath, (Join-Path $backupRoot ('premierepro-' + $stamp + '.json')))
        } else {
            [IO.File]::Move($registryTemp, $infoPath)
        }
    } catch {
        # Keep a failed new version for diagnostics and restore the old directory.
        if ($newMoved) {
            $failed = Assert-NormalSplitChildPath (Join-Path $backupRoot ('failed-' + $stamp)) $backupRoot
            Move-Item -LiteralPath $destination -Destination $failed
        }
        if ($oldMoved) { Move-Item -LiteralPath $backup -Destination $destination }
        throw
    }
    Write-Host ('Installed Normal Split ' + $manifest.version + ' into ' + $destination)
    return $destination
}
