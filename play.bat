@echo off
cd /d "%~dp0"
echo [INFO] Starting STREET TRASH III: DEZOMBIFIER (3D Isometric Gun-Fu)...

if not exist "node_modules" (
    echo [INFO] Installing dependencies...
    call npm install
    if errorlevel 1 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

echo [INFO] Launching dev server and opening browser...
call npm run dev -- --open
if errorlevel 1 (
    echo [ERROR] Dev server exited with an error.
    pause
    exit /b 1
)
