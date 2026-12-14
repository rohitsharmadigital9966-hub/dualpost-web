@echo off
title DualPost Slot Runner
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js nahi mila. https://nodejs.org se LTS install karo, phir ye file dobara chalao. & pause & exit /b 1)
if not exist node_modules\playwright-core (echo Pehli baar setup ho raha hai... & call npm install --omit=dev --no-audit --no-fund || (echo npm install fail hua & pause & exit /b 1))
node runner.js
pause
