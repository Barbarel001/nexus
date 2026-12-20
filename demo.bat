@echo off
chcp 65001 >nul
title NEXUS - Demo Recepcionista (Miami)
cd /d "%~dp0"

REM ============================================================
REM  DEMO para ensenar a duenos de negocio (doble clic).
REM  Arranca el recepcionista con la demo "Cool Breeze AC" de Miami
REM  y, si tienes cloudflared, abre un enlace publico https://
REM  para abrirlo desde el movil delante del cliente.
REM ============================================================

set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not exist "%PY%" (
  where py >nul 2>nul && (set "PY=py") || (set "PY=python")
)

echo [1/4] Instalando dependencias (solo la primera vez)...
"%PY%" -m pip install -q -r requirements.txt
if errorlevel 1 goto error_pip

echo.
set "APIKEY="
set /p "APIKEY=Pega tu ANTHROPIC_API_KEY (sk-ant-...): "
if "%APIKEY%"=="" goto error_key

set "CLAVE="
set /p "CLAVE=Elige una contrasena de 6+ caracteres (protege tu Nexus y el panel): "
if "%CLAVE%"=="" goto error_clave

set "ANTHROPIC_API_KEY=%APIKEY%"
set "NEXUS_PASSWORD=%CLAVE%"
set "NEXUS_RECEPCION_SAAS=1"
set "NEXUS_PILOT_DEMO_SLUG=demo-miami"
set "NEXUS_MODEL=claude-haiku-4-5"
set "NEXUS_OPEN=0"
set "NEXUS_NT_SIMULAR=1"

echo.
echo [2/4] Cargando la demo de Miami...
"%PY%" onboarding_recepcion.py --archivo docs\demo_miami.json --password "%CLAVE%"
if errorlevel 1 goto error_demo

echo.
echo [3/4] Arrancando el servidor (se abre otra ventana; no la cierres)...
start "NEXUS servidor" "%PY%" nexus_web.py
timeout /t 5 /nobreak >nul
start "" "http://127.0.0.1:5000/r/demo-miami"

echo.
echo [4/4] Enlace publico para el movil...
where cloudflared >nul 2>nul
if errorlevel 1 goto sin_tunel
start "NEXUS tunel" cmd /k cloudflared tunnel --url http://localhost:5000
echo.
echo  En la ventana "NEXUS tunel" aparece una direccion como
echo     https://algo-algo.trycloudflare.com
echo  Abre en el movil esa direccion seguida de:
echo     /r/demo-miami   (el chat que ve el cliente)
echo     /pilot          (la pagina con precios)
echo  La direccion cambia cada vez que arrancas. Para parar: cierra las ventanas.
goto fin

:sin_tunel
echo.
echo  No tienes cloudflared: la demo solo funciona en este PC.
echo  Para abrirla desde el movil, instalalo una vez con:
echo     winget install Cloudflare.cloudflared
echo  y vuelve a ejecutar este archivo.
goto fin

:error_pip
echo.
echo  ERROR instalando dependencias. Instala Python desde https://www.python.org/downloads/
goto fin

:error_key
echo.
echo  La demo necesita una API key de Anthropic: consiguela en console.anthropic.com
goto fin

:error_clave
echo.
echo  Necesitas una contrasena: sin ella cualquiera con el enlace usaria tu API key.
goto fin

:error_demo
echo.
echo  ERROR cargando la demo. Revisa que la contrasena tenga al menos 6 caracteres.
goto fin

:fin
echo.
pause
