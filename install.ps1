param([string]$SourcePath = $PSScriptRoot)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'install-core.ps1')
if (-not (Test-Path -LiteralPath (Join-Path $SourcePath 'manifest.json'))) {
    $candidates = @(Get-ChildItem -LiteralPath $SourcePath -Directory -Filter 'com.imerc.splitstack_*' |
        Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'manifest.json') } |
        Sort-Object { [version](Get-NormalSplitManifest $_.FullName).version } -Descending)
    if ($candidates.Count -eq 0) { throw 'Cannot find the plugin package beside the installer.' }
    $SourcePath = $candidates[0].FullName
}
if (Get-Process -Name 'Adobe Premiere Pro' -ErrorAction SilentlyContinue) {
    throw 'Save your project and close Premiere Pro before installing. Then run install.cmd again.'
}
$null = Install-NormalSplit -SourcePath $SourcePath -AppDataRoot $env:APPDATA
Write-Host 'Restart Premiere. Window > UXP Plugins > Normal Split.'
