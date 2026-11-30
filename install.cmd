@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
if errorlevel 1 (
  echo Installation failed. Read the error above.
  pause
  exit /b 1
)
echo Enable Developer Mode in Premiere Preferences - Plugins if needed.
echo Then restart Premiere.
pause
