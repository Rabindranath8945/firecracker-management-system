@echo off
setlocal
cd /d "%~dp0"
call npm run type-check
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
call npx tsx src/scripts/test-phase14-16-isolation.ts
if errorlevel 1 exit /b 1
if not exist test-phase13-regression.cmd (
  echo Missing Phase 13 regression command. Run previous regression separately.
  exit /b 1
)
call test-phase13-regression.cmd
if errorlevel 1 exit /b 1
echo ALL PHASE 14-16 AND PHASE 13 LOCAL REGRESSION TESTS PASSED
exit /b 0
