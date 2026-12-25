@echo off
setlocal
cd /d "%~dp0"
call npm run type-check
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
call npx tsx src/scripts/test-phase17-spreadsheet-dependencies.ts
if errorlevel 1 exit /b 1
call npx tsx src/scripts/test-product-excel-mapping.ts
if errorlevel 1 exit /b 1
if not exist test-phase17-regression.cmd (
  echo Original Phase 17 regression runner is missing.
  exit /b 1
)
call test-phase17-regression.cmd
if errorlevel 1 exit /b 1
call npm audit --omit=dev
if errorlevel 1 exit /b 1
echo PHASE 17 LOCAL TESTS AND PRODUCTION DEPENDENCY AUDIT PASSED
exit /b 0
