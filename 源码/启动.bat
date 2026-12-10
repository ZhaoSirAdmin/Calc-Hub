@echo off
rem 双击本文件：不出窗口，直接起程序（开发期用，不进交付包）
if /i "%~1"=="run" goto launch
start "" /min cmd /c ""%~f0" run"
exit /b

:launch
cd /d "%~dp0"
set "APP="

rem 依次找：输出\程序名\ 里的成品、打包裸 exe（编译缓存在工具链目录 D:\lib / E:\lib）
for /d %%d in ("..\输出\*") do (
  for %%f in ("%%~d\*.exe") do if not defined APP set "APP=%%~f"
)
if not defined APP (
  for %%r in ("D:\lib" "E:\lib") do (
    for %%f in ("%%~r\target\smart-calculator\release\*.exe") do if not defined APP set "APP=%%~f"
  )
)

if not defined APP (
  mshta "javascript:alert('app exe not found, build first');close()"
  exit /b 1
)

start "" "%APP%"
exit /b
