@echo off
title VELO - Expo Go (tunel)
echo ==============================================
echo   VELO - iniciando o app no Expo Go (tunel)
echo ==============================================
echo.
echo Parando o Expo antigo (porta 8081), se estiver rodando...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr :8081 ^| findstr LISTENING') do taskkill /F /PID %%a >nul 2>&1
echo.
cd /d "%~dp0velo-app"
echo Iniciando... Quando aparecer o QR Code, leia com o Expo Go.
echo Se perguntar para instalar o @expo/ngrok, responda Y e Enter.
echo Para parar: feche esta janela ou aperte Ctrl+C.
echo.
call npx expo start -c --go --tunnel
pause
