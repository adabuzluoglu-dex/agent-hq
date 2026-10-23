@echo off
rem AI Agent HQ for Windows: starts the agents and opens the office in your browser.
rem Keep this window open while the agents work. Close it to stop them.
setlocal
chcp 65001 >nul
title AI Agent HQ
cd /d "%~dp0"

rem Use the Node.js that ships in the package, or one installed on this PC.
set "NODE=%~dp0node\node.exe"
if exist "%NODE%" goto have_node
where node >nul 2>nul
if errorlevel 1 goto no_node
set "NODE=node"

:have_node
if exist "node_modules\" goto start
echo Installing the parts Agent HQ needs (one time only)...
call npm install --omit=dev
if errorlevel 1 goto failed

:start
rem --background (used by "Start with Windows") starts without opening the browser.
set "OPEN=--open"
if /i "%~1"=="--background" set "OPEN="
"%NODE%" server\index.js %OPEN% %AGENT_HQ_ARGS%
if errorlevel 1 goto failed
exit /b 0

:no_node
echo.
echo Agent HQ needs Node.js, which isn't on this PC.
echo Download the ready-to-run Windows package (it includes Node.js), or install
echo Node.js LTS from https://nodejs.org  (or run:  winget install OpenJS.NodeJS.LTS)
echo.
pause
exit /b 1

:failed
echo.
echo Agent HQ stopped because of an error (see the messages above).
pause
exit /b 1
