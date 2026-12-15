@echo off
cd /d D:\Projects\New\backend
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
pause
