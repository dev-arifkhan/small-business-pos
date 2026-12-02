\
@echo off
setlocal
cd /d "%~dp0"

echo ============================================
echo  Small Business POS - Push update to GitHub
echo ============================================
where git >nul 2>nul
if errorlevel 1 (
  echo Git is not installed. Install Git for Windows first.
  pause
  exit /b 1
)

set /p MESSAGE=Enter a short update message: 
if "%MESSAGE%"=="" set MESSAGE=Update Small Business POS

git add .
git commit -m "%MESSAGE%"
if errorlevel 1 (
  echo Commit failed or there are no changes to commit.
  pause
  exit /b 1
)

git push
if errorlevel 1 (
  echo Push failed. Check your GitHub remote and sign-in.
  pause
  exit /b 1
)

echo.
echo Update pushed. GitHub Actions will test and build the Windows installer.
echo Open your GitHub repository, then select Actions to view the build.
pause
