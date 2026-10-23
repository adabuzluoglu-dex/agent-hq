@echo off
rem Starts Agent HQ so an iPad or phone on the same Wi-Fi can open it too.
rem The window shows a QR code: scan it with the iPad's Camera app.
rem The first time, Windows asks whether to allow access on networks: choose "Private networks".
set "AGENT_HQ_ARGS=--lan"
call "%~dp0Start Agent HQ.cmd" %*
