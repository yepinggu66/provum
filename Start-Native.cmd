@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
if not "%~1"=="" goto custom
"%~dp0pxvm.exe" demo
if errorlevel 1 goto failed
echo.
echo Checking native source interpreter and compiler...
"%~dp0pxvm.exe" compare "%~dp0examples\capacity.px"
if errorlevel 1 goto failed
echo Compiling and running source in a Windows Job...
"%~dp0pxvm.exe" safe "%~dp0examples\capacity.px" "%~dp0policy.json"
if errorlevel 1 goto failed
echo.
echo Running workshop with scoped grants...
"%~dp0pxvm.exe" safe "%~dp0workshop.pxb" "%~dp0workshop-policy.json" --input "%~dp0workshop.json"
if errorlevel 1 goto failed
goto done
:custom
"%~dp0pxvm.exe" safe "%~f1" "%~dp0policy.json"
if errorlevel 1 goto failed
:done
echo.
echo Drag a .px or .pxb file with no input grants onto Start-Native.cmd to run it.
pause
exit /b 0
:failed
echo Execution failed. See the message above.
pause
exit /b 1
