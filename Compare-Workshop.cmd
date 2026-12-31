@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
set "out=workshop-result-%RANDOM%-%RANDOM%.json"
if exist "%out%" goto fail
"%~dp0pxvm.exe" json workshop.pxb --input workshop.json > "%out%"
if errorlevel 1 goto fail
type "%out%"
echo.
echo Import %out% into Project X Studio.
pause
exit /b 0
:fail
echo Failed. Check workshop.pxb and workshop.json in this folder.
pause
exit /b 1
