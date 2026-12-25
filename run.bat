@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--shortcut" goto :make_shortcut

if defined PYTHON set "PY=%PYTHON%"
if not defined PY (
  where py >nul 2>&1
  if not errorlevel 1 set "PY=py -3"
)
if not defined PY (
  where python >nul 2>&1
  if not errorlevel 1 set "PY=python"
)
if not defined PY (
  echo Python not found. Set PYTHON to a python.exe path and retry.
  pause
  exit /b 1
)
%PY% "%~dp0tools\launch.py"
if errorlevel 1 pause
exit /b

:make_shortcut
if not exist "assets\icon.ico" exit /b 1
powershell.exe -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $root=(Get-Location).Path; $link=(New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $root 'KylinGSstage.lnk')); $link.TargetPath=Join-Path $root 'run.bat'; $link.WorkingDirectory=$root; $link.IconLocation=(Join-Path $root 'assets\icon.ico')+',0'; $link.Description='KylinGSstage (KgStage)'; $link.Save()"
exit /b %errorlevel%
