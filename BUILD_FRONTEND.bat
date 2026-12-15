@echo off
cd /d D:\Projects\New\frontend

echo ========================================
echo   Building Frontend for Production
echo ========================================
echo.

echo Building frontend...
call npm run build
if %errorlevel% neq 0 (
    echo.
    echo Build FAILED!
    pause
    exit /b 1
)

echo.
echo ========================================
echo   Copying to Backend Static Folder
echo ========================================
echo.

xcopy /Y /E /I dist\*.* ..\backend\static\
if %errorlevel% neq 0 (
    echo Copy FAILED!
    pause
    exit /b 1
)

echo.
echo ========================================
echo   SUCCESS!
echo ========================================
echo.
echo Frontend built and copied to backend/static/
echo You can now run START_DEV_SIMPLE.bat
echo.

pause
