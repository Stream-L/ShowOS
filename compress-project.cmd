@echo off
setlocal

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\compress-project.ps1" %*
set "exitCode=%errorlevel%"

echo.
if "%exitCode%"=="0" (
    echo Project archive created successfully.
) else (
    echo Project archive failed with exit code %exitCode%.
)
pause
exit /b %exitCode%
