$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
. (Join-Path $repo 'install-core.ps1')
. (Join-Path $repo 'update-core.ps1')
function Assert-True($Condition, [string]$Message) { if (-not $Condition) { throw $Message } }
function Assert-Throws([scriptblock]$Action, [string]$Message) {
    $failed = $false
    try { & $Action } catch { $failed = $true }
    Assert-True $failed $Message
}
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('NormalSplit-tests-' + [guid]::NewGuid().ToString('N'))
$infoDir = Join-Path $testRoot 'Adobe/UXP/PluginsInfo/v1'
New-Item -ItemType Directory -Path $infoDir -Force | Out-Null
$infoPath = Join-Path $infoDir 'premierepro.json'
$fixture = '{"customRootField":"keep","plugins":[{"pluginId":"other.plugin","path":"other","customField":42}]}'
[IO.File]::WriteAllText($infoPath,$fixture)
$dest = Install-NormalSplit -SourcePath $repo -AppDataRoot $testRoot
$actual = Get-Content -LiteralPath $infoPath -Raw | ConvertFrom-Json
Assert-True ($actual.plugins.Count -eq 2) 'Other plugin was lost.'
Assert-True ($actual.customRootField -eq 'keep') 'Unknown registry root field was lost.'
Assert-True ($actual.plugins[0].customField -eq 42) 'Unknown plugin field was lost.'
Assert-True ($actual.plugins[1].versionString -eq (Get-NormalSplitManifest $repo).version) 'Wrong version.'
Assert-True ((Get-FileHash -LiteralPath (Join-Path $repo 'main.js')).Hash -eq (Get-FileHash -LiteralPath (Join-Path $dest 'main.js')).Hash) 'Runtime was not copied exactly.'
$null = Install-NormalSplit -SourcePath $repo -AppDataRoot $testRoot
Assert-True (@(Get-ChildItem -LiteralPath (Join-Path $testRoot 'NormalSplit/backups') -Directory).Count -eq 1) 'Same-version reinstall did not back up the old directory.'
[IO.File]::WriteAllText($infoPath,'{broken')
Assert-Throws { $null = Install-NormalSplit -SourcePath $repo -AppDataRoot $testRoot } 'Malformed registry was silently replaced.'
Assert-True ((Get-Content -LiteralPath $infoPath -Raw) -eq '{broken') 'Malformed registry changed.'
Assert-Throws { Assert-NormalSplitChildPath 'C:/outside' $testRoot } 'Out-of-root destination was allowed.'
Assert-Throws { ConvertTo-NormalSplitVersion 'v0.6.0-beta' } 'Prerelease version was allowed.'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$badZip = Join-Path $testRoot 'bad.zip'
$zip = [IO.Compression.ZipFile]::Open($badZip,[IO.Compression.ZipArchiveMode]::Create)
$null = $zip.CreateEntry('../escape.ps1')
$null = $zip.CreateEntry('manifest.json')
$zip.Dispose()
Assert-Throws { Assert-NormalSplitArchive $badZip } 'ZIP path traversal was allowed.'
foreach ($scriptFile in Get-ChildItem -LiteralPath $repo -Filter '*.ps1' -Recurse) {
    $parseErrors = $null; $tokens = $null
    $null = [Management.Automation.Language.Parser]::ParseFile($scriptFile.FullName,[ref]$tokens,[ref]$parseErrors)
    Assert-True ($parseErrors.Count -eq 0) ('PowerShell syntax error in ' + $scriptFile.Name)
}
Write-Host ('Installer and archive validation passed. Fixtures: ' + $testRoot)
