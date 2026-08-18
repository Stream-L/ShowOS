@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title ShowOS Launcher

echo.
echo ========================================
echo   ShowOS desktop launcher
echo ========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found. Install Node.js 22, 23, or 24 first.
  goto :failed
)

for /f %%V in ('node -p "process.versions.node.split('.')[0]"') do set "NODE_MAJOR=%%V"
if %NODE_MAJOR% LSS 22 (
  echo [ERROR] Node.js 22-24 is required. Current version:
  node --version
  goto :failed
)
if %NODE_MAJOR% GEQ 25 (
  echo [ERROR] Node.js 22-24 is required. Current version:
  node --version
  goto :failed
)

where corepack >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Corepack was not found in this Node.js installation.
  goto :failed
)

if not exist "pnpm-lock.yaml" (
  echo [ERROR] Run this launcher from the ShowOS repository root.
  goto :failed
)

set "COREPACK_HOME=%CD%\.corepack"

if not exist "node_modules\.pnpm" (
  echo [1/3] Installing the locked workspace dependencies...
  call corepack pnpm install --frozen-lockfile
  if errorlevel 1 goto :failed
) else (
  echo [1/3] Workspace dependencies are ready.
)

echo [2/3] Building the latest production code...
call corepack pnpm build
if errorlevel 1 goto :failed

if /I "%~1"=="--check" (
  echo Launcher check passed.
  exit /b 0
)

echo [3/3] Starting ShowOS...
echo.
echo The staff terminal listens on port 17640 for local-network access.
echo The audience barrage page listens on port 17650 for local-network access.
echo If Windows Firewall asks, allow access on private networks only.
echo Keep this window open while ShowOS is running.
echo.

if "%~1"=="" (
  call corepack pnpm start:desktop -- --terminal-host=0.0.0.0 --barrage-host=0.0.0.0
) else (
  if not exist "%~f1\" (
    echo [ERROR] The Show project directory does not exist: %~f1
    goto :failed
  )
  echo Opening Show project: %~f1
  call corepack pnpm start:desktop -- --terminal-host=0.0.0.0 --barrage-host=0.0.0.0 "--show=%~f1"
)

if errorlevel 1 goto :failed
echo.
echo ShowOS has closed.
exit /b 0

:failed
echo.
echo ShowOS could not start. Review the error above.
pause
exit /b 1
