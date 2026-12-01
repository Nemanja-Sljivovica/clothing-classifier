@echo off
setlocal
if exist "%~dp0.runtime\ready" if exist "%~dp0.runtime\python.exe" goto launch

echo Preparing the bundled Windows runtime...
if not exist "%~dp0.runtime" mkdir "%~dp0.runtime"
"%SystemRoot%\System32\tar.exe" -xf "%~dp0runtime-windows-x64.zip" -C "%~dp0.runtime"
if errorlevel 1 goto failed
echo ready>"%~dp0.runtime\ready"

:launch
"%~dp0.runtime\python.exe" -IB "%~dp0clothing_web\serve.py" %*
if errorlevel 1 goto failed
exit /b 0

:failed
pause
exit /b 1
