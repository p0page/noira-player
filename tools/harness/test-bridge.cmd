@echo off
setlocal
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "NoiraVS=%%i"
if not defined NoiraVS exit /b 2
call "%NoiraVS%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 2
pushd "%~dp0..\.."
if not exist "artifacts\harness" mkdir "artifacts\harness"
cl /nologo /std:c++20 /EHsc /I src\NoiraPlayer.Native /Fo:artifacts\harness\ tests\NoiraPlayer.Native.Tests\D3D11SharedDecodeBridgeTests.cpp src\NoiraPlayer.Native\Media\D3D11SharedDecodeBridge.cpp /Fe:artifacts\harness\bridge-tests.exe d3d11.lib dxgi.lib
if errorlevel 1 exit /b 1
artifacts\harness\bridge-tests.exe
set "result=%errorlevel%"
popd
exit /b %result%
