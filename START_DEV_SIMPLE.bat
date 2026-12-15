@echo off
cd /d D:\Projects\New\backend

echo ========================================
echo   GROUNDWORK - Quick Start
echo ========================================
echo.
echo Starting Backend Server on Port 8000...
echo Opening: http://localhost:8000
echo.
echo NOTE: If frontend doesn't load, run BUILD_FRONTEND.bat first
echo.

start http://localhost:8000

python -m uvicorn app.main:app --port 8000 --reload
