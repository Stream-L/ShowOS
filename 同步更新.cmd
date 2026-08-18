@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title ShowOS Quick Sync

echo.
echo ========================================
echo   ShowOS quick sync
echo ========================================
echo.

where git >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Git was not found. Install Git for Windows first.
  goto :failed
)

git -c "safe.directory=%CD%" rev-parse --is-inside-work-tree >nul 2>nul
if errorlevel 1 (
  echo [ERROR] This folder is not ready for sync.
  goto :failed
)

echo [1/3] Collecting local changes...
git -c "safe.directory=%CD%" add -A
if errorlevel 1 goto :failed

git -c "safe.directory=%CD%" diff --cached --quiet
if errorlevel 2 goto :failed
if not errorlevel 1 goto :nothing

set "SYNC_TIME="
for /f "delims=" %%T in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH-mm-ss"') do set "SYNC_TIME=%%T"
if not defined SYNC_TIME set "SYNC_TIME=manual"

echo [2/3] Saving update...
git -c "safe.directory=%CD%" commit -m "Update %SYNC_TIME%"
if errorlevel 1 goto :failed

echo [3/3] Sending update...
git -c "safe.directory=%CD%" push
if errorlevel 1 goto :failed

echo.
echo Sync completed.
git -c "safe.directory=%CD%" log -1 --oneline
goto :done

:nothing
echo.
echo No changes to sync.
goto :done

:failed
echo.
echo Sync failed. Review the message above.
echo.
pause
exit /b 1

:done
echo.
pause
exit /b 0
