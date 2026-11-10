@echo off
rem The local AI improves itself now: the team's model takes the exam and is
rem tuned by it, finished work is reviewed, and the agents rewrite their playbooks.
rem Agent HQ must be running (Start Agent HQ).
setlocal
chcp 65001 >nul
title Agent HQ: improve the local AI
cd /d "%~dp0"
set "NODE=%~dp0node\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" scripts\improve.js
echo.
pause
