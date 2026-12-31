@echo off
cd /d "%~dp0"
chcp 65001 >nul
echo Project X 1.6 - signed four-module local test
node px.js tour
if errorlevel 1 echo Check Node.js 24 and Python 3, then read README.md.
pause
