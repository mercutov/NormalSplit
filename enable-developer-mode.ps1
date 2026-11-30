# Enable Adobe UXP Developer Mode. Prefer launching via enable-developer-mode.cmd
$ErrorActionPreference = "Stop"

function Test-IsAdmin {
  $id = [Security.Principal.WindowsIdentity]::GetCurrent()
  $p = New-Object Security.Principal.WindowsPrincipal($id)
  return $p.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

$devDir = Join-Path $env:CommonProgramFiles "Adobe\UXP\Developer"
$devFile = Join-Path $devDir "settings.json"

if (-not (Test-IsAdmin)) {
  Write-Host "Need Administrator. Starting UAC..."
  $self = $PSCommandPath
  if (-not $self) { $self = $MyInvocation.MyCommand.Path }
  $p = Start-Process -FilePath "powershell.exe" -Verb RunAs -Wait -PassThru -ArgumentList @(
    "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $self
  )
  if (-not $p -or $p.ExitCode -ne 0) { exit 1 }
  exit 0
}

Write-Host "Admin OK"
Write-Host "Target: $devFile"
New-Item -ItemType Directory -Force -Path $devDir | Out-Null
[System.IO.File]::WriteAllText($devFile, '{"developer":true}', [System.Text.ASCIIEncoding]::new())
if (-not (Test-Path -LiteralPath $devFile)) {
  Write-Host "ERROR: file not created"
  exit 1
}
Write-Host "OK:"
Get-Content -LiteralPath $devFile
Write-Host ""
Write-Host "Next: Premiere Edit > Preferences > Plugins > Enable Developer Mode, then restart."
exit 0
