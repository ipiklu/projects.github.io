@echo off
if "%~1"=="--run" goto :run

title Snake~Run
start "Snake~Run" /max cmd /c "%~f0" --run
exit /b

:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0snake.ps1"
if %errorlevel% neq 0 pause