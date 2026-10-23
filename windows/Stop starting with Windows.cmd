@echo off
rem Undoes "Start with Windows". Agent HQ keeps working if it's open now.
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Agent HQ.lnk" 2>nul
echo Agent HQ will no longer start by itself when you sign in to Windows.
pause
