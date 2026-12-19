@echo off
setlocal
set "TAO_MIRROR=1"
cd /d "%~dp0"
set "PYTHONPATH=%~dp0_excel_lib;%~dp0_ocr_lib;%PYTHONPATH%"
set "PYTHONDONTWRITEBYTECODE=1"
python -c "import fastapi, uvicorn, openpyxl, defusedxml, segno, PIL" >nul 2>nul
if errorlevel 1 (
  python -m pip install -r requirements.txt
  if errorlevel 1 goto fail
)
python -c "import numpy, onnxruntime" >nul 2>nul
if errorlevel 1 (
  python -m pip install --only-binary=:all: --target "%~dp0_ocr_lib" -r requirements-mirror.txt
  if errorlevel 1 echo Using Windows OCR.
)
python launch.py
if errorlevel 1 goto fail
exit /b
:fail
pause
