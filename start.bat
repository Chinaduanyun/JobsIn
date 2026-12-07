@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
py -3 -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
if not errorlevel 1 (
    py -3 start.py %*
) else (
    python -c "import sys; sys.exit(sys.version_info < (3, 10))" >nul 2>&1
    if errorlevel 1 (
        echo Python 3.10 or newer is required. Install from https://www.python.org/downloads/
        pause
        exit /b 1
    )
    python start.py %*
)
set "result=%errorlevel%"
if not "%result%"=="0" pause
exit /b %result%
