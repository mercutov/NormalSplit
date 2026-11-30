@echo off
setlocal EnableExtensions
cd /d "%~dp0"

net session >nul 2>&1
if errorlevel 1 (
  echo Requesting Administrator via UAC...
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

echo Admin OK. Creating settings.json ...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0enable-developer-mode.ps1"
set ERR=%ERRORLEVEL%
echo.
if not "%ERR%"=="0" (
  echo ERROR code %ERR%
  echo Create manually:
  echo   %CommonProgramFiles%\Adobe\UXP\Developer\settings.json
  echo   {"developer":true}
) else (
  echo Done.
  echo Next: Premiere Edit - Preferences - Plugins - Enable Developer Mode, then restart.
)
echo.
pause
exit /b %ERR%