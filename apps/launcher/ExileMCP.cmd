@echo off
setlocal
set "LAUNCHER=%~dp0exile-mcp-launcher.ps1"
if not exist "%LAUNCHER%" (
  echo [ExileMCP] Launcher script not found: "%LAUNCHER%"
  pause
  exit /b 1
)
start "" powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "%LAUNCHER%" %*
exit /b 0
