@echo off
chcp 65001 >nul
title GastroOS - Prueba de impresora
cd /d "%~dp0"
node agent.js --test-print
echo.
pause
