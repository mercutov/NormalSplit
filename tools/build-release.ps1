param([string]$OutputDirectory = (Join-Path (Split-Path $PSScriptRoot -Parent) 'dist'))
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
$manifest = Get-Content -LiteralPath (Join-Path $repo 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $manifest.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Invalid manifest version.' }
$stage = Join-Path ([IO.Path]::GetTempPath()) ('NormalSplit-build-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $stage,$OutputDirectory -Force | Out-Null
$files = @('manifest.json','main.js','index.html','styles.css','split-layouts.js','release-info.js','updater.js',
    'install.ps1','install.cmd','install-core.ps1','update.ps1','update.cmd','update-core.ps1','README.md','CHANGELOG.md',
    'enable-developer-mode.cmd','enable-developer-mode.ps1')
foreach ($file in $files) { Copy-Item -LiteralPath (Join-Path $repo $file) -Destination $stage }
Copy-Item -LiteralPath (Join-Path $repo 'icons') -Destination $stage -Recurse
$name = 'normal-split-v' + $version + '-windows.zip'
$zip = Join-Path $OutputDirectory $name
if (Test-Path -LiteralPath $zip) { throw "Release archive already exists: $zip" }
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zip -CompressionLevel Optimal
$hash = (Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash.ToLowerInvariant()
[IO.File]::WriteAllText((Join-Path $OutputDirectory 'SHA256SUMS.txt'),($hash + '  ' + $name + "`n"),[Text.UTF8Encoding]::new($false))
Write-Host $zip
