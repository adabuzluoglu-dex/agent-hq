@echo off
rem Starts Agent HQ in the background and opens it in your browser.
rem To stop it: in Agent HQ, Settings > Stop Agent HQ.
setlocal
rem (this window waits minimized until Agent HQ answers, then closes)
if /i not "%~1"=="--min" if /i not "%~1"=="--background" (
  start "Agent HQ" /min cmd /c ""%~f0" --min %*"
  exit /b
)
chcp 65001 >nul
title Agent HQ
cd /d "%~dp0app"
"node\node.exe" scripts\launch.js start %*
if errorlevel 1 (
  echo.
  pause
)
