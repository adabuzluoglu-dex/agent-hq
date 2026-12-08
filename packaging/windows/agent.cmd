@echo off
rem Agent HQ's command, the way "ollama" works: agent run qwen3:8b,
rem agent pull hf.co/user/repo, agent list, agent help. "agent install" puts
rem it on this PC's PATH, so it works in any Command Prompt or PowerShell.
if not exist "%~dp0app\node\node.exe" (
  echo Agent HQ isn't completely extracted: extract the .zip again. 1>&2
  exit /b 1
)
"%~dp0app\node\node.exe" "%~dp0app\scripts\agent.js" %*
exit /b %errorlevel%
