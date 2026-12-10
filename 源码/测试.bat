@echo off
chcp 936 >nul
setlocal enabledelayedexpansion
title 智能计算器 - 自检与启动

rem ==== 1. 屏幕信息：物理宽高,缩放百分比,逻辑可用宽 ====
set "SI="
for /f "delims=" %%a in ('powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms;Add-Type -AssemblyName System.Drawing;$b=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds;$g=[System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero);$s=[math]::Round($g.DpiX/96*100);$w=[math]::Round($b.Width/($g.DpiX/96));$b.Width.ToString()+'x'+$b.Height.ToString()+','+$s+','+$w"') do set "SI=%%a"

for /f "tokens=1,2,3 delims=," %%x in ("!SI!") do (
  set "PHYS=%%x"
  set "SCALE=%%y"
  set "LOGW=%%z"
)

if "!LOGW!"=="" (
  set "PHYS=未知"
  set "SCALE=未知"
  set "LOGW=未知"
)

echo ==========================================
echo   物理分辨率 : !PHYS!
echo   系统缩放   : !SCALE!
echo   逻辑可用宽 : !LOGW! px
echo   窗口尺寸   : 900 x 800（本程序固定单档）
echo ==========================================
echo.

rem ==== 2. 找 exe：先看 输出\程序名\，再退回打包裸 exe（编译缓存在工具链目录） ====
set "APP="
for /d %%d in ("%~dp0..\输出\*") do (
  for %%f in ("%%~d\*.exe") do if not defined APP set "APP=%%~f"
)
if not defined APP (
  for %%r in ("%CARGO_HOME%") do (
    for %%f in ("%%~r\target\smart-calculator\release\*.exe") do if not defined APP set "APP=%%~f"
  )
)

if not defined APP (
  echo [错误] 都没找到 exe：
  echo   %~dp0..\输出\<程序名>\
  echo   %CARGO_HOME%\target\smart-calculator\release\
  echo 先跑 node scripts\package.mjs，或 cargo tauri build --no-bundle。
  pause
  exit /b 1
)

rem ==== 3. 启动，不阻塞窗口 ====
echo 启动：!APP!
start "" "!APP!"
timeout /t 3 >nul
