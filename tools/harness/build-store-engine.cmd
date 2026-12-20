@echo off
setlocal
for /f "usebackq tokens=*" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "NoiraVS=%%i"
if not defined NoiraVS exit /b 2
call "%NoiraVS%\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 exit /b 2
pushd "%~dp0"
cppwinrt -input "%~2\NoiraPlayer.Native.winmd" -reference sdk -output "%~1"
if errorlevel 1 exit /b 2
cl /nologo /std:c++20 /EHsc /O2 /utf-8 /W4 /I"%~1" store-engine.cpp /Fo:"%~1\engine.obj" /Fe:"%~1\engine.exe" /link windowsapp.lib user32.lib /manifest:embed /manifestinput:store-engine.manifest
set "result=%errorlevel%"
popd
exit /b %result%
