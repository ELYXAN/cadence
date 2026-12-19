@echo off
rem Startet die Cadence-Weboberflaeche und oeffnet den Browser.
cd /d "%~dp0"
if not exist "web\dist\index.html" (
  echo Baue die Weboberflaeche ...
  pushd web
  call npm install
  call npm run build
  popd
)
".venv\Scripts\python.exe" -m contentfabrik web --browser
pause
