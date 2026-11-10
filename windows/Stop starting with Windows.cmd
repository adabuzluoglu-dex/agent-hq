@echo off
rem Undoes "Start with Windows". Agent HQ keeps working if it's open now.
setlocal
cd /d "%~dp0"
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" scripts\autostart.js off
pause
