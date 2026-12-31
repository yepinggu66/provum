@echo off
cd /d "%~dp0"
echo Open http://127.0.0.1:18790/replay after startup. Local history access enabled. Ctrl+C to stop.
node dashboard.js --history
if errorlevel 1 pause
