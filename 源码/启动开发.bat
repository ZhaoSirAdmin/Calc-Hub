@echo off
chcp 936 >nul
rem Smart Calculator (Tauri) dev launcher. Double-click to start.
rem Dev deps live outside the project: cargo home + tauri-cli are auto-detected below.
if defined CARGO_HOME (
  if exist "%CARGO_HOME%\bin\cargo-tauri.exe" (
    set "CARGO_TARGET_DIR=%CARGO_HOME%\target\smart-calculator"
    set "PATH=%CARGO_HOME%\bin;%PATH%"
  )
)
rem Dev data = the portable output's data folder, so dev and portable share settings
set "SMARTCALC_DATA_DIR="
for /d %%d in ("%~dp0..\*") do (
  for /d %%e in ("%%~d\*") do (
    if exist "%%~e\data\.portable" set "SMARTCALC_DATA_DIR=%%~e\data"
  )
)
if defined SMARTCALC_DATA_DIR (
  echo Using portable data: %SMARTCALC_DATA_DIR%
) else (
  echo Portable data not found. Dev will use the standard app-data folder.
  echo Run node scripts\package.mjs first if you want shared portable data.
)
cd /d "%~dp0"
echo.
echo Starting Tauri dev environment... (first build may take a few minutes)
echo.
cargo tauri dev
pause
