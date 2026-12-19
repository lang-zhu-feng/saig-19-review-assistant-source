@echo off
cd /d "%~dp0"
set "PYTHONPATH=%~dp0_excel_lib;%PYTHONPATH%"
set "PYTHONDONTWRITEBYTECODE=1"
python -c "import fastapi, uvicorn, openpyxl, defusedxml, segno, PIL" >nul 2>nul
if errorlevel 1 (
  python -m pip install -r requirements.txt
  if errorlevel 1 goto fail
)
python launch.py
if errorlevel 1 goto fail
exit /b
:fail
pause
