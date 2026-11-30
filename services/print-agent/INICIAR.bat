@echo off
chcp 65001 >nul
title GastroOS - Agente de impresion
cd /d "%~dp0"
echo Agente de impresion de GastroOS. Deja esta ventana abierta ^(o usa INSTALAR.bat para que corra solo^).
echo Para detenerlo presiona Ctrl+C.
echo.
node agent.js
echo.
pause
