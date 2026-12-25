@echo off
setlocal
cd /d "%~dp0"
call npm run type-check
if errorlevel 1 goto failed
call npm run build
if errorlevel 1 goto failed
call npx tsx src/scripts/test-sync-boundary-isolation.ts
if errorlevel 1 goto failed
call npx tsx src/scripts/test-sync-idempotency.ts
if errorlevel 1 goto failed
call npx tsx src/scripts/test-taxonomy-sync-isolation.ts
if errorlevel 1 goto failed
call npx tsx src/scripts/test-product-sync-isolation.ts
if errorlevel 1 goto failed
call npx tsx src/scripts/test-customer-sync-isolation.ts
if errorlevel 1 goto failed
call npx tsx src/scripts/test-supplier-sync-isolation.ts
if errorlevel 1 goto failed
call npx tsx src/scripts/test-financial-import-isolation.ts
if errorlevel 1 goto failed
call npx tsx src/scripts/test-financial-sync-isolation.ts 4G
if errorlevel 1 goto failed
call npx tsx src/scripts/test-sync-pull-recovery.ts 7
if errorlevel 1 goto failed
echo ALL PHASE 13 LOCAL REGRESSION TESTS PASSED
exit /b 0
:failed
echo PHASE 13 REGRESSION STOPPED - REVIEW THE ERROR ABOVE
exit /b 1
