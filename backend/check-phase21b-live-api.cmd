@echo off
setlocal
cd /d "%~dp0"
if not exist "scripts\check-phase21b-live-api.cjs" (
  echo Missing scripts\check-phase21b-live-api.cjs. Re-extract the ZIP preserving directories.
  exit /b 1
)
call npm run type-check
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
node scripts\test-phase21b-guards.cjs
if errorlevel 1 exit /b 1
node scripts\check-phase21b-live-api.cjs %*
exit /b %errorlevel%
