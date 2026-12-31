@echo off
setlocal
cd /d "%~dp0"
chcp 65001 >nul
echo Project X 1.6 - bootstrap and run
echo.
set "out=bootstrap-%RANDOM%-%RANDOM%"
"%~dp0pxvm.exe" bootstrap "%out%"
if errorlevel 1 goto failed
echo.
"%~dp0pxvm.exe" pxc examples\sets.px "%out%\sets.pxb"
if errorlevel 1 goto failed
"%~dp0pxvm.exe" safe "%out%\sets.pxb" policy.json
if errorlevel 1 goto failed
echo.
"%~dp0pxvm.exe" audit lab\folding.px
if errorlevel 1 goto failed
"%~dp0pxvm.exe" opt lab\folding.px "%out%\folding.pxb"
if errorlevel 1 goto failed
"%~dp0pxvm.exe" trial lab\folding.px policy.json
if errorlevel 1 goto failed
"%~dp0pxvm.exe" pxproject project\project.json "%out%\workshop.pxb"
if errorlevel 1 goto failed
fc /b workshop.pxb "%out%\workshop.pxb"
if errorlevel 1 goto failed
"%~dp0scalar\Curve.exe" -10 0 10
if errorlevel 1 goto failed
echo.
echo Compiling the WebAssembly module with the PX backend...
"%~dp0pxvm.exe" wasm scalar\curve.px "%out%\curve.wasm"
if errorlevel 1 goto failed
fc /b scalar\curve.wasm "%out%\curve.wasm"
if errorlevel 1 goto failed
echo PASS - stage files and compiled program in %out%
pause
exit /b 0
:failed
echo Verification failed. See the diagnostic above.
pause
exit /b 1
