@echo off
title Alchemy Crucible DnD - Server
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found! Install Node.js LTS from https://nodejs.org
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] Installing packages (first run only)...
  call npm install
  if errorlevel 1 (
    echo [ERROR] npm install failed.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" goto :build
if not exist "dist-server\server.mjs" goto :build
goto :start

:build
echo [2/3] Building application (first run only)...
call npm run build
if errorlevel 1 (
  echo [ERROR] Build failed.
  pause
  exit /b 1
)

:start
set NODE_ENV=production
if "%PORT%"=="" set PORT=3000
echo.
echo [3/3] Starting server on port %PORT%...
echo Close this window to stop the server.
echo.
start "" /min cmd /c "ping -n 3 127.0.0.1 >nul & start http://localhost:%PORT%"
node dist-server\server.mjs
echo.
echo Server stopped.
pause
