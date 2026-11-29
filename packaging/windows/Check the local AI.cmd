@echo off
rem Checks the local AI from end to end and fixes what it can.
rem (It starts Agent HQ first, in the background, if it isn't running.)
setlocal
chcp 65001 >nul
title Agent HQ: check the local AI
cd /d "%~dp0app"
"node\node.exe" scripts\launch.js check
echo.
pause
