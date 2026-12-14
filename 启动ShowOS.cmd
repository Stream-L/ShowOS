@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title ShowOS Launcher

if /I "%~1"=="--check" (
  powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch-source.ps1" -CheckOnly
) else if "%~1"=="" (
  powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch-source.ps1"
) else (
  powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch-source.ps1" -ProjectPath "%~f1"
)
set "result=%errorlevel%"
if not "%result%"=="0" (
  echo ShowOS could not start. Review the error above.
  if /I not "%~1"=="--check" pause
)
exit /b %result%
