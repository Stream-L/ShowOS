@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title ShowOS

if not exist "%~dp0ShowOS.exe" (
  echo [ERROR] ShowOS.exe is missing. Extract the whole portable folder.
  pause
  exit /b 1
)

if "%~1"=="" (
  "%~dp0ShowOS.exe" --terminal-host=0.0.0.0 --barrage-host=0.0.0.0
) else (
  if not exist "%~f1\" (
    echo [ERROR] The Show project directory does not exist: "%~f1"
    pause
    exit /b 1
  )
  "%~dp0ShowOS.exe" --terminal-host=0.0.0.0 --barrage-host=0.0.0.0 "--show=%~f1"
)
if errorlevel 1 (
  echo [ERROR] ShowOS could not start.
  pause
  exit /b 1
)
exit /b 0
