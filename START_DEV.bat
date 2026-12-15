@echo off
cd /d D:\Projects\New

echo ========================================
echo   GROUNDWORK - Development Mode
echo ========================================
echo.

echo [1/3] Building Frontend...
cd frontend
call npm run build
if %errorlevel% neq 0 (
    echo Frontend build FAILED
    pause
    exit /b 1
)
echo Frontend built successfully.
echo.

echo [2/3] Copying frontend to backend static folder...
xcopy /Y /E /I dist\*.* ..\backend\static\
if %errorlevel% neq 0 (
    echo Copy FAILED
    pause
    exit /b 1
)
echo Frontend copied successfully.
cd ..
echo.

echo [3/3] Starting Backend Server...
echo Backend will run on: http://localhost:8000
echo Open this URL in your browser to use Groundwork
echo.
echo Press Ctrl+C to stop the server
echo.

cd backend
python -m uvicorn app.main:app --port 8000 --reload
