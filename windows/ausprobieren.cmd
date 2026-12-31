@echo off
rem Testmodus mit erfundenen Daten, nur auf diesem Rechner, ohne Administratorrechte.
cd /d "%~dp0.."
where uv >nul 2>nul || powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://astral.sh/uv/0.11.32/install.ps1 | iex"
set PATH=%USERPROFILE%\.local\bin;%PATH%
set PYTHONUTF8=1
chcp 65001 >nul
uv run --frozen --no-dev ordi testmodus
pause
