@echo off
cd /d "%~dp0"
echo Open http://127.0.0.1:18790/ after the server starts. Ctrl+C to stop.
node dashboard.js
if errorlevel 1 pause
