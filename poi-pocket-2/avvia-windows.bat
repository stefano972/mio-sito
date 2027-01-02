@echo off
rem Avvia POI Pocket su questo PC. Per chiuderlo: chiudi questa finestra.
cd /d "%~dp0"
set PY=
py -3 --version >nul 2>&1 && set PY=py -3
if not defined PY python --version >nul 2>&1 && set PY=python
if not defined PY (
  echo Serve Python. Da un prompt come amministratore: choco install python
  pause
  exit /b 1
)
start "" http://localhost:8080
echo POI Pocket: http://localhost:8080
%PY% -m http.server 8080 --bind 127.0.0.1
pause
