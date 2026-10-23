@echo off
rem Makes Agent HQ start by itself (minimized, without opening the browser)
rem every time you sign in to Windows, so the agents keep working.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s = (New-Object -ComObject WScript.Shell).CreateShortcut([Environment]::GetFolderPath('Startup') + '\Agent HQ.lnk'); $s.TargetPath = '%~dp0Start Agent HQ.cmd'; $s.Arguments = '--background'; $s.WorkingDirectory = '%~dp0'; $s.WindowStyle = 7; $s.Save()"
if errorlevel 1 goto failed
echo Done. Agent HQ will start by itself when you sign in to Windows.
echo To undo this, run "Stop starting with Windows".
pause
exit /b 0

:failed
echo Couldn't create the startup shortcut.
pause
exit /b 1
