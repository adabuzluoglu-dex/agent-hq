@echo off
rem Checks the local AI from end to end and fixes what it can (it starts
rem Agent HQ first, if it isn't running). Then this window stays open as
rem Agent HQ's console, like "Start Agent HQ".
setlocal
chcp 65001 >nul
if not exist "%~dp0app\node\node.exe" goto notextracted
if not exist "%~dp0app\scripts\console.js" goto notextracted
cd /d "%~dp0app"
title Agent HQ: check the local AI
"node\node.exe" scripts\console.js --check --no-open
exit /b

:notextracted
echo.
echo   Agent HQ isn't extracted yet, or not completely.
echo.
echo   1. Close this window, and the window of the .zip file.
echo   2. Right-click the downloaded AgentHQ .zip file and choose "Extract All...".
echo   3. Open the extracted AgentHQ folder and double-click "Check the local AI" there.
echo.
pause
exit /b 1
