@echo off
setlocal
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "NoiraVS=%%i"
if not defined NoiraVS exit /b 2
call "%NoiraVS%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 2
pushd "%~dp0"
if not exist "..\..\artifacts\harness" mkdir "..\..\artifacts\harness"
set "observerName=observer"
if "%1"=="pq" set "observerName=observer-pq"
cl /nologo /std:c++20 /EHsc /O2 /W4 observer.cpp /Fo:..\..\artifacts\harness\%observerName%.obj /Fe:..\..\artifacts\harness\%observerName%.exe /link windowsapp.lib d3d11.lib mmdevapi.lib ole32.lib user32.lib
set "result=%errorlevel%"
popd
exit /b %result%
