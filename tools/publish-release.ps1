$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot -Parent
Push-Location $repo
try {
    $dirty = @(git status --porcelain)
    if ($LASTEXITCODE -ne 0 -or $dirty.Count -ne 0) { throw 'Commit all source changes before publishing.' }
    $version = (Get-Content manifest.json -Raw | ConvertFrom-Json).version
    $packageVersion = (Get-Content package.json -Raw | ConvertFrom-Json).version
    if ($version -ne $packageVersion) { throw 'Manifest/package version mismatch.' }
    $tag = 'v' + $version
    npm test
    if ($LASTEXITCODE -ne 0) { throw 'JavaScript tests failed.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File tests/install.test.ps1
    if ($LASTEXITCODE -ne 0) { throw 'Installer tests failed.' }
    $output = Join-Path ([IO.Path]::GetTempPath()) ('NormalSplit-release-' + [guid]::NewGuid().ToString('N'))
    & (Join-Path $PSScriptRoot 'build-release.ps1') -OutputDirectory $output
    git push origin main
    if ($LASTEXITCODE -ne 0) { throw 'Source push failed.' }
    git tag $tag
    if ($LASTEXITCODE -ne 0) { throw 'Tag already exists or could not be created.' }
    git push origin $tag
    if ($LASTEXITCODE -ne 0) { throw 'Tag push failed.' }
    $archive = Join-Path $output ('normal-split-' + $tag + '-windows.zip')
    gh release create $tag $archive (Join-Path $output 'SHA256SUMS.txt') --repo mercutov/NormalSplit --verify-tag --title ('Normal Split ' + $tag) --notes-file CHANGELOG.md
    if ($LASTEXITCODE -ne 0) { throw 'Release publication failed. Tag is present; inspect GitHub before retrying.' }
} finally { Pop-Location }
