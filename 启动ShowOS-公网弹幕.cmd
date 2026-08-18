@echo off
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title ShowOS Public Barrage Launcher

echo.
echo ========================================
echo   ShowOS public barrage connection
echo ========================================
echo.
set /p "SHOWOS_RELAY_URL=Relay URL (https://...): "
set /p "SHOWOS_RELAY_CHANNEL=Channel ID: "
set /p "SHOWOS_RELAY_SUBSCRIBE_TOKEN=Subscribe token: "

if "%SHOWOS_RELAY_URL%"=="" goto :missing
if "%SHOWOS_RELAY_CHANNEL%"=="" goto :missing
if "%SHOWOS_RELAY_SUBSCRIBE_TOKEN%"=="" goto :missing

call "%~dp0启动ShowOS.cmd" %*
exit /b %errorlevel%

:missing
echo.
echo [ERROR] Relay URL, channel ID, and subscribe token are all required.
pause
exit /b 1
