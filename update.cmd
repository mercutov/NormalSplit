@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0update.ps1"
if errorlevel 1 (
  echo Update failed. Nothing will be installed if verification failed.
  pause
  exit /b 1
)
pause
