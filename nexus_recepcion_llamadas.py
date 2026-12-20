#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
RECEPCIONISTA IA — LLAMADA PERDIDA -> WhatsApp (Twilio), multi-tenant.

Cuando un cliente llama al negocio y nadie contesta, le escribimos al momento por
WhatsApp (o SMS) y el recepcionista sigue la conversacion por el canal de WhatsApp
que ya existe. Asi el oficio que esta subido a un techo no pierde el trabajo.

Dos formas de conectarlo (elige una por negocio):

  A) NUMERO TWILIO COMO NUMERO DEL NEGOCIO (con `reenviar_a`):
     El cliente llama al numero Twilio -> lo pasamos al movil del dueño (<Dial>)
     -> si no contesta en `timeout` segundos (o comunica, o el cliente cuelga),
     es llamada perdida -> mensaje al cliente.
     Si el negocio deja de pagar, las llamadas SE SIGUEN PASANDO al dueño (solo se
     apaga el mensaje automatico): nunca le cortamos el telefono.

  B) DESVIO CONDICIONAL DESDE SU NUMERO DE SIEMPRE (sin `reenviar_a`):
     El dueño programa en su operador "desviar si no contesto" hacia el numero
     Twilio (en EE. UU. suele ser *71 + numero, segun operador). Toda llamada que
     llega a Twilio YA es una perdida -> mensaje al cliente.

En Twilio, configura el numero de voz: "A call comes in" -> Webhook (POST)
    https://tu-dominio.com/voz/entrante

Canal del mensaje (`canal`):
  - "whatsapp": exige el numero de WhatsApp del negocio (wa_number) y una PLANTILLA
    aprobada por Meta (`wa_template_sid`, Content SID "HX..."): WhatsApp no deja
    que un negocio escriba primero sin plantilla. Variable {{1}} = nombre del negocio.
  - "sms": SMS desde el numero de voz. En EE. UU. requiere registro A2P 10DLC (o
    verificacion toll-free) en Twilio, o los mensajes se bloquean.
  - "auto" (defecto): WhatsApp si esta todo configurado; si falla o no, SMS.

Antispam: como mucho un mensaje por cliente y negocio cada 12 h.

Configuracion (entorno):
    NEXUS_TWILIO_ACCOUNT_SID   Account SID (para enviar mensajes por la API).
    NEXUS_TWILIO_AUTH_TOKEN    Token (firma de webhooks + API). Compartido con WhatsApp.

Diseño testeable sin red: la decision (`procesar_fin_llamada`) y el TwiML son
puros; el envio va detras de `fijar_enviador`.
"""

import base64
import datetime
import json
import os
import re
import sqlite3
import urllib.parse
import urllib.request
import uuid

import nexus_db
import nexus_recepcion_saas as saas
import nexus_recepcion_whatsapp as wa
import nexus_util

ACCOUNT_SID = os.environ.get("NEXUS_TWILIO_ACCOUNT_SID", "")
VENTANA_HORAS = 12
TIMEOUT_DEFECTO = 20
_PERDIDAS = {"no-answer", "busy", "failed", "canceled"}  # DialCallStatus
_TEL_RE = re.compile(r"^\+[1-9]\d{7,14}$")  # E.164
# Numeros que Twilio pone en From cuando el llamante oculta su numero
# (anonymous / restricted / unknown / blocked): no se les puede escribir.
_OCULTOS = {"+266696687", "+7378742833", "+8656696", "+2562533"}

MENSAJE_DEFECTO = ("Hola, te escribimos de {negocio}. Vimos tu llamada y ahora "
                   "mismo no pudimos contestar. ¿En que te podemos ayudar? "
                   "Responde a este mensaje y te atendemos al momento.")
VOZ_PERDIDA = ("Ahora mismo no podemos atenderte. Te acabamos de enviar un mensaje "
               "para ayudarte enseguida. Gracias.")


# --------------------------- Base de datos ---------------------------

def _conn():
    conn = sqlite3.connect(nexus_db.DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init() -> None:
    wa.init()
    with _conn() as c:
        c.execute("""CREATE TABLE IF NOT EXISTS llamadas_config(
            slug TEXT PRIMARY KEY,
            voz_number TEXT NOT NULL UNIQUE,
            reenviar_a TEXT DEFAULT '',
            canal TEXT DEFAULT 'auto',
            wa_template_sid TEXT DEFAULT '',
            mensaje TEXT DEFAULT '',
            timeout INTEGER DEFAULT 20,
            activo INTEGER DEFAULT 1)""")
        c.execute("""CREATE TABLE IF NOT EXISTS llamadas_perdidas(
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL,
            creado TEXT NOT NULL,
            cliente TEXT NOT NULL,
            estado_llamada TEXT DEFAULT '',
            canal TEXT DEFAULT '',
            enviado INTEGER DEFAULT 0,
            detalle TEXT DEFAULT '')""")
        c.execute("CREATE INDEX IF NOT EXISTS idx_llam_slug_cli ON llamadas_perdidas(slug, cliente)")


def _tel(numero: str) -> str:
    """Normaliza a E.164 (+13055551234). Devuelve '' si no es un numero valido."""
    n = re.sub(r"[^\d+]", "", (numero or "").replace("whatsapp:", ""))
    if n and not n.startswith("+"):
        n = "+1" + n if len(n) == 10 else "+" + n   # 10 digitos -> EE. UU.
    return n if _TEL_RE.match(n) and n not in _OCULTOS else ""


def configurar(slug: str, voz_number: str, reenviar_a: str = "", canal: str = "auto",
               wa_template_sid: str = "", mensaje: str = "", timeout: int = TIMEOUT_DEFECTO,
               activo: bool = True) -> dict:
    if saas.obtener_negocio(slug) is None:
        raise ValueError(f"No existe el negocio '{slug}'.")
    voz = _tel(voz_number)
    if not voz:
        raise ValueError("voz_number debe ser un telefono valido (p. ej. +13055551234).")
    reenv = _tel(reenviar_a) if reenviar_a else ""
    if reenviar_a and not reenv:
        raise ValueError("reenviar_a debe ser un telefono valido.")
    if reenv and reenv == voz:
        raise ValueError("reenviar_a no puede ser el mismo numero de Twilio (bucle).")
    canal = (canal or "auto").lower()
    if canal not in ("auto", "whatsapp", "sms"):
        raise ValueError("canal debe ser auto, whatsapp o sms.")
    timeout = max(5, min(60, int(timeout)))
    init()
    try:
        with _conn() as c:
            c.execute("""INSERT INTO llamadas_config(slug, voz_number, reenviar_a, canal,
                         wa_template_sid, mensaje, timeout, activo) VALUES(?,?,?,?,?,?,?,?)
                         ON CONFLICT(slug) DO UPDATE SET voz_number=excluded.voz_number,
                         reenviar_a=excluded.reenviar_a, canal=excluded.canal,
                         wa_template_sid=excluded.wa_template_sid, mensaje=excluded.mensaje,
                         timeout=excluded.timeout, activo=excluded.activo""",
                      (slug, voz, reenv, canal, (wa_template_sid or "").strip(),
                       (mensaje or "").strip(), timeout, 1 if activo else 0))
    except sqlite3.IntegrityError:
        raise ValueError(f"El numero {voz} ya esta asignado a otro negocio.")
    return obtener_config(slug)


def obtener_config(slug: str):
    init()
    with _conn() as c:
        row = c.execute("SELECT * FROM llamadas_config WHERE slug=?", (slug or "",)).fetchone()
    if not row:
        return None
    d = dict(row)
    d["activo"] = bool(d["activo"])
    return d


def negocio_por_voz(numero: str):
    n = _tel(numero)
    if not n:
        return None
    init()
    with _conn() as c:
        row = c.execute("SELECT slug FROM llamadas_config WHERE voz_number=?", (n,)).fetchone()
    return row["slug"] if row else None


def listar_perdidas(slug: str) -> list:
    init()
    with _conn() as c:
        rows = c.execute("SELECT * FROM llamadas_perdidas WHERE slug=? ORDER BY creado DESC",
                         (slug,)).fetchall()
    return [dict(r) for r in rows]


def _ya_avisado(slug: str, cliente: str, ahora: datetime.datetime) -> bool:
    desde = (ahora - datetime.timedelta(hours=VENTANA_HORAS)).strftime("%Y-%m-%d %H:%M:%S")
    with _conn() as c:
        row = c.execute("""SELECT 1 FROM llamadas_perdidas WHERE slug=? AND cliente=?
                           AND enviado=1 AND creado>=? LIMIT 1""", (slug, cliente, desde)).fetchone()
    return row is not None


# --------------------------- Envio (Twilio REST) ---------------------------

def _enviar_twilio(datos: dict) -> str:
    """Envia un mensaje con la API REST de Twilio. Devuelve el SID del mensaje."""
    token = wa.AUTH_TOKEN
    if not (ACCOUNT_SID and token):
        raise RuntimeError("Falta NEXUS_TWILIO_ACCOUNT_SID o NEXUS_TWILIO_AUTH_TOKEN.")
    url = f"https://api.twilio.com/2010-04-01/Accounts/{ACCOUNT_SID}/Messages.json"
    auth = base64.b64encode(f"{ACCOUNT_SID}:{token}".encode()).decode()
    req = urllib.request.Request(url, data=urllib.parse.urlencode(datos).encode(),
                                 headers={"Authorization": f"Basic {auth}",
                                          "Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.loads(r.read().decode("utf-8", "replace")).get("sid", "")


_ENVIADOR = None


def fijar_enviador(fn) -> None:
    """Sustituye el envio (tests). fn(datos: dict) -> sid. None = Twilio real."""
    global _ENVIADOR
    _ENVIADOR = fn


def _enviar(datos: dict) -> str:
    return (_ENVIADOR or _enviar_twilio)(datos)


def enviar_aviso(slug: str, cliente: str) -> tuple:
    """Manda el mensaje de 'llamada perdida' al cliente. Devuelve (canal, detalle).
    Intenta WhatsApp (plantilla) y, en modo auto, cae a SMS si no se puede."""
    cfg = obtener_config(slug)
    negocio = saas.obtener_negocio(slug)
    nombre = negocio.get("nombre", "")
    wa_num = (negocio.get("wa_number") or "").strip()
    errores = []
    if cfg["canal"] in ("auto", "whatsapp") and wa_num and cfg["wa_template_sid"]:
        try:
            sid = _enviar({"From": wa_num, "To": f"whatsapp:{cliente}",
                           "ContentSid": cfg["wa_template_sid"],
                           "ContentVariables": json.dumps({"1": nombre})})
            return "whatsapp", sid
        except Exception as e:
            errores.append(f"whatsapp: {e}")
    elif cfg["canal"] == "whatsapp":
        errores.append("whatsapp: falta wa_number del negocio o wa_template_sid")
    if cfg["canal"] in ("auto", "sms"):
        texto = (cfg["mensaje"] or MENSAJE_DEFECTO).replace("{negocio}", nombre)
        try:
            sid = _enviar({"From": cfg["voz_number"], "To": cliente, "Body": texto})
            return "sms", sid
        except Exception as e:
            errores.append(f"sms: {e}")
    raise RuntimeError("; ".join(errores) or "sin canal configurado")


# --------------------------- Logica de la llamada ---------------------------

def registrar_perdida(slug: str, cliente_raw: str, estado_llamada: str = "",
                      ahora: datetime.datetime = None) -> dict:
    """Registra la llamada perdida, avisa al cliente (si toca) y al dueño.
    Nunca lanza: devuelve {enviado, canal, motivo}."""
    ahora = ahora or datetime.datetime.now()
    cliente = _tel(cliente_raw)
    fila = {"id": uuid.uuid4().hex[:10], "slug": slug,
            "creado": ahora.strftime("%Y-%m-%d %H:%M:%S"),
            "cliente": cliente or (cliente_raw or "desconocido")[:32],
            "estado_llamada": estado_llamada or "", "canal": "", "enviado": 0, "detalle": ""}
    cfg = obtener_config(slug)
    negocio = saas.obtener_negocio(slug)
    repetida = False
    if not cliente:
        fila["detalle"] = "numero oculto o invalido: no se puede escribir"
    elif not (cfg and cfg["activo"]) or not saas.negocio_activo(negocio):
        fila["detalle"] = "aviso desactivado o negocio inactivo"
    elif _ya_avisado(slug, cliente, ahora):
        repetida = True
        fila["detalle"] = f"ya se le escribio en las ultimas {VENTANA_HORAS} h"
    else:
        try:
            canal, sid = enviar_aviso(slug, cliente)
            fila.update(canal=canal, enviado=1, detalle=sid)
        except Exception as e:
            fila["detalle"] = f"no se pudo enviar: {e}"[:300]
            nexus_util.log(f"llamadas: aviso a {cliente} ({slug}) fallo: {e}", "WARN")
    with _conn() as c:
        c.execute("""INSERT INTO llamadas_perdidas(id, slug, creado, cliente, estado_llamada,
                     canal, enviado, detalle) VALUES(?,?,?,?,?,?,?,?)""", tuple(fila.values()))
    if negocio and cliente and not repetida:
        _avisar_dueno(negocio, fila)
    return {"enviado": bool(fila["enviado"]), "canal": fila["canal"], "motivo": fila["detalle"]}


def _avisar_dueno(negocio: dict, fila: dict) -> None:
    """Deja la llamada como lead en el panel del dueño y le avisa. Best-effort."""
    try:
        detalle = ("Llamada perdida; le escribimos por " + fila["canal"].upper()
                   if fila["enviado"] else f"Llamada perdida ({fila['detalle']})")
        lead = saas.capturar_lead(negocio["slug"], contacto=fila["cliente"],
                                  detalles=detalle, origen="llamada_perdida", avisar=False)
        saas.avisar_dueno(negocio, lead)
    except Exception as e:
        nexus_util.log(f"llamadas: aviso al dueño fallo: {e}", "WARN")


# --------------------------- TwiML de voz ---------------------------

def _xml(texto: str) -> str:
    return wa._escapar_xml(texto).replace('"', "&quot;")


def _voz(negocio: dict) -> str:
    return "en-US" if (negocio or {}).get("idioma", "es").startswith("en") else "es-MX"


def twiml_dial(numero: str, timeout: int, action: str, caller_id: str = "") -> str:
    cid = f' callerId="{_xml(caller_id)}"' if caller_id else ""
    return ('<?xml version="1.0" encoding="UTF-8"?><Response>'
            f'<Dial timeout="{int(timeout)}" action="{_xml(action)}" method="POST"{cid}>'
            f"{_xml(numero)}</Dial></Response>")


def twiml_decir(texto: str, idioma: str = "es-MX") -> str:
    return ('<?xml version="1.0" encoding="UTF-8"?><Response>'
            f'<Say language="{idioma}">{_xml(texto)}</Say><Hangup/></Response>')


TWIML_COLGAR = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>'


def procesar_entrante(destino: str, origen: str) -> str:
    """Llamada entrante a un numero Twilio. Devuelve TwiML. El action del <Dial> es
    RELATIVO: Twilio lo resuelve contra la URL a la que llamo (no depende de
    NEXUS_BASE_URL, que si faltara apuntaria a localhost)."""
    slug = negocio_por_voz(destino)
    cfg = obtener_config(slug) if slug else None
    if not cfg:
        return twiml_decir("Este numero no esta disponible.")
    negocio = saas.obtener_negocio(slug)
    if cfg["reenviar_a"]:
        # Modo A: pasar la llamada al dueño. Aunque el negocio no pague, se pasa.
        return twiml_dial(cfg["reenviar_a"], cfg["timeout"], "/voz/fin",
                          caller_id=_tel(origen))
    # Modo B: llega por desvio condicional -> ya es una llamada perdida.
    r = registrar_perdida(slug, origen, "desvio")
    if r["enviado"]:
        return twiml_decir(VOZ_PERDIDA, _voz(negocio))
    return twiml_decir("Ahora mismo no podemos atenderte. Por favor, intentalo mas tarde.",
                       _voz(negocio))


def procesar_fin_llamada(destino: str, origen: str, estado: str) -> str:
    """Resultado del <Dial> (DialCallStatus). Devuelve TwiML."""
    estado = (estado or "").lower()
    slug = negocio_por_voz(destino)
    if not slug or estado not in _PERDIDAS:
        return TWIML_COLGAR
    r = registrar_perdida(slug, origen, estado)
    if estado == "canceled":           # el cliente ya colgo: no hay a quien hablar
        return TWIML_COLGAR
    negocio = saas.obtener_negocio(slug)
    if r["enviado"]:
        return twiml_decir(VOZ_PERDIDA, _voz(negocio))
    return twiml_decir("Ahora mismo no podemos atenderte. Por favor, intentalo mas tarde.",
                       _voz(negocio))


# --------------------------- Webhooks (Flask blueprint) ---------------------------

def crear_blueprint():
    """Blueprint de voz (Twilio):
        POST /voz/entrante   llamada entrante -> <Dial> al dueño o aviso directo
        POST /voz/fin        resultado del <Dial> -> si no contesto, aviso al cliente
    """
    from flask import Blueprint, Response, request

    bp = Blueprint("recepcion_llamadas", __name__)

    def _firma_ok(params: dict) -> bool:
        if not wa.AUTH_TOKEN:
            return True   # pruebas locales sin token (como el webhook de WhatsApp)
        return wa.verificar_firma(wa.url_publica(request), params,
                                  request.headers.get("X-Twilio-Signature", ""))

    @bp.post("/voz/entrante")
    def entrante():
        p = request.form.to_dict()
        if not _firma_ok(p):
            return Response(TWIML_COLGAR, status=403, mimetype="text/xml")
        try:
            xml = procesar_entrante(p.get("To", ""), p.get("From", ""))
        except Exception as e:
            nexus_util.log(f"llamadas: error en entrante: {e}", "ERROR")
            xml = twiml_decir("Ahora mismo no podemos atenderte.")
        return Response(xml, mimetype="text/xml")

    @bp.post("/voz/fin")
    def fin():
        p = request.form.to_dict()
        if not _firma_ok(p):
            return Response(TWIML_COLGAR, status=403, mimetype="text/xml")
        try:
            xml = procesar_fin_llamada(p.get("To", ""), p.get("From", ""),
                                       p.get("DialCallStatus", ""))
        except Exception as e:
            nexus_util.log(f"llamadas: error en fin: {e}", "ERROR")
            xml = TWIML_COLGAR
        return Response(xml, mimetype="text/xml")

    return bp
