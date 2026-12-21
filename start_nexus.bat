@echo off
title NEXUS AI Launcher
echo Starting NEXUS AI Backend (FastAPI on :8000)...
start "NEXUS AI Backend" cmd /k "cd /d %~dp0backend && .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000"
echo Starting NEXUS AI Frontend (Vite on :5173)...
start "NEXUS AI Frontend" cmd /k "cd /d %~dp0frontend && npm.cmd run dev"
echo.
echo NEXUS AI is starting:
echo   Backend API : http://127.0.0.1:8000/docs
echo   Frontend UI : http://localhost:5173
pause
