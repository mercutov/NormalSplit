param([switch]$StageOnly, [string]$StagingRoot)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'install-core.ps1')
. (Join-Path $PSScriptRoot 'update-core.ps1')
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
if (-not $StagingRoot) {
    $StagingRoot = Join-Path ([IO.Path]::GetTempPath()) ('NormalSplit-' + [guid]::NewGuid().ToString('N'))
}
$mutex = New-Object Threading.Mutex($false, 'Local\NormalSplitUpdater')
$locked = $false
try {
    $locked = $mutex.WaitOne(0)
    if (-not $locked) { throw 'Another Normal Split updater is already running.' }
    $release = Invoke-RestMethod -Uri ('https://api.github.com/repos/' + $script:NormalSplitRepo + '/releases/latest') -Headers @{ Accept='application/vnd.github+json'; 'User-Agent'='NormalSplit-Updater' } -TimeoutSec 30
    $info = Get-NormalSplitReleaseInfo $release
    $current = Get-NormalSplitManifest $PSScriptRoot
    if (-not $StageOnly -and (ConvertTo-NormalSplitVersion $info.Version) -le (ConvertTo-NormalSplitVersion $current.version)) {
        Write-Host ('Already up to date: ' + $current.version)
        return
    }
    Write-Host ('Downloading Normal Split ' + $info.Version + '...')
    $package = Save-NormalSplitRelease -Info $info -StagingRoot $StagingRoot
    Write-Host ('SHA-256 verified. Package ready: ' + $package)
    if ($StageOnly) { return }
    Write-Host 'Save your project and close Premiere Pro. This installer will wait; it will not close Premiere for you.'
    $deadline = (Get-Date).AddHours(4)
    while (Get-Process -Name 'Adobe Premiere Pro' -ErrorAction SilentlyContinue) {
        if ((Get-Date) -gt $deadline) { throw 'Premiere is still running. Update cancelled; nothing was changed.' }
        Start-Sleep -Seconds 2
    }
    $null = Install-NormalSplit -SourcePath $package -AppDataRoot $env:APPDATA
    Write-Host 'Update complete. You can start Premiere Pro now.'
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
