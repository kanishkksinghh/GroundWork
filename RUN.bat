@echo off
cd /d D:\Projects\New

echo ========================================
echo   GROUNDWORK - Starting Servers
echo ========================================
echo.

echo [1/2] Starting Backend (Port 8000)...
start "Groundwork Backend" cmd /c "cd backend && python -m uvicorn app.main:app --port 8000"

timeout /t 5 /nobreak >nul

echo [2/2] Checking backend...
curl -s http://localhost:8000/api/health >nul 2>&1
if %errorlevel% equ 0 (
    echo Backend: OK
) else (
    echo Backend: FAILED
)

echo.
echo ========================================
echo   SERVERS STARTED
echo ========================================
echo.
echo   Backend API: http://localhost:8000/docs
echo   Open frontend: Open frontend\dist\index.html in browser
echo.
pause
