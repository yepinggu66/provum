@echo off
cd /d "%~dp0"
echo Open http://127.0.0.1:18790/guard after startup. Read-only local results enabled. Ctrl+C to stop.
node dashboard.js --guard
if errorlevel 1 pause
