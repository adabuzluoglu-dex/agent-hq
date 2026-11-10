@echo off
rem Makes Agent HQ start by itself (minimized, without opening the browser)
rem every time you sign in to Windows, so the agents keep working.
rem It puts a shortcut to "Start Agent HQ" in your Startup folder.
setlocal
cd /d "%~dp0"
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" scripts\autostart.js on
pause
