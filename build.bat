@echo off
setlocal
cd /d "%~dp0"
echo ============================================
echo  Small Business POS - Windows installer build
echo ============================================
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22 or newer is required. Install it from https://nodejs.org and run this file again.
  pause & exit /b 1
)
REM --ignore-scripts: do NOT compile SQLite from source (needs Visual Studio). A prebuilt Windows binary is bundled.
call npm install --ignore-scripts
if errorlevel 1 ( echo npm install failed. & pause & exit /b 1 )
REM Download the Electron runtime (skipped by --ignore-scripts above).
call node node_modules\electron\install.js
if errorlevel 1 ( echo Electron download failed. Check your internet connection and try again. & pause & exit /b 1 )
call npm test
if errorlevel 1 ( echo Tests failed - build stopped. & pause & exit /b 1 )
call npm run dist
if errorlevel 1 ( echo Build failed. & pause & exit /b 1 )
echo.
echo Done! Your installer is in the "dist" folder: Small Business POS Setup 1.0.0.exe
explorer dist
pause
