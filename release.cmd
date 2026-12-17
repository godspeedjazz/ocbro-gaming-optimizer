@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 22 or 24 is required. & pause & exit /b 1)
if not exist "node_modules\electron-builder\cli.js" (
  call npm ci
  if errorlevel 1 (pause & exit /b 1)
)
node tools\release.js
pause
