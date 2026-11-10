@echo off
rem Checks the AI on this PC from end to end and fixes what it can.
rem Agent HQ must be running (Start Agent HQ).
setlocal
chcp 65001 >nul
title Agent HQ: check the local AI
cd /d "%~dp0"
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" scripts\doctor.js --fix
echo.
pause
