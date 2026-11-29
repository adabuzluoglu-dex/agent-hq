@echo off
rem Starts Agent HQ and opens it in your browser. This window stays open as
rem Agent HQ's console: type to talk to the local AI, /task gives an agent a
rem task, /help lists the rest. Closing this window stops Agent HQ
rem (/background keeps it running without the window).
setlocal
chcp 65001 >nul
rem (opened inside the .zip, or not completely extracted: say what to do)
if not exist "%~dp0app\node\node.exe" goto notextracted
if not exist "%~dp0app\scripts\console.js" goto notextracted
cd /d "%~dp0app"
rem (Start with Windows: only the start, in the background, without a console)
if /i "%~1"=="--background" (
  "node\node.exe" scripts\launch.js start --background
  exit /b
)
title Agent HQ
"node\node.exe" scripts\console.js %*
exit /b

:notextracted
title Agent HQ
echo.
echo   Agent HQ isn't extracted yet, or not completely.
echo.
echo   1. Close this window, and the window of the .zip file.
echo   2. Right-click the downloaded AgentHQ .zip file and choose "Extract All...".
echo   3. Open the extracted AgentHQ folder and double-click "Start Agent HQ" there.
echo.
pause
exit /b 1
