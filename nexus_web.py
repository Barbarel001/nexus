#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
NEXUS WEB - Interfaz web (HUD) para tu asistente Nexus, con HISTORIAL de
conversaciones persistente (estilo ChatGPT: panel lateral con todas tus charlas),
voz, contador de costo, ajustes y confirmacion en el navegador.

Reutiliza la logica y herramientas de nexus.py. Respuestas en streaming (SSE).

Arranque:
  pip install -r requirements.txt
  python nexus_web.py
(se abre solo en el navegador: http://127.0.0.1:5000)

Las conversaciones se guardan en  conversaciones.json  (junto a este archivo).

SEGURIDAD: por defecto, en la web NO se ejecutan comandos del sistema ni se
escriben archivos (run_command / write_file deshabilitados). Puedes habilitarlos
con la variable de entorno NEXUS_WEB_ACCIONES=1: en ese caso CADA accion peligrosa
requiere tu aprobacion explicita en un modal de confirmacion del navegador.
"""

import datetime
import json
import os
import secrets
import sys
import threading
import time
import uuid

try:
    import anthropic  # noqa: F401
except ImportError:
    sys.exit("Falta 'anthropic'. Ejecuta: pip install anthropic")
import hmac

try:
    from flask import Flask, Response, jsonify, redirect, render_template_string, request, send_from_directory, session
except ImportError:
    sys.exit("Falta 'flask'. Ejecuta: pip install flask")

import anthropic

import nexus  # reutilizamos toda la logica del Nexus de terminal
import nexus_alertas as alertas  # alertas de precio
import nexus_analitica as analitica  # analitica de trading (stats / equity / riesgo)
import nexus_backtest as backtest  # backtesting
import nexus_clima as clima  # clima
import nexus_ctx  # contexto de usuario (aislamiento de datos)
import nexus_db  # cuentas / SQLite (modo multiusuario)
import nexus_docs as docs  # RAG-lite sobre documentos
import nexus_gastos as gastos  # control de gastos
import nexus_google as google  # Google Calendar + Gmail
import nexus_ninjatrader as nt  # puente con NinjaTrader (trading)
import nexus_noticias as noticias  # titulares de mercado
import nexus_ollama  # backend LOCAL opcional (Ollama), coste $0
import nexus_pagos as pagos  # pagos / suscripciones (Stripe)
import nexus_push as push  # notificaciones Web Push (opcional)
import nexus_recepcionista as recepcionista  # recepcionista IA para negocios (leads)
import nexus_tareas as tareas  # productividad (tareas/recordatorios)
import nexus_totp  # 2FA (TOTP) en Python puro
import nexus_util  # escritura atomica / logging

CARPETA = os.path.dirname(os.path.abspath(__file__))
CONV_PATH = nexus._env("NEXUS_CONV_PATH", os.path.join(CARPETA, "conversaciones.json"))

# Herramientas seguras, siempre disponibles en la web: lectura general, lectura de
# NinjaTrader (estado/precio/posicion, no mueven dinero) y productividad (tareas).
# Nota de seguridad: read_file / list_directory NO se exponen en la web porque
# permitirían leer archivos del servidor. Quedan solo en la terminal (uso local).
SEGURAS = ({"recordar", "buscar_memoria", "olvidar_memoria", "rastrear_ofertas"}
           | nt.NT_SEGURAS | tareas.TAREAS_SEGURAS | alertas.ALERTAS_SEGURAS | docs.DOCS_SEGURAS
           | noticias.NEWS_SEGURAS | gastos.GASTOS_SEGURAS | clima.CLIMA_SEGURAS
           | google.GOOGLE_SEGURAS | backtest.BACKTEST_SEGURAS | analitica.ANALITICA_SEGURAS
           | recepcionista.RECEPCION_SEGURAS)
# Herramientas peligrosas (sistema o dinero): solo si NEXUS_WEB_ACCIONES=1, y con
# confirmacion. Fuente unica compartida con la terminal (nexus.py).
PELIGROSAS = nexus.HERRAMIENTAS_PELIGROSAS

WEB_ACCIONES = nexus._env("NEXUS_WEB_ACCIONES", "0").lower() in ("1", "true", "yes", "on")

if WEB_ACCIONES:
    TOOLS_WEB = list(nexus.TOOLS)  # todas; las peligrosas pasan por el modal
    SYSTEM_WEB_EXTRA = (
        "\n\nEstas en la interfaz WEB de Nexus. Puedes usar run_command y write_file, "
        "pero CADA uso requiere que el usuario lo apruebe en un modal de confirmacion "
        "del navegador. Usalas solo cuando de verdad ayuden."
    )
else:
    TOOLS_WEB = [t for t in nexus.TOOLS if t.get("name") not in PELIGROSAS]
    SYSTEM_WEB_EXTRA = (
        "\n\nEstas en la interfaz WEB de Nexus: por seguridad NO tienes run_command ni "
        "write_file. Si el usuario pide ejecutar comandos o escribir archivos, indicale "
        "amablemente que use la version de terminal."
    )

# Modelos que la interfaz puede elegir (el resto cae al de por defecto).
MODELOS_OK = {"claude-opus-4-8", "claude-sonnet-4-6", "claude-haiku-4-5"}

app = Flask(__name__, static_folder=None)

# ---------------- Autenticacion opcional (para exponer Nexus fuera de casa) -------
# Si defines NEXUS_PASSWORD, Nexus pide login antes de dar acceso. Sin esa variable,
# no hay login (uso local de siempre). Pensado para abrirlo por un tunel publico.
NEXUS_PASSWORD = nexus._env("NEXUS_PASSWORD", "")
# Modo MULTIUSUARIO (SaaS): NEXUS_MULTIUSER=1 activa cuentas (registro/login con
# email+contraseña) sobre SQLite. Si esta off, se usa el modo de una sola
# contraseña (NEXUS_PASSWORD) o ninguno (uso local). Opt-in para no romper nada.
NEXUS_MULTIUSER = nexus._env("NEXUS_MULTIUSER", "0").lower() in ("1", "true", "yes", "on")
if NEXUS_MULTIUSER:
    nexus_db.init()
# Emails con acceso al panel de administración (coma-separados).
NEXUS_ADMIN_EMAIL = {e.strip().lower() for e in nexus._env("NEXUS_ADMIN_EMAIL", "").replace(";", ",").split(",") if e.strip()}
# Registro de cuentas: "0" lo cierra (solo los NEXUS_ADMIN_EMAIL pueden crear cuenta).
# Recomendado en un servidor publico: cada cuenta chatea con TU clave de Anthropic.
NEXUS_REGISTRO_ABIERTO = nexus._env("NEXUS_REGISTRO", "1").lower() not in ("0", "false", "no", "off")
app.secret_key = nexus._env("NEXUS_SECRET", "") or os.urandom(24)
app.permanent_session_lifetime = datetime.timedelta(days=30)
# NEXUS_HTTPS=1 marca la cookie como Secure (solo se envía por HTTPS). Actívalo en
# producción detrás de TLS; déjalo off en local (http) para no romper el login.
_COOKIE_SECURE = nexus._env("NEXUS_HTTPS", "0").lower() in ("1", "true", "yes", "on")
app.config.update(SESSION_COOKIE_HTTPONLY=True, SESSION_COOKIE_SAMESITE="Lax",
                  SESSION_COOKIE_SECURE=_COOKIE_SECURE)

# Recepcionista IA multi-tenant (SaaS): expone el chat publico del cliente en
# /r/<slug> y la landing del piloto en /pilot. Opt-in por NEXUS_RECEPCION_SAAS=1
# para no cambiar nada por defecto.
if nexus._env("NEXUS_RECEPCION_SAAS", "0").lower() in ("1", "true", "yes", "on"):
    import nexus_recepcion_cobro as recepcion_cobro
    import nexus_recepcion_panel as recepcion_panel
    import nexus_recepcion_pilot as recepcion_pilot
    import nexus_recepcion_saas as recepcion_saas
    recepcion_saas.init()
    app.register_blueprint(recepcion_saas.crear_blueprint())
    # Piloto de validacion: landing + demo sembrada + metricas del embudo.
    recepcion_pilot.init()
    recepcion_pilot.sembrar_demo()
    app.register_blueprint(recepcion_pilot.crear_blueprint())
    # Panel del dueño (por negocio) en /panel/<slug>.
    recepcion_panel.init()
    app.register_blueprint(recepcion_panel.crear_blueprint())
    # Cobro por suscripcion (Stripe): activa/desactiva el negocio segun el pago.
    recepcion_cobro.init()
    app.register_blueprint(recepcion_cobro.crear_blueprint())
    # Canal de WhatsApp (Twilio): segunda puerta al mismo recepcionista.
    import nexus_recepcion_whatsapp as recepcion_whatsapp
    recepcion_whatsapp.init()
    app.register_blueprint(recepcion_whatsapp.crear_blueprint())
    # Llamada perdida -> WhatsApp/SMS (Twilio Voice): no perder al cliente que llama.
    import nexus_recepcion_llamadas as recepcion_llamadas
    recepcion_llamadas.init()
    app.register_blueprint(recepcion_llamadas.crear_blueprint())

# --- Límite de intentos de login (anti fuerza bruta), en memoria por IP ---
_LOGIN_LIMITE = int(nexus._env("NEXUS_LOGIN_LIMITE", "8"))   # intentos
_LOGIN_VENTANA = int(nexus._env("NEXUS_LOGIN_VENTANA", "300"))  # segundos
_intentos_login = {}
_lock_login = threading.Lock()


def _rate_limit_ok(ip: str) -> bool:
    ahora = time.time()
    with _lock_login:
        xs = [t for t in _intentos_login.get(ip, []) if ahora - t < _LOGIN_VENTANA]
        _intentos_login[ip] = xs
        return len(xs) < _LOGIN_LIMITE


def _registrar_fallo(ip: str) -> None:
    with _lock_login:
        _intentos_login.setdefault(ip, []).append(time.time())


def _limpiar_intentos(ip: str) -> None:
    with _lock_login:
        _intentos_login.pop(ip, None)


# ---------------- Proteccion CSRF (token "double-submit") -------------------
# Cada sesion lleva un token CSRF. Las peticiones que cambian estado (POST/PUT/
# PATCH/DELETE) deben reenviarlo en la cabecera 'X-CSRF-Token' (las llamadas fetch
# del panel) o en el campo de formulario 'csrf_token'. El token tambien se publica
# en una cookie legible por JS para el patron double-submit. Solo se EXIGE cuando
# hay login activo (NEXUS_PASSWORD o multiusuario): es cuando existe una sesion que
# valga la pena falsificar y cuando Nexus se expone fuera de casa.
CSRF_COOKIE = "nexus_csrf"
# Endpoints exentos: el webhook de Stripe se valida por su firma; health es publico;
# login/registro son previos a la sesion y ya estan cubiertos por SameSite=Lax.
CSRF_EXENTAS = {"stripe_webhook", "health", "login", "register", "login_2fa"}

# Recepcionista SaaS: superficie PUBLICA (landing, chat del cliente, webhooks de
# Stripe/Twilio, panel del dueño). No usa las cuentas de Nexus: cada blueprint trae
# su propia proteccion (firma del webhook, contraseña + cookie SameSite del panel,
# limite por IP). Sin esta exencion, con NEXUS_MULTIUSER=1 (lo que fuerza
# docker-compose) todo redirigia a /login y Stripe no podia activar los negocios.
RECEPCION_PUBLICOS = {"recepcion_saas", "recepcion_pilot", "recepcion_panel",
                      "recepcion_cobro", "recepcion_whatsapp", "recepcion_llamadas"}


def _es_recepcion_publica() -> bool:
    return request.blueprint in RECEPCION_PUBLICOS


def _csrf_token() -> str:
    tok = session.get("_csrf")
    if not tok:
        tok = secrets.token_hex(32)
        session["_csrf"] = tok
    return tok


def _csrf_valido() -> bool:
    enviado = request.headers.get("X-CSRF-Token") or request.form.get("csrf_token") or ""
    esperado = session.get("_csrf") or ""
    return bool(esperado) and hmac.compare_digest(str(enviado), str(esperado))


@app.before_request
def _guardia_csrf():
    if not _auth_requerida():
        return None
    if request.method in ("GET", "HEAD", "OPTIONS"):
        return None
    if request.endpoint in CSRF_EXENTAS or _es_recepcion_publica():
        return None
    if not _csrf_valido():
        return jsonify({"error": "CSRF token invalido o ausente"}), 403
    return None


@app.after_request
def _publicar_csrf(resp):
    """Garantiza el token de sesion y lo publica en una cookie legible por el panel."""
    try:
        if _auth_requerida():
            resp.set_cookie(CSRF_COOKIE, _csrf_token(), samesite="Lax",
                            secure=_COOKIE_SECURE, httponly=False,
                            max_age=60 * 60 * 24 * 30)
    except RuntimeError:
        pass  # sin contexto de sesion/peticion
    return resp


# ---------------- Metricas de servicio (observabilidad ligera) -------------
# Contadores en memoria para vigilar la salud del servicio sin dependencias.
_METRICAS = {"inicio": time.time(), "peticiones": 0, "errores": 0}
_lock_metricas = threading.Lock()


@app.after_request
def _contar_metricas(resp):
    with _lock_metricas:
        _METRICAS["peticiones"] += 1
        if resp.status_code >= 500:
            _METRICAS["errores"] += 1
    return resp


# Cadenas de las páginas de acceso en ES/EN (login/registro/2FA). El idioma se elige
# por la cabecera Accept-Language del navegador (sin sesión todavía).
LOGIN_T = {
    "es": {"acceso": "Acceso privado", "contra": "Contraseña", "entrar": "Entrar",
           "email": "Email", "inicia": "Inicia sesión", "crear": "Crear cuenta",
           "sincuenta": "¿Sin cuenta?", "twofa_sub": "Verificación en 2 pasos",
           "codigo": "Código de 6 dígitos", "verificar": "Verificar",
           "muchos": "Demasiados intentos. Espera unos minutos.",
           "err_login": "Email o contraseña incorrectos.", "err_pass": "Contraseña incorrecta.",
           "err_code": "Código incorrecto."},
    "en": {"acceso": "Private access", "contra": "Password", "entrar": "Sign in",
           "email": "Email", "inicia": "Sign in", "crear": "Create account",
           "sincuenta": "No account?", "twofa_sub": "Two-step verification",
           "codigo": "6-digit code", "verificar": "Verify",
           "muchos": "Too many attempts. Wait a few minutes.",
           "err_login": "Wrong email or password.", "err_pass": "Wrong password.",
           "err_code": "Wrong code."},
}


def _idioma() -> str:
    """Idioma de la petición (es/en) según Accept-Language; por defecto 'es'."""
    try:
        return request.accept_languages.best_match(["es", "en"]) or "es"
    except Exception:
        return "es"


def _login_t():
    return LOGIN_T.get(_idioma(), LOGIN_T["es"])


_CSS_LOGIN = """<style>
 *{box-sizing:border-box} html,body{height:100%;margin:0}
 body{font-family:system-ui,'Segoe UI',Roboto,sans-serif;background:radial-gradient(900px 500px at 60% -160px,rgba(56,189,248,.10),transparent 70%),#0a0f1a;
   color:#e6edf5;display:flex;align-items:center;justify-content:center}
 .box{width:100%;max-width:340px;padding:30px 26px;background:#121a28;border:1px solid rgba(148,163,184,.20);border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,.5)}
 .logo{font-family:'Orbitron',sans-serif;font-weight:800;font-size:26px;letter-spacing:6px;text-align:center;margin-bottom:4px;color:#f1f7fb}
 .sub{text-align:center;font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#5f6e82;margin-bottom:22px}
 input{width:100%;height:46px;background:#0d1420;border:1px solid rgba(148,163,184,.30);color:#e6edf5;font-size:15px;padding:0 14px;border-radius:11px;outline:none;margin-bottom:14px}
 input:focus{border-color:#38bdf8;box-shadow:0 0 0 3px rgba(56,189,248,.12)}
 button{width:100%;height:46px;background:#38bdf8;border:none;color:#04121d;font-weight:600;font-size:15px;border-radius:11px;cursor:pointer}
 button:hover{filter:brightness(1.08)}
 .err{color:#f87171;font-size:13px;text-align:center;margin-bottom:12px;min-height:18px}
</style>"""

_HEAD = ('<!DOCTYPE html><html lang="{{ lang }}"><head><meta charset="UTF-8">'
         '<meta name="viewport" content="width=device-width, initial-scale=1.0">'
         '<title>NEXUS</title>' + _CSS_LOGIN + '</head><body>')

# Login de una sola contraseña.
LOGIN_HTML = _HEAD + """
 <form class="box" method="POST" action="/login">
   <div class="logo">NEXUS</div><div class="sub">{{ s.acceso }}</div>
   <div class="err">{{ error }}</div>
   <input type="password" name="password" placeholder="{{ s.contra }}" autofocus autocomplete="current-password">
   <button type="submit">{{ s.entrar }}</button>
 </form>
</body></html>"""

# Login/registro multiusuario (email + contraseña).
MULTIUSER_LOGIN_HTML = _HEAD + """
 <form class="box" method="POST" action="/login">
   <div class="logo">NEXUS</div><div class="sub">{{ modo_sub }}</div>
   <div class="err">{{ error }}</div>
   <input type="email" name="email" placeholder="{{ s.email }}" autofocus autocomplete="email">
   <input type="password" name="password" placeholder="{{ s.contra }}" autocomplete="current-password">
   <button type="submit" formaction="/login">{{ s.entrar }}</button>
   <div style="text-align:center;margin-top:12px;font-size:13px;color:#94a6bd">{{ s.sincuenta }}</div>
   <button type="submit" formaction="/register" style="background:transparent;color:#38bdf8;border:1px solid rgba(56,189,248,.3);margin-top:8px">{{ s.crear }}</button>
 </form>
</body></html>"""


def _auth_requerida() -> bool:
    return bool(NEXUS_MULTIUSER or NEXUS_PASSWORD)


@app.before_request
def _guardia_acceso():
    """Exige login si hay multiusuario o NEXUS_PASSWORD. La landing y los iconos
    son publicos."""
    if not _auth_requerida():
        return None
    if request.endpoint in ("login", "register", "login_2fa", "landing", "landing_en",
                            "stripe_webhook", "health", "icon192", "icon512",
                            "manifest") or session.get("auth") or _es_recepcion_publica():
        return None
    if request.path.startswith("/api/"):
        return jsonify({"error": "no autorizado"}), 401
    return redirect("/login")


@app.before_request
def _fijar_contexto_usuario():
    """En multiusuario, fija el usuario de la sesión para aislar sus datos."""
    nexus_ctx.clear_user()
    if NEXUS_MULTIUSER and session.get("user_id"):
        nexus_ctx.set_user(session["user_id"])


@app.teardown_request
def _limpiar_contexto_usuario(exc):
    nexus_ctx.clear_user()


@app.route("/login", methods=["GET", "POST"])
def login():
    if not _auth_requerida():
        return redirect("/")
    error = ""
    s, lang = _login_t(), _idioma()
    ip = request.remote_addr or "?"
    if request.method == "POST" and not _rate_limit_ok(ip):
        return (s["muchos"], 429)
    if NEXUS_MULTIUSER:
        if request.method == "POST":
            u = nexus_db.autenticar(request.form.get("email", ""), request.form.get("password", ""))
            if u:
                _limpiar_intentos(ip)
                _, totp_on = nexus_db.get_totp(u["id"])
                if totp_on:
                    # Contraseña OK pero falta el segundo factor: estado intermedio.
                    session.clear()
                    session["pending_2fa"] = u["id"]
                    session["pending_email"] = u["email"]
                    return render_template_string(TWOFA_HTML, error="", csrf_token=_csrf_token(),
                                                  s=s, lang=lang)
                session["auth"] = True
                session["user_id"] = u["id"]
                session["email"] = u["email"]
                session.permanent = True
                return redirect("/")
            _registrar_fallo(ip)
            error = s["err_login"]
        return render_template_string(MULTIUSER_LOGIN_HTML, error=error, modo_sub=s["inicia"],
                                      s=s, lang=lang)
    # Modo de una sola contraseña.
    if request.method == "POST":
        if hmac.compare_digest(request.form.get("password", ""), NEXUS_PASSWORD):
            _limpiar_intentos(ip)
            session["auth"] = True
            session.permanent = True
            return redirect("/")
        _registrar_fallo(ip)
        error = s["err_pass"]
    return render_template_string(LOGIN_HTML, error=error, s=s, lang=lang)


@app.route("/register", methods=["POST"])
def register():
    if not NEXUS_MULTIUSER:
        return redirect("/login")
    email = (request.form.get("email", "") or "").strip().lower()
    if not NEXUS_REGISTRO_ABIERTO and email not in NEXUS_ADMIN_EMAIL:
        s = _login_t()
        return render_template_string(MULTIUSER_LOGIN_HTML, error="Registro cerrado.",
                                      modo_sub=s["crear"], s=s, lang=_idioma()), 403
    try:
        u = nexus_db.crear_usuario(request.form.get("email", ""), request.form.get("password", ""))
    except ValueError as e:
        s = _login_t()
        return render_template_string(MULTIUSER_LOGIN_HTML, error=str(e), modo_sub=s["crear"],
                                      s=s, lang=_idioma())
    session["auth"] = True
    session["user_id"] = u["id"]
    session["email"] = u["email"]
    session.permanent = True
    return redirect("/")


@app.route("/logout")
def logout():
    session.clear()
    return redirect("/login")


# --------- 2FA: pagina de desafio (segundo factor tras la contraseña) ---------
TWOFA_HTML = _HEAD + """
 <form class="box" method="POST" action="/login/2fa">
   <div class="logo">NEXUS</div><div class="sub">{{ s.twofa_sub }}</div>
   <div class="err">{{ error }}</div>
   <input type="hidden" name="csrf_token" value="{{ csrf_token }}">
   <input type="text" name="code" placeholder="{{ s.codigo }}" autofocus inputmode="numeric" autocomplete="one-time-code" maxlength="6" style="text-align:center;letter-spacing:6px;font-size:20px">
   <button type="submit">{{ s.verificar }}</button>
 </form>
</body></html>"""


@app.route("/login/2fa", methods=["POST"])
def login_2fa():
    uid = session.get("pending_2fa")
    if not uid:
        return redirect("/login")
    ip = request.remote_addr or "?"
    s, lang = _login_t(), _idioma()
    if not _rate_limit_ok(ip):
        return (s["muchos"], 429)
    secret, enabled = nexus_db.get_totp(uid)
    if enabled and nexus_totp.verificar(secret, request.form.get("code", "")):
        _limpiar_intentos(ip)
        email = session.get("pending_email", "")
        session.clear()
        session["auth"] = True
        session["user_id"] = uid
        session["email"] = email
        session.permanent = True
        return redirect("/")
    _registrar_fallo(ip)
    return render_template_string(TWOFA_HTML, error=s["err_code"],
                                  csrf_token=_csrf_token(), s=s, lang=lang)

# Registro de confirmaciones pendientes (handshake SSE <-> /api/confirm).
_pendientes = {}
_lock = threading.Lock()


# ---------------- Persistencia de conversaciones ----------------

def cargar_convs() -> dict:
    return nexus_util.cargar_json(nexus_ctx.user_path(CONV_PATH), {"convs": []}) or {"convs": []}


def guardar_convs(data: dict) -> None:
    nexus_util.guardar_json(nexus_ctx.user_path(CONV_PATH), data)


def buscar_conv(data: dict, cid: str):
    for c in data["convs"]:
        if c["id"] == cid:
            return c
    return None


def ahora() -> str:
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M")


# ---------------- Ejecucion de herramientas ----------------

def ejecutar_web(name: str, args: dict) -> str:
    """Ejecuta una herramienta de SOLO LECTURA (segura) reutilizando nexus.py."""
    if name in SEGURAS:
        try:
            return nexus.EJECUTORES[name](args)
        except Exception as e:
            return f"Error en {name}: {e}"
    return (f"La herramienta '{name}' esta deshabilitada en la web por seguridad. "
            "Indica al usuario que use la terminal.")


def ejecutar_peligrosa(name: str, args: dict) -> str:
    """Ejecuta una accion peligrosa YA APROBADA por el usuario (modal)."""
    if name == "run_command":
        return nexus.ejecutar_powershell(args.get("command", ""))
    if name == "write_file":
        return nexus.escribir_archivo(args.get("path", ""), args.get("content", ""))
    if name in nt.NT_PELIGROSAS:  # ordenes de NinjaTrader (ya aprobadas en el modal)
        return nt.NT_EJECUTORES[name](args)
    if name in google.GOOGLE_PELIGROSAS:  # crear evento / enviar correo (ya aprobado)
        return google.GOOGLE_EJECUTORES[name](args)
    return f"Herramienta desconocida: {name}"


def resumen_accion(name: str, args: dict) -> str:
    if name == "run_command":
        return args.get("command", "")
    if name == "write_file":
        n = len(args.get("content", "") or "")
        return f"Escribir archivo: {args.get('path', '')}   ({n} caracteres)"
    if name == "nt_orden":
        return f"Orden NinjaTrader: {nt.resumen_orden(args)}"
    if name == "nt_cancelar":
        return "Cancelar TODAS las ordenes" if (args.get("todas") or not args.get("order_id")) \
            else f"Cancelar orden {args.get('order_id')}"
    if name == "nt_cerrar":
        return "Aplanar TODO en NinjaTrader" if (args.get("todo") or not args.get("instrument")) \
            else f"Cerrar posicion {args.get('instrument')}"
    if name in google.GOOGLE_PELIGROSAS:
        return google.resumen_accion(name, args)
    return name


def detalle_tool(name: str, args: dict) -> str:
    """Resumen corto y legible de la ENTRADA de una herramienta (para persistir y
    mostrar los bloques de tool-use al recargar)."""
    especifico = resumen_accion(name, args)
    if especifico != name:
        return especifico
    # Generico: muestra los argumentos no vacios, recortados.
    partes = []
    for k, v in (args or {}).items():
        v = str(v)
        if v:
            partes.append(f"{k}={v[:60]}")
    return ", ".join(partes)[:200]


def modelo_pedido() -> str:
    m = (request.args.get("model") or "").strip()
    return m if m in MODELOS_OK else nexus.MODEL


def sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _error_amable(e, ollama: bool = False) -> str:
    """Traduce errores técnicos del modelo a un mensaje claro y accionable para el chat."""
    t = str(e).lower()
    if ollama or "11434" in t or "ollama" in t:
        if any(s in t for s in ("refused", "connection", "max retries", "timed out", "urlopen", "failed to establish")):
            return ("No encuentro Ollama (el modelo local). Instálalo desde https://ollama.com y "
                    "ejecuta `ollama pull qwen2.5:7b`, o usa una API key de Anthropic para el chat. "
                    "El resto de Nexus (panel, analítica, tareas) funciona igual.")
        return f"El modelo local (Ollama) dio un error: {e}"
    if "401" in t or "authentication" in t or "invalid x-api-key" in t or "api-key" in t or "api key" in t:
        return ("Tu ANTHROPIC_API_KEY no es válida o falta. Consíguela en "
                "https://console.anthropic.com y vuelve a arrancar Nexus con ella, o usa el modo "
                "local con Ollama. (El panel y la analítica funcionan sin clave.)")
    if "429" in t or "rate limit" in t or "overloaded" in t or "529" in t:
        return "El servicio de IA está saturado o alcanzaste el límite. Espera unos segundos y reintenta."
    if "credit" in t or "billing" in t or "quota" in t or "insufficient" in t:
        return "Tu cuenta de Anthropic no tiene crédito disponible. Revisa la facturación en console.anthropic.com."
    if any(s in t for s in ("timed out", "timeout", "connection", "network", "urlopen", "getaddrinfo")):
        return "Problema de conexión a internet al hablar con la IA. Comprueba tu red y reintenta."
    return f"No pude completar la respuesta: {e}"


# ---------------- Rutas ----------------

# Carpeta de assets web. Si Nexus corre como .exe (PyInstaller), los archivos van
# empaquetados bajo sys._MEIPASS; si no, junto a este script.
WEBDIR = os.path.join(getattr(sys, "_MEIPASS", CARPETA), "web")


@app.route("/")
@app.route("/app")
def index():
    return send_from_directory(WEBDIR, "index.html")


@app.route("/landing")
@app.route("/inicio")
def landing():
    """Pagina de marketing en español (no requiere login)."""
    return send_from_directory(WEBDIR, "landing.html")


@app.route("/en")
@app.route("/landing/en")
def landing_en():
    """Marketing landing page in English (public)."""
    return send_from_directory(WEBDIR, "landing-en.html")


# --- PWA: manifest, service worker e iconos (servidos desde la raiz) ---

@app.route("/manifest.webmanifest")
def manifest():
    return send_from_directory(WEBDIR, "manifest.webmanifest", mimetype="application/manifest+json")


@app.route("/sw.js")
def service_worker():
    return send_from_directory(WEBDIR, "sw.js", mimetype="application/javascript")


@app.route("/icon-192.png")
def icon192():
    return send_from_directory(WEBDIR, "icon-192.png")


@app.route("/icon-512.png")
def icon512():
    return send_from_directory(WEBDIR, "icon-512.png")


@app.route("/api/config")
def config():
    return jsonify({"acciones": WEB_ACCIONES, "modelo": nexus.MODEL, "modelos": sorted(MODELOS_OK),
                    "backend": nexus.BACKEND, "ollama_model": nexus_ollama.OLLAMA_MODEL,
                    "ollama_disponible": nexus_ollama.disponible(), "admin": _es_admin(),
                    "multiuser": bool(_uid_actual())})


@app.route("/api/checkout")
def checkout_api():
    """Crea una sesión de pago (Stripe) para un plan y devuelve la URL de Checkout."""
    plan = request.args.get("plan", "pro")
    email = session.get("email", "") if NEXUS_MULTIUSER else ""
    try:
        url = pagos.crear_checkout(plan, email)
    except (ValueError, RuntimeError) as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    return jsonify({"ok": True, "url": url})


# ---------------- 2FA: configuracion desde la cuenta (requiere login) ----------
def _uid_actual():
    """ID del usuario logueado en modo multiusuario, o None."""
    return session.get("user_id") if (NEXUS_MULTIUSER and session.get("user_id")) else None


@app.route("/api/2fa/estado")
def api_2fa_estado():
    uid = _uid_actual()
    if not uid:
        return jsonify({"disponible": False, "enabled": False})
    _, enabled = nexus_db.get_totp(uid)
    return jsonify({"disponible": True, "enabled": enabled})


@app.route("/api/2fa/setup", methods=["POST"])
def api_2fa_setup():
    """Genera (o regenera) un secreto pendiente y devuelve el otpauth para el QR."""
    uid = _uid_actual()
    if not uid:
        return jsonify({"ok": False, "error": "no disponible"}), 400
    secret = nexus_totp.generar_secreto()
    nexus_db.set_totp_secret(uid, secret)
    return jsonify({"ok": True, "secret": secret,
                    "otpauth": nexus_totp.uri_otpauth(secret, session.get("email", "cuenta"))})


@app.route("/api/2fa/activar", methods=["POST"])
def api_2fa_activar():
    """Confirma el secreto pendiente con un codigo del autenticador y activa el 2FA."""
    uid = _uid_actual()
    if not uid:
        return jsonify({"ok": False, "error": "no disponible"}), 400
    body = request.get_json(silent=True) or {}
    secret, _ = nexus_db.get_totp(uid)
    if not secret:
        return jsonify({"ok": False, "error": "primero genera el código QR"}), 400
    if not nexus_totp.verificar(secret, body.get("code", "")):
        return jsonify({"ok": False, "error": "código incorrecto"}), 400
    nexus_db.enable_totp(uid)
    return jsonify({"ok": True})


@app.route("/api/2fa/desactivar", methods=["POST"])
def api_2fa_desactivar():
    """Desactiva el 2FA tras validar un codigo vigente (evita que un atacante lo quite)."""
    uid = _uid_actual()
    if not uid:
        return jsonify({"ok": False, "error": "no disponible"}), 400
    body = request.get_json(silent=True) or {}
    secret, enabled = nexus_db.get_totp(uid)
    if enabled and not nexus_totp.verificar(secret, body.get("code", "")):
        return jsonify({"ok": False, "error": "código incorrecto"}), 400
    nexus_db.disable_totp(uid)
    return jsonify({"ok": True})


@app.route("/seguridad")
def seguridad_page():
    if not _uid_actual():
        return redirect("/login") if _auth_requerida() else ("2FA solo en modo multiusuario.", 400)
    return send_from_directory(WEBDIR, "seguridad.html")


# ---------------- Cuenta de usuario (perfil, contraseña, datos) ----------------
@app.route("/cuenta")
def cuenta_page():
    if not _uid_actual():
        return redirect("/login") if _auth_requerida() else ("La cuenta solo existe en modo multiusuario.", 400)
    return send_from_directory(WEBDIR, "cuenta.html")


@app.route("/api/cuenta")
def api_cuenta():
    uid = _uid_actual()
    if not uid:
        return jsonify({"error": "no disponible"}), 400
    u = nexus_db.obtener_usuario(uid) or {}
    _, totp_on = nexus_db.get_totp(uid)
    return jsonify({"email": u.get("email"), "plan": u.get("plan"),
                    "creado": u.get("creado"), "twofa": totp_on})


@app.route("/api/cuenta/password", methods=["POST"])
def api_cuenta_password():
    uid = _uid_actual()
    if not uid:
        return jsonify({"ok": False, "error": "no disponible"}), 400
    body = request.get_json(silent=True) or {}
    try:
        nexus_db.cambiar_password(uid, body.get("actual", ""), body.get("nueva", ""))
    except ValueError as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    return jsonify({"ok": True})


def _exportar_datos(uid: int) -> dict:
    """Reúne todos los datos del usuario (el contexto ya está fijado en before_request)."""
    return {
        "exportado": datetime.datetime.now().isoformat(timespec="seconds"),
        "perfil": nexus_db.obtener_usuario(uid),
        "memoria": nexus.cargar_notas(),
        "tareas": tareas.cargar(),
        "alertas": alertas.cargar(),
        "gastos": gastos.cargar(),
        "operaciones": analitica.cargar(),
        "conversaciones": cargar_convs().get("convs", []),
    }


@app.route("/api/cuenta/exportar")
def api_cuenta_exportar():
    uid = _uid_actual()
    if not uid:
        return jsonify({"error": "no disponible"}), 400
    datos = json.dumps(_exportar_datos(uid), ensure_ascii=False, indent=2)
    return Response(datos, mimetype="application/json", headers={
        "Content-Disposition": "attachment; filename=nexus-mis-datos.json"})


@app.route("/api/cuenta/borrar", methods=["POST"])
def api_cuenta_borrar():
    uid = _uid_actual()
    if not uid:
        return jsonify({"ok": False, "error": "no disponible"}), 400
    body = request.get_json(silent=True) or {}
    # Exige reautenticación con la contraseña antes de un borrado irreversible.
    u = nexus_db.obtener_usuario(uid)
    if not (u and nexus_db.autenticar(u["email"], body.get("password", ""))):
        return jsonify({"ok": False, "error": "contraseña incorrecta"}), 400
    nexus_ctx.borrar_datos(uid)      # archivos en disco
    nexus_db.borrar_usuario(uid)     # fila en la BD
    session.clear()
    return jsonify({"ok": True})


def _es_admin() -> bool:
    """True si el usuario actual es administrador (multiusuario + email en la lista)."""
    return bool(NEXUS_MULTIUSER and NEXUS_ADMIN_EMAIL
                and (session.get("email") or "").lower() in NEXUS_ADMIN_EMAIL)


@app.route("/admin")
def admin_page():
    if not _es_admin():
        return ("No autorizado", 403)
    return send_from_directory(WEBDIR, "admin.html")


@app.route("/api/admin/usuarios")
def admin_usuarios():
    if not _es_admin():
        return jsonify({"error": "no autorizado"}), 403
    return jsonify({"usuarios": nexus_db.listar_usuarios()})


@app.route("/api/admin/stats")
def admin_stats():
    if not _es_admin():
        return jsonify({"error": "no autorizado"}), 403
    s = nexus_db.stats()
    s["conversaciones"] = len(cargar_convs().get("convs", []))
    return jsonify(s)


@app.route("/api/admin/plan", methods=["POST"])
def admin_plan():
    if not _es_admin():
        return jsonify({"error": "no autorizado"}), 403
    body = request.get_json(silent=True) or {}
    try:
        uid = int(body.get("user_id"))
    except (TypeError, ValueError):
        return jsonify({"ok": False, "error": "user_id invalido"}), 400
    plan = (body.get("plan") or "free").strip().lower()
    nexus_db.cambiar_plan(uid, plan)
    return jsonify({"ok": True})


@app.route("/api/health")
@app.route("/healthz")
def health():
    """Endpoint de salud para balanceadores/monitores de uptime (publico)."""
    return jsonify({"ok": True, "service": "nexus", "multiuser": NEXUS_MULTIUSER})


@app.route("/api/metrics")
def metrics():
    """Metricas de servicio (uptime, peticiones, errores). Gated por admin si hay login."""
    if _auth_requerida() and not _es_admin():
        return jsonify({"error": "no autorizado"}), 403
    with _lock_metricas:
        m = dict(_METRICAS)
    datos = {
        "uptime_segundos": int(time.time() - m["inicio"]),
        "peticiones": m["peticiones"],
        "errores": m["errores"],
        "backend": nexus.BACKEND,
        "multiuser": NEXUS_MULTIUSER,
    }
    if NEXUS_MULTIUSER:
        datos["usuarios"] = nexus_db.contar_usuarios()
    return jsonify(datos)


@app.route("/api/stripe/webhook", methods=["POST"])
def stripe_webhook():
    """Webhook de Stripe: al completar el pago, activa el plan del usuario."""
    try:
        evento = pagos.verificar_webhook(request.get_data(), request.headers.get("Stripe-Signature", ""))
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    if evento.get("type") == "checkout.session.completed":
        sesion = evento.get("data", {}).get("object", {})
        email = sesion.get("customer_email") or (sesion.get("customer_details") or {}).get("email")
        plan = (sesion.get("metadata") or {}).get("plan", "pro")
        if email:
            u = nexus_db.usuario_por_email(email)
            if u:
                nexus_db.cambiar_plan(u["id"], plan)
    return jsonify({"ok": True})


@app.route("/api/setup-status")
def setup_status():
    """Qué está configurado, para el asistente de onboarding."""
    return jsonify({
        "api_key": bool(os.environ.get("ANTHROPIC_API_KEY")),
        "ollama": nexus_ollama.disponible(),
        "ninjatrader": nt.carpeta_ok(),
        "telegram": bool(nexus._env("NEXUS_TELEGRAM_TOKEN", "")),
        "google": google.configurado(),
    })


@app.route("/api/panel")
def panel():
    """Datos para el panel-dashboard: estado de NinjaTrader y tareas pendientes."""
    return jsonify({
        "nt": {"ok": nt.carpeta_ok(), "carpeta": nt.NT_FOLDER, "cuenta": nt.NT_ACCOUNT},
        "tareas": [tareas.dto(t) for t in tareas.filtrar("pendientes")],
        "resumen": tareas.resumen_pendientes(),
    })


@app.route("/api/memoria")
def memoria_api():
    """Lista la memoria a largo plazo (para gestionarla desde el panel)."""
    return jsonify({"notas": nexus.cargar_notas()})


@app.route("/api/memoria/agregar", methods=["POST"])
def memoria_agregar_api():
    body = request.get_json(silent=True) or {}
    texto = (body.get("texto") or "").strip()
    if not texto:
        return jsonify({"ok": False, "error": "texto vacio"}), 400
    ok = nexus.guardar_nota(texto, (body.get("categoria") or "general"))
    return jsonify({"ok": ok})


@app.route("/api/memoria/olvidar", methods=["POST"])
def memoria_olvidar_api():
    body = request.get_json(silent=True) or {}
    ref = (body.get("ref") or "").strip()
    if not ref:
        return jsonify({"ok": False, "error": "falta ref"}), 400
    msg = nexus.olvidar_nota(ref)
    return jsonify({"ok": "olvidado" in msg.lower(), "msg": msg})


@app.route("/api/diario")
def diario_api():
    """Diario de trading (resumen de la bitacora) para el panel."""
    return jsonify({"texto": nt.diario()})


@app.route("/api/noticias")
def noticias_api():
    """Titulares de mercado para el panel."""
    return jsonify({"texto": noticias.tool_noticias({})})


@app.route("/api/clima")
def clima_api():
    """Clima de una ciudad (o la de por defecto) para el panel."""
    return jsonify({"texto": clima.tool_clima({"ciudad": request.args.get("ciudad", "")})})


@app.route("/api/gastos")
def gastos_api():
    """Resumen de gastos del mes para el panel."""
    return jsonify({"texto": gastos.tool_resumen_gastos({"mes": request.args.get("mes", "")})})


@app.route("/api/gasto/agregar", methods=["POST"])
def gasto_agregar_api():
    """Registra un gasto desde el panel."""
    body = request.get_json(silent=True) or {}
    try:
        g = gastos.agregar(body.get("monto"), body.get("categoria", "general"),
                           body.get("descripcion", ""))
    except ValueError as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    return jsonify({"ok": True, "gasto": g})


@app.route("/api/trades/stats")
def trades_stats_api():
    """Estadisticas de trading + curva de equity. Filtros opcionales: instrument,
    desde, hasta (AAAA-MM-DD)."""
    import math as _math
    g = request.args.get
    ops = analitica.filtrar(instrument=g("instrument", ""), desde=g("desde", ""), hasta=g("hasta", ""))
    s = analitica.estadisticas(ops)
    if s.get("profit_factor") == _math.inf:   # JSON no admite Infinity: lo marcamos aparte
        s["profit_factor"] = None
        s["profit_factor_infinito"] = True
    return jsonify({"stats": s, "equity": analitica.curva_equity(ops),
                    "instrumentos": analitica.instrumentos()})


@app.route("/api/trades")
def trades_lista_api():
    """Lista las últimas operaciones (más recientes primero). Filtros opcionales:
    instrument, desde, hasta (AAAA-MM-DD)."""
    g = request.args.get
    ops = list(reversed(analitica.filtrar(instrument=g("instrument", ""),
                                          desde=g("desde", ""), hasta=g("hasta", ""))))
    try:
        n = int(request.args.get("n", 20))
    except (TypeError, ValueError):
        n = 20
    return jsonify({"ops": ops[:max(1, min(n, 200))]})


@app.route("/api/trades/export.csv")
def trades_export_csv():
    """Descarga todas las operaciones en CSV (para Excel/impuestos/análisis)."""
    csv_txt = analitica.exportar_csv()
    return Response(csv_txt, mimetype="text/csv", headers={
        "Content-Disposition": "attachment; filename=nexus-operaciones.csv"})


@app.route("/api/trades/import", methods=["POST"])
def trades_import_csv():
    """Importa operaciones desde un CSV (campo 'csv' en JSON o archivo subido)."""
    texto = ""
    if request.files.get("file"):
        texto = request.files["file"].read().decode("utf-8", "replace")
    else:
        texto = (request.get_json(silent=True) or {}).get("csv", "")
    if not texto.strip():
        return jsonify({"ok": False, "error": "CSV vacío"}), 400
    r = analitica.importar_csv(texto)
    return jsonify({"ok": True, **r})


@app.route("/api/trade/eliminar", methods=["POST"])
def trade_eliminar_api():
    """Elimina una operación por su id."""
    body = request.get_json(silent=True) or {}
    ref = (body.get("ref") or "").strip()
    if not ref:
        return jsonify({"ok": False, "error": "falta ref"}), 400
    msg = analitica.eliminar(ref)
    return jsonify({"ok": "eliminada" in msg.lower(), "msg": msg})


@app.route("/api/trade", methods=["POST"])
def trade_agregar_api():
    """Registra una operacion cerrada (con su resultado) desde el panel."""
    body = request.get_json(silent=True) or {}
    try:
        o = analitica.registrar(body.get("instrument", ""), body.get("pnl"),
                                body.get("lado", ""), body.get("qty", 0),
                                body.get("entrada"), body.get("salida"),
                                body.get("notas", ""), body.get("fecha", ""), body.get("r"))
    except ValueError as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    return jsonify({"ok": True, "op": o})


@app.route("/api/riesgo")
def riesgo_api():
    """Calculadora de tamano de posicion por % de riesgo (para el panel)."""
    g = request.args.get
    try:
        r = analitica.tamano_posicion(g("saldo"), g("riesgo_pct"), g("entrada"),
                                      g("stop"), g("valor_por_punto", 1.0))
    except ValueError as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    return jsonify({"ok": True, "resultado": r})


@app.route("/api/nt/precio")
def nt_precio_api():
    """Precio de un instrumento via NinjaTrader (para la watchlist del panel)."""
    inst = (request.args.get("instrument") or "").strip()
    tipo = (request.args.get("tipo") or "LAST").strip().upper()
    if not inst:
        return jsonify({"ok": False, "error": "falta el instrumento"}), 400
    try:
        valor = nt.leer_precio(inst, tipo)
        return jsonify({"ok": True, "instrument": inst.upper(), "tipo": tipo, "precio": valor})
    except Exception as e:
        return jsonify({"ok": False, "instrument": inst.upper(), "error": str(e)})


@app.route("/api/tarea/completar", methods=["POST"])
def completar_tarea_api():
    """Marca una tarea como completada desde el panel."""
    body = request.get_json(silent=True) or {}
    ref = (body.get("ref") or "").strip()
    if not ref:
        return jsonify({"ok": False, "error": "falta ref"}), 400
    msg = tareas.completar(ref)
    return jsonify({"ok": "completada" in msg.lower(), "msg": msg})


@app.route("/api/tarea/agregar", methods=["POST"])
def agregar_tarea_api():
    """Crea una tarea desde el panel."""
    body = request.get_json(silent=True) or {}
    try:
        t = tareas.agregar(body.get("texto", ""), body.get("vence", ""), body.get("prioridad", "media"))
    except ValueError as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    return jsonify({"ok": True, "tarea": tareas.dto(t)})


@app.route("/api/push/clave")
def push_clave_api():
    """Clave pública VAPID + si el push real está configurado (para el navegador)."""
    return jsonify({"configurado": push.configurado(), "clave": push.clave_publica()})


@app.route("/api/push/suscribir", methods=["POST"])
def push_suscribir_api():
    """Guarda una suscripción de PushManager para enviarle avisos aunque esté cerrado."""
    sub = request.get_json(silent=True) or {}
    ok = push.agregar_sub(sub)
    return jsonify({"ok": ok})


@app.route("/api/alertas")
def alertas_api():
    """Lista las alertas y, de paso, las evalua: las que se disparan se devuelven en
    'disparadas' para que el navegador notifique."""
    disparadas = alertas.evaluar()
    return jsonify({"alertas": [alertas.dto(a) for a in alertas.cargar()],
                    "disparadas": disparadas})


@app.route("/api/alerta", methods=["POST"])
def crear_alerta_api():
    body = request.get_json(silent=True) or {}
    try:
        a = alertas.agregar(body.get("instrument", ""), body.get("condicion", ">="), body.get("precio"))
    except ValueError as e:
        return jsonify({"ok": False, "error": str(e)}), 400
    return jsonify({"ok": True, "alerta": alertas.dto(a)})


@app.route("/api/alerta/eliminar", methods=["POST"])
def eliminar_alerta_api():
    body = request.get_json(silent=True) or {}
    ref = (body.get("ref") or "").strip()
    if not ref:
        return jsonify({"ok": False, "error": "falta ref"}), 400
    msg = alertas.eliminar(ref)
    return jsonify({"ok": "eliminada" in msg.lower(), "msg": msg})


@app.route("/api/conversaciones")
def listar_convs():
    data = cargar_convs()
    return jsonify([{"id": c["id"], "titulo": c["titulo"], "creado": c.get("creado", "")}
                    for c in data["convs"]])


@app.route("/api/conversacion/<cid>")
def obtener_conv(cid):
    data = cargar_convs()
    c = buscar_conv(data, cid)
    if not c:
        return jsonify({"error": "no existe"}), 404
    return jsonify({"id": c["id"], "titulo": c["titulo"], "turnos": c["turnos"]})


@app.route("/api/conversacion/<cid>/borrar", methods=["POST"])
def borrar_conv(cid):
    data = cargar_convs()
    data["convs"] = [c for c in data["convs"] if c["id"] != cid]
    guardar_convs(data)
    return jsonify({"ok": True})


@app.route("/api/conversacion/<cid>/renombrar", methods=["POST"])
def renombrar_conv(cid):
    body = request.get_json(silent=True) or {}
    titulo = (body.get("titulo") or "").strip()[:60]
    if not titulo:
        return jsonify({"ok": False, "error": "titulo vacio"}), 400
    data = cargar_convs()
    c = buscar_conv(data, cid)
    if not c:
        return jsonify({"ok": False, "error": "no existe"}), 404
    c["titulo"] = titulo
    guardar_convs(data)
    return jsonify({"ok": True, "titulo": titulo})


@app.route("/api/conversacion/<cid>/resumen", methods=["POST"])
def resumir_conv(cid):
    """Resume una conversacion larga (titulo + viñetas) usando el modelo activo."""
    data = cargar_convs()
    c = buscar_conv(data, cid)
    if not c:
        return jsonify({"ok": False, "error": "no existe"}), 404
    texto = "\n".join(f"{t['role']}: {t.get('text', '')}" for t in c.get("turnos", []))
    if not texto.strip():
        return jsonify({"ok": False, "error": "conversacion vacia"}), 400
    try:
        resumen = nexus.resumir_texto(texto)
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500
    return jsonify({"ok": True, "resumen": resumen})


@app.route("/api/nueva", methods=["POST"])
def nueva_conv():
    # Devuelve un id; la conversacion se persiste al primer mensaje.
    return jsonify({"id": uuid.uuid4().hex[:12]})


@app.route("/api/confirm", methods=["POST"])
def confirmar():
    """El navegador aprueba/deniega una accion peligrosa pendiente."""
    body = request.get_json(silent=True) or {}
    rid = (body.get("rid") or "").strip()
    ok = bool(body.get("ok"))
    with _lock:
        estado = _pendientes.get(rid)
        if estado:
            estado["ok"] = ok
            estado["event"].set()
    return jsonify({"ok": bool(estado)})


@app.route("/api/vision", methods=["POST"])
def vision_api():
    """Analiza una imagen con la vision de Claude y la guarda en la conversacion."""
    body = request.get_json(silent=True) or {}
    data = (body.get("image") or "").strip()
    prompt = (body.get("prompt") or "").strip()
    cid = (body.get("cid") or "").strip()
    if not data:
        return jsonify({"ok": False, "error": "falta la imagen"}), 400
    # Acepta data-URL (data:image/png;base64,XXXX) o base64 puro.
    media_type = "image/jpeg"
    if data.startswith("data:"):
        try:
            cabecera, data = data.split(",", 1)
            media_type = cabecera.split(":", 1)[1].split(";", 1)[0] or media_type
        except (ValueError, IndexError):
            return jsonify({"ok": False, "error": "imagen invalida"}), 400
    try:
        texto, usage = nexus.analizar_imagen(data, media_type, prompt)
    except Exception as e:
        return jsonify({"ok": False, "error": str(e)}), 500
    # Persistimos el turno (la imagen no se guarda; sí el prompt y la respuesta).
    if cid:
        convs = cargar_convs()
        conv = buscar_conv(convs, cid)
        if conv is None:
            conv = {"id": cid, "titulo": (prompt or "Imagen")[:42], "creado": ahora(), "turnos": []}
            convs["convs"].insert(0, conv)
        conv["turnos"].append({"role": "user", "text": "🖼️ " + (prompt or "(imagen)")})
        conv["turnos"].append({"role": "assistant", "text": texto, "tools": ["vision"]})
        guardar_convs(convs)
    costo = round(nexus.costo_estimado(nexus.MODEL, usage.get("in", 0), usage.get("out", 0)), 5)
    return jsonify({"ok": True, "texto": texto, "usage": usage, "costo": costo})


@app.route("/api/stream")
def stream():
    msg = (request.args.get("msg") or "").strip()
    cid = (request.args.get("cid") or "").strip()
    if not msg or not cid:
        return Response(sse("done", {}), mimetype="text/event-stream")

    model = modelo_pedido()
    usar_ollama = nexus.BACKEND == "ollama" or (request.args.get("model") or "") == "ollama"
    regen = (request.args.get("regen") or "") == "1"
    nombre = (request.args.get("nombre") or "").strip()[:40]
    system_prompt = nexus.construir_system_prompt() + SYSTEM_WEB_EXTRA
    if nombre:
        system_prompt += f"\n\nEl usuario prefiere que lo llames: {nombre}."

    def gen():
        data = cargar_convs()
        conv = buscar_conv(data, cid)
        nueva = conv is None
        if nueva:
            conv = {"id": cid, "titulo": msg[:42] or "Conversacion",
                    "creado": ahora(), "turnos": []}
            data["convs"].insert(0, conv)
        elif regen and len(conv["turnos"]) >= 2:
            # Regenerar: descartamos el ultimo par (usuario + asistente) para rehacerlo.
            conv["turnos"] = conv["turnos"][:-2]

        # Reconstruimos el contexto (texto simple) y agregamos el nuevo mensaje.
        api_messages = [{"role": t["role"], "content": t["text"]} for t in conv["turnos"]]
        api_messages.append({"role": "user", "content": msg})
        api_messages = nexus.recortar_contexto(api_messages)

        texto_final = ""
        tin = tout = 0
        tools_usados = []
        tool_calls = []  # bloques completos: {name, detalle, resultado} para persistir

        # ---- Backend LOCAL (Ollama): coste 0, sin tokens de la API ----
        if usar_ollama:
            oll_msgs = [{"role": t["role"], "content": t["text"]} for t in conv["turnos"]]
            oll_msgs.append({"role": "user", "content": msg})
            oll_msgs = nexus.recortar_contexto(oll_msgs)
            try:
                for evt, pl in nexus_ollama.chat_eventos(
                        oll_msgs, system_prompt, nexus_ollama.tools_ollama(False), ejecutar_web):
                    if evt == "delta":
                        texto_final += pl
                        yield sse("delta", {"text": pl})
                    elif evt == "tool":
                        tools_usados.append(pl)
                        yield sse("tool", {"name": pl})
                    elif evt == "fin":
                        tin, tout = pl["in"], pl["out"]
                        if pl["text"]:
                            texto_final = pl["text"]
            except Exception as e:
                yield sse("error", {"msg": _error_amable(e, ollama=True)})
            conv["turnos"].append({"role": "user", "text": msg})
            conv["turnos"].append({"role": "assistant", "text": texto_final,
                                   "tools": list(dict.fromkeys(tools_usados))})
            guardar_convs(data)
            if tin or tout:
                yield sse("usage", {"in": tin, "out": tout,
                                    "modelo": nexus_ollama.OLLAMA_MODEL, "costo": 0})
            yield sse("done", {"cid": cid, "nueva": nueva, "titulo": conv["titulo"]})
            return

        # ---- Backend Claude (API de Anthropic) ----
        client = anthropic.Anthropic()
        # Si la cuenta/modelo no admite funciones avanzadas (thinking adaptativo o la
        # busqueda web del servidor), reintentamos automaticamente en "modo compatible"
        # (sin thinking y sin web_search) en vez de fallar con un error.
        degradado = False
        try:
            for _ in range(10):
                tools_actuales = TOOLS_WEB if not degradado else [
                    t for t in TOOLS_WEB if not str(t.get("type", "")).startswith("web_search")]
                _kw = dict(model=model, max_tokens=nexus.MAX_TOKENS, system=system_prompt,
                           tools=tools_actuales, messages=api_messages)
                _th = None if degradado else nexus.thinking_para(model)
                if _th:
                    _kw["thinking"] = _th
                try:
                    with client.messages.stream(**_kw) as s:
                        for texto in s.text_stream:
                            texto_final += texto
                            yield sse("delta", {"text": texto})
                        final = s.get_final_message()
                except Exception as e:
                    # Solo reintentamos si aun no hay texto (error de validacion inicial).
                    if not degradado and not texto_final:
                        degradado = True
                        nexus_util.log(f"Claude: reintentando en modo compatible ({e})", "WARN")
                        continue
                    raise

                if getattr(final, "usage", None):
                    tin += final.usage.input_tokens
                    tout += final.usage.output_tokens

                api_messages.append({"role": "assistant", "content": final.content})

                if final.stop_reason == "end_turn":
                    break
                if final.stop_reason == "pause_turn":
                    continue
                if final.stop_reason == "tool_use":
                    resultados = []
                    for b in final.content:
                        if b.type != "tool_use":
                            continue
                        tools_usados.append(b.name)
                        if b.name in PELIGROSAS and WEB_ACCIONES:
                            # --- Handshake de confirmacion con el navegador ---
                            rid = uuid.uuid4().hex[:10]
                            ev = threading.Event()
                            with _lock:
                                _pendientes[rid] = {"event": ev, "ok": False}
                            yield sse("confirm", {
                                "rid": rid, "name": b.name,
                                "resumen": resumen_accion(b.name, b.input),
                            })
                            aprobado = ev.wait(timeout=150)
                            with _lock:
                                estado = _pendientes.pop(rid, None)
                            if aprobado and estado and estado["ok"]:
                                yield sse("tool", {"name": b.name})
                                salida = ejecutar_peligrosa(b.name, b.input)
                            else:
                                salida = ("El usuario no aprobo la accion "
                                          "(denegada o sin respuesta a tiempo).")
                        else:
                            yield sse("tool", {"name": b.name})
                            salida = ejecutar_web(b.name, b.input)
                        resultados.append({
                            "type": "tool_result",
                            "tool_use_id": b.id,
                            "content": salida,
                        })
                        tool_calls.append({"name": b.name, "detalle": detalle_tool(b.name, b.input),
                                           "resultado": str(salida)[:500]})
                    api_messages.append({"role": "user", "content": resultados})
                    continue
                break
        except Exception as e:
            yield sse("error", {"msg": _error_amable(e, ollama=usar_ollama)})

        # Persistimos el turno (texto + bloques de tool-use, para re-renderizar al recargar).
        conv["turnos"].append({"role": "user", "text": msg})
        conv["turnos"].append({"role": "assistant", "text": texto_final,
                               "tools": list(dict.fromkeys(tools_usados)),
                               "tool_calls": tool_calls})
        guardar_convs(data)

        if tin or tout:
            yield sse("usage", {
                "in": tin, "out": tout, "modelo": model,
                "costo": round(nexus.costo_estimado(model, tin, tout), 5),
            })
        yield sse("done", {"cid": cid, "nueva": nueva, "titulo": conv["titulo"]})

    return Response(
        gen(),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


def main():
    if nexus.BACKEND != "ollama" and not os.environ.get("ANTHROPIC_API_KEY"):
        sys.exit('Falta ANTHROPIC_API_KEY. Configurala con:  setx ANTHROPIC_API_KEY "sk-ant-..."')
    import webbrowser
    port = int(nexus._env("NEXUS_PORT", "5000"))
    # Por seguridad escucha solo en 127.0.0.1 (solo esta PC). Para abrir Nexus desde
    # el movil en tu red local (misma WiFi), arranca con NEXUS_HOST=0.0.0.0 y entra
    # desde el telefono a http://<IP-de-tu-PC>:5000  (averigua la IP con 'ipconfig').
    host = nexus._env("NEXUS_HOST", "127.0.0.1")
    url = f"http://127.0.0.1:{port}"
    if nexus._env("NEXUS_OPEN", "1").lower() not in ("0", "false", "no"):
        threading.Timer(1.2, lambda: webbrowser.open(url)).start()
    extra = "  [acciones de sistema ON]" if WEB_ACCIONES else ""
    red = "  [accesible en tu red local]" if host not in ("127.0.0.1", "localhost") else ""
    print(f"NEXUS web encendido en {url}{extra}{red}   (Ctrl+C para detener)")
    if host not in ("127.0.0.1", "localhost") and not NEXUS_PASSWORD:
        print("  AVISO: estas exponiendo Nexus sin contrasena. Define NEXUS_PASSWORD "
              "para protegerlo antes de abrirlo fuera de tu red.")
    # Canales proactivos: bot de Telegram + scheduler (resumen matutino / alertas).
    _arrancar_proactivo()
    app.run(host=host, port=port, threaded=True)


def _arrancar_proactivo():
    """Arranca, en hilos daemon, el bot de Telegram y el scheduler si estan configurados."""
    try:
        import nexus_scheduler
        import nexus_telegram
        if nexus_telegram.configurado():
            threading.Thread(target=nexus_telegram.run, daemon=True, name="nexus-telegram").start()
            nexus_scheduler.iniciar_en_hilo()
            print("  [Telegram + scheduler proactivo activos]")
            nexus_util.log("Modo proactivo iniciado (Telegram + scheduler)")
    except Exception as e:
        print(f"  (no se pudo iniciar el modo proactivo: {e})")
        nexus_util.log(f"Fallo al iniciar modo proactivo: {e}", "ERROR")


if __name__ == "__main__":
    main()
