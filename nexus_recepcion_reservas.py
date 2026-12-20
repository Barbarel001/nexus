#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
RECEPCIONISTA IA — RESERVAS con Google Calendar (multi-tenant).

El recepcionista de cada negocio puede ver huecos libres y AGENDAR citas en el
Google Calendar del dueño. Solo ofrece horas que (1) estan dentro del horario de
reservas que fija el dueño y (2) estan libres en su calendario. Nunca inventa
huecos: antes de crear la cita vuelve a comprobar que sigue libre.

--- Como se conecta (una vez para ti, un minuto por cliente) ---
1) En https://console.cloud.google.com: crea un proyecto, habilita "Google
   Calendar API" y crea una CUENTA DE SERVICIO. Descarga su clave JSON.
2) En el servidor:  pip install -r requirements-google.txt
   y define  NEXUS_GOOGLE_SA_FILE=/ruta/clave.json  (o NEXUS_GOOGLE_SA_JSON con
   el contenido del JSON).
3) Cada dueño, en Google Calendar > Configuracion de su calendario > "Compartir
   con personas", añade el email de la cuenta de servicio (xxx@xxx.iam.gserviceaccount.com)
   con permiso "Hacer cambios en eventos". Su calendar_id es su email de Gmail
   (calendario principal) o el ID que aparece en "Integrar calendario".
4) Activa las reservas del negocio (onboarding_recepcion.py, bloque "reservas"):
       "reservas": {"calendar_id": "dueno@gmail.com", "duracion_min": 30,
                    "zona_horaria": "America/New_York",
                    "horario": {"lun": ["09:00-18:00"], "sab": ["10:00-14:00"]}}

Sin librerias o sin clave, las reservas quedan desactivadas y el recepcionista
sigue funcionando como antes (recoge el lead y el dueño confirma la cita).

Diseño testeable sin red: el calculo de huecos (`huecos_libres`) es PURO, y el
acceso a Google va detras de un backend sustituible (`fijar_backend`).
"""

import datetime
import json
import os
import re
import sqlite3
import threading
import uuid

import nexus_db
import nexus_util

try:  # zoneinfo es stdlib (3.9+); en Windows necesita el paquete 'tzdata'.
    from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
except ImportError:  # pragma: no cover
    ZoneInfo = None
    ZoneInfoNotFoundError = Exception

SA_FILE = os.environ.get("NEXUS_GOOGLE_SA_FILE", "")
SA_JSON = os.environ.get("NEXUS_GOOGLE_SA_JSON", "")
SCOPES = ["https://www.googleapis.com/auth/calendar"]

DIAS = ("lun", "mar", "mie", "jue", "vie", "sab", "dom")  # indice = weekday()
_NOMBRE_DIA = ("lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo")
HORARIO_DEFECTO = {"lun": ["09:00-18:00"], "mar": ["09:00-18:00"], "mie": ["09:00-18:00"],
                   "jue": ["09:00-18:00"], "vie": ["09:00-18:00"], "sab": ["10:00-14:00"],
                   "dom": []}
MAX_HUECOS = 10          # huecos que se ofrecen por dia (no abrumar al cliente)
MAX_RESERVAS_CONV = 2    # anti-spam: citas por conversacion
MAX_RESERVAS_DIA = 2     # anti-spam en servidor: por negocio y contacto, y por origen
                         # (IP o telefono), en 24 h. No depende de la sesion del navegador.
_CANDADOS = {}           # slug -> Lock: comprobar hueco + crear evento sin carreras
_CANDADOS_LOCK = threading.Lock()

_TRAMO_RE = re.compile(r"^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$")
_HORA_RE = re.compile(r"^(\d{1,2}):(\d{2})$")
_FECHA_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


# --------------------------- Base de datos ---------------------------

def _conn():
    conn = sqlite3.connect(nexus_db.DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init() -> None:
    """Crea las tablas de reservas si no existen. Idempotente."""
    with _conn() as c:
        c.execute("""CREATE TABLE IF NOT EXISTS reservas_config(
            slug TEXT PRIMARY KEY,
            calendar_id TEXT NOT NULL,
            zona_horaria TEXT DEFAULT 'America/New_York',
            duracion_min INTEGER DEFAULT 30,
            antelacion_horas INTEGER DEFAULT 2,
            dias_max INTEGER DEFAULT 30,
            horario TEXT DEFAULT '{}',
            activo INTEGER DEFAULT 1)""")
        c.execute("""CREATE TABLE IF NOT EXISTS reservas(
            id TEXT PRIMARY KEY,
            slug TEXT NOT NULL,
            creado TEXT NOT NULL,
            inicio TEXT NOT NULL,
            fin TEXT NOT NULL,
            nombre TEXT DEFAULT '',
            contacto TEXT DEFAULT '',
            servicio TEXT DEFAULT '',
            event_id TEXT DEFAULT '',
            estado TEXT DEFAULT 'confirmada')""")
        c.execute("CREATE INDEX IF NOT EXISTS idx_reservas_slug ON reservas(slug)")
        cols = {r["name"] for r in c.execute("PRAGMA table_info(reservas)").fetchall()}
        if "origen" not in cols:
            c.execute("ALTER TABLE reservas ADD COLUMN origen TEXT DEFAULT ''")


def _validar_horario(horario: dict) -> dict:
    limpio = {}
    for dia, tramos in (horario or {}).items():
        dia = (dia or "").strip().lower()[:3]
        if dia not in DIAS:
            raise ValueError(f"Dia invalido en horario: '{dia}'. Usa {', '.join(DIAS)}.")
        lista = []
        for t in tramos or []:
            m = _TRAMO_RE.match((t or "").replace(" ", ""))
            if not m:
                raise ValueError(f"Tramo invalido '{t}': usa 'HH:MM-HH:MM'.")
            h1, m1, h2, m2 = map(int, m.groups())
            if not (0 <= h1 <= 23 and 0 <= h2 <= 24 and m1 < 60 and m2 < 60) or (h1, m1) >= (h2, m2):
                raise ValueError(f"Tramo invalido '{t}'.")
            lista.append(f"{h1:02d}:{m1:02d}-{h2:02d}:{m2:02d}")
        limpio[dia] = lista
    return limpio


def _zona(nombre: str):
    if ZoneInfo is None:
        raise RuntimeError("zoneinfo no disponible (requiere Python 3.9+).")
    try:
        return ZoneInfo(nombre)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError(f"Zona horaria invalida: '{nombre}' (en Windows instala 'tzdata').")


def configurar(slug: str, calendar_id: str, zona_horaria: str = "America/New_York",
               duracion_min: int = 30, horario: dict = None, antelacion_horas: int = 2,
               dias_max: int = 30, activo: bool = True) -> dict:
    """Activa/actualiza las reservas de un negocio. Lanza ValueError si algo es invalido."""
    calendar_id = (calendar_id or "").strip()
    if not calendar_id:
        raise ValueError("Falta calendar_id (el email del calendario del dueño).")
    _zona(zona_horaria)
    duracion_min = int(duracion_min)
    if not 5 <= duracion_min <= 480:
        raise ValueError("duracion_min debe estar entre 5 y 480.")
    h = _validar_horario(horario if horario is not None else HORARIO_DEFECTO)
    init()
    with _conn() as c:
        c.execute("""INSERT INTO reservas_config(slug, calendar_id, zona_horaria, duracion_min,
                     antelacion_horas, dias_max, horario, activo) VALUES(?,?,?,?,?,?,?,?)
                     ON CONFLICT(slug) DO UPDATE SET calendar_id=excluded.calendar_id,
                     zona_horaria=excluded.zona_horaria, duracion_min=excluded.duracion_min,
                     antelacion_horas=excluded.antelacion_horas, dias_max=excluded.dias_max,
                     horario=excluded.horario, activo=excluded.activo""",
                  (slug, calendar_id, zona_horaria, duracion_min, max(0, int(antelacion_horas)),
                   max(1, int(dias_max)), json.dumps(h), 1 if activo else 0))
    return obtener_config(slug)


def obtener_config(slug: str):
    """Config de reservas del negocio (horario como dict) o None si no tiene."""
    init()
    with _conn() as c:
        row = c.execute("SELECT * FROM reservas_config WHERE slug=?", (slug or "",)).fetchone()
    if not row:
        return None
    d = dict(row)
    try:
        d["horario"] = json.loads(d.get("horario") or "{}")
    except ValueError:
        d["horario"] = {}
    d["activo"] = bool(d.get("activo"))
    return d


def habilitadas(slug: str) -> bool:
    """True si el negocio tiene reservas activas Y hay acceso a Google configurado."""
    cfg = obtener_config(slug)
    return bool(cfg and cfg["activo"]) and backend_disponible()


def listar_reservas(slug: str, desde: str = None) -> list:
    init()
    q, params = "SELECT * FROM reservas WHERE slug=?", [slug]
    if desde:
        q += " AND inicio>=?"
        params.append(desde)
    with _conn() as c:
        rows = c.execute(q + " ORDER BY inicio", params).fetchall()
    return [dict(r) for r in rows]


# --------------------------- Calculo de huecos (PURO) ---------------------------

def _solapa(a_ini, a_fin, b_ini, b_fin) -> bool:
    return a_ini < b_fin and b_ini < a_fin


def huecos_libres(cfg: dict, fecha: datetime.date, ocupados: list,
                  ahora: datetime.datetime) -> list:
    """Horas de inicio (datetime con zona) libres para `fecha`.

    cfg: config de reservas. ocupados: lista de (inicio, fin) datetimes con zona.
    ahora: datetime con zona. Respeta horario, duracion, antelacion y dias_max."""
    tz = _zona(cfg.get("zona_horaria") or "America/New_York")
    ahora = ahora.astimezone(tz)
    if fecha < ahora.date() or (fecha - ahora.date()).days > int(cfg.get("dias_max") or 30):
        return []
    dur = datetime.timedelta(minutes=int(cfg.get("duracion_min") or 30))
    minimo = ahora + datetime.timedelta(hours=int(cfg.get("antelacion_horas") or 0))
    tramos = (cfg.get("horario") or {}).get(DIAS[fecha.weekday()], [])
    libres = []
    for tramo in tramos:
        h1, m1, h2, m2 = map(int, _TRAMO_RE.match(tramo).groups())
        t = datetime.datetime.combine(fecha, datetime.time(h1, m1), tzinfo=tz)
        fin_tramo = (datetime.datetime.combine(fecha, datetime.time(0, 0), tzinfo=tz)
                     + datetime.timedelta(hours=h2, minutes=m2))
        while t + dur <= fin_tramo:
            if t >= minimo and not any(_solapa(t, t + dur, oi, of) for oi, of in ocupados):
                libres.append(t)
            t += dur
    return libres


# --------------------------- Backend de calendario ---------------------------

class GoogleCalendar:
    """Acceso a Google Calendar con una cuenta de servicio (import perezoso)."""

    def __init__(self):
        self._srv = None

    def _servicio(self):
        if self._srv is None:
            from google.oauth2 import service_account
            from googleapiclient.discovery import build
            if SA_JSON:
                creds = service_account.Credentials.from_service_account_info(
                    json.loads(SA_JSON), scopes=SCOPES)
            else:
                creds = service_account.Credentials.from_service_account_file(SA_FILE, scopes=SCOPES)
            self._srv = build("calendar", "v3", credentials=creds, cache_discovery=False)
        return self._srv

    def ocupado(self, calendar_id: str, desde: datetime.datetime, hasta: datetime.datetime) -> list:
        r = self._servicio().freebusy().query(body={
            "timeMin": desde.isoformat(), "timeMax": hasta.isoformat(),
            "items": [{"id": calendar_id}]}).execute()
        cal = (r.get("calendars") or {}).get(calendar_id) or {}
        if cal.get("errors"):
            raise RuntimeError(f"Sin acceso al calendario {calendar_id}: {cal['errors']}")
        return [(datetime.datetime.fromisoformat(b["start"].replace("Z", "+00:00")),
                 datetime.datetime.fromisoformat(b["end"].replace("Z", "+00:00")))
                for b in cal.get("busy", [])]

    def crear_evento(self, calendar_id: str, inicio: datetime.datetime,
                     fin: datetime.datetime, titulo: str, descripcion: str) -> str:
        ev = self._servicio().events().insert(calendarId=calendar_id, body={
            "summary": titulo, "description": descripcion,
            "start": {"dateTime": inicio.isoformat()},
            "end": {"dateTime": fin.isoformat()}}).execute()
        return ev.get("id", "")


_BACKEND = None


def fijar_backend(backend) -> None:
    """Sustituye el backend (tests o un calendario distinto). None = el de Google."""
    global _BACKEND
    _BACKEND = backend


def backend_disponible() -> bool:
    if _BACKEND is not None:
        return True
    if not (SA_FILE or SA_JSON):
        return False
    try:
        import google.oauth2.service_account  # noqa: F401
        import googleapiclient  # noqa: F401
        return True
    except ImportError:
        return False


def _backend():
    global _BACKEND
    if _BACKEND is None:
        _BACKEND = GoogleCalendar()
    return _BACKEND


# --------------------------- Operaciones del recepcionista ---------------------------

def _parse_fecha(texto: str) -> datetime.date:
    texto = (texto or "").strip()
    if not _FECHA_RE.match(texto):
        raise ValueError("Fecha en formato AAAA-MM-DD, por favor.")
    return datetime.date.fromisoformat(texto)


def _ahora(tz) -> datetime.datetime:
    return datetime.datetime.now(tz)


def disponibilidad(slug: str, fecha: str, ahora: datetime.datetime = None) -> list:
    """Huecos libres (datetimes) de un dia, mirando el calendario real."""
    cfg = obtener_config(slug)
    if not cfg or not cfg["activo"]:
        raise RuntimeError("Este negocio no tiene reservas activas.")
    tz = _zona(cfg["zona_horaria"])
    dia = _parse_fecha(fecha)
    ahora = ahora or _ahora(tz)
    ini = datetime.datetime.combine(dia, datetime.time(0, 0), tzinfo=tz)
    ocupados = _backend().ocupado(cfg["calendar_id"], ini, ini + datetime.timedelta(days=1))
    return huecos_libres(cfg, dia, ocupados, ahora)


def _candado(slug: str) -> threading.Lock:
    with _CANDADOS_LOCK:
        return _CANDADOS.setdefault(slug, threading.Lock())


def _reservas_recientes(slug: str, campo: str, valor: str) -> int:
    if not valor:
        return 0
    desde = (datetime.datetime.now() - datetime.timedelta(hours=24)).strftime("%Y-%m-%d %H:%M")
    with _conn() as c:
        row = c.execute(f"SELECT COUNT(*) AS n FROM reservas WHERE slug=? AND lower({campo})=? "
                        "AND creado>=?", (slug, valor.lower(), desde)).fetchone()
    return row["n"]


def reservar(slug: str, fecha: str, hora: str, nombre: str = "", contacto: str = "",
             servicio: str = "", ahora: datetime.datetime = None, origen: str = "") -> dict:
    """Crea la cita si la hora sigue libre. Devuelve la reserva. Lanza ValueError si
    la hora no esta disponible, faltan datos o se supera el tope antispam;
    RuntimeError si el calendario falla. `origen` = IP o telefono del cliente."""
    m = _HORA_RE.match((hora or "").strip())
    if not m:
        raise ValueError("Hora en formato HH:MM, por favor.")
    contacto = (contacto or "").strip()
    if not contacto:
        raise ValueError("Necesito un telefono o email de contacto para la cita.")
    init()
    if (_reservas_recientes(slug, "contacto", contacto) >= MAX_RESERVAS_DIA
            or _reservas_recientes(slug, "origen", origen) >= MAX_RESERVAS_DIA):
        raise ValueError("Ya tienes citas reservadas hoy; para mas, te atendera el responsable.")
    # Un candado por negocio: dos clientes no pueden quedarse la misma hora (la app
    # corre en un solo proceso con varios hilos; ver wsgi.py).
    with _candado(slug):
        return _reservar_bloqueado(slug, fecha, m, nombre, contacto, servicio, ahora, origen)


def _reservar_bloqueado(slug, fecha, m, nombre, contacto, servicio, ahora, origen) -> dict:
    cfg = obtener_config(slug)
    libres = disponibilidad(slug, fecha, ahora=ahora)
    hh, mm = int(m.group(1)), int(m.group(2))
    elegido = next((t for t in libres if (t.hour, t.minute) == (hh, mm)), None)
    if elegido is None:
        raise ValueError("Esa hora ya no esta disponible.")
    fin = elegido + datetime.timedelta(minutes=int(cfg["duracion_min"]))
    titulo = f"Cita: {servicio or 'cliente'} — {nombre or contacto}"
    desc = (f"Reservado por el recepcionista IA.\nCliente: {nombre or '-'}\n"
            f"Contacto: {contacto}\nServicio: {servicio or '-'}")
    event_id = _backend().crear_evento(cfg["calendar_id"], elegido, fin, titulo, desc)
    fila = {"id": uuid.uuid4().hex[:10], "slug": slug,
            "creado": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"),
            "inicio": elegido.isoformat(), "fin": fin.isoformat(),
            "nombre": (nombre or "").strip(), "contacto": contacto,
            "servicio": (servicio or "").strip(), "event_id": event_id or "",
            "estado": "confirmada", "origen": (origen or "")[:64]}
    with _conn() as c:
        c.execute("""INSERT INTO reservas(id, slug, creado, inicio, fin, nombre, contacto,
                     servicio, event_id, estado, origen) VALUES(?,?,?,?,?,?,?,?,?,?,?)""",
                  tuple(fila.values()))
    return fila


def describir(t: datetime.datetime) -> str:
    return f"{_NOMBRE_DIA[t.weekday()]} {t:%d/%m} a las {t:%H:%M}"


# --------------------------- Integracion con el chat ---------------------------

RESERVA_TOOLS = [
    {
        "name": "ver_disponibilidad",
        "description": ("Devuelve las horas LIBRES para una cita en una fecha. Usala antes de "
                        "proponer cualquier hora; nunca ofrezcas horas que no salgan de aqui."),
        "input_schema": {
            "type": "object",
            "properties": {"fecha": {"type": "string", "description": "Fecha AAAA-MM-DD."}},
            "required": ["fecha"],
        },
    },
    {
        "name": "reservar_cita",
        "description": ("Agenda la cita en el calendario del negocio. Llamala solo cuando el "
                        "cliente haya elegido una hora libre y tengas su nombre y contacto."),
        "input_schema": {
            "type": "object",
            "properties": {
                "fecha": {"type": "string", "description": "Fecha AAAA-MM-DD."},
                "hora": {"type": "string", "description": "Hora de inicio HH:MM (24h)."},
                "nombre": {"type": "string", "description": "Nombre del cliente."},
                "contacto": {"type": "string", "description": "Telefono o email."},
                "servicio": {"type": "string", "description": "Servicio de la cita."},
            },
            "required": ["fecha", "hora", "contacto"],
        },
    },
]


def instrucciones(slug: str, ahora: datetime.datetime = None) -> str:
    """Bloque extra del system prompt cuando el negocio acepta reservas."""
    cfg = obtener_config(slug)
    tz = _zona(cfg["zona_horaria"])
    hoy = (ahora or _ahora(tz)).astimezone(tz)
    return "\n".join([
        "RESERVAS: este negocio acepta citas online.",
        f"Hoy es {_NOMBRE_DIA[hoy.weekday()]} {hoy:%Y-%m-%d} (zona {cfg['zona_horaria']}). "
        "Convierte 'mañana', 'el viernes', etc. a AAAA-MM-DD con esta fecha.",
        f"Cada cita dura {cfg['duracion_min']} minutos.",
        "Para proponer horas usa SIEMPRE ver_disponibilidad; para confirmar, reservar_cita. "
        "Excepcion a la regla 4: puedes confirmar una cita SOLO si reservar_cita la confirmo. "
        "Si no hay huecos ese dia, ofrece mirar otro dia.",
    ])


def ejecutores(slug: str, estado: dict, capturar_lead) -> dict:
    """Herramientas de reserva atadas a un negocio. `capturar_lead(**kw)` guarda el lead
    (para avisar al dueño y contar en metricas) — lo inyecta la capa SaaS."""
    def _ver(args: dict) -> str:
        try:
            libres = disponibilidad(slug, args.get("fecha", ""))
        except ValueError as e:
            return str(e)
        if not libres:
            return "No hay horas libres ese dia. Propon otro dia al cliente."
        horas = ", ".join(f"{t:%H:%M}" for t in libres[:MAX_HUECOS])
        extra = f" (y {len(libres) - MAX_HUECOS} mas)" if len(libres) > MAX_HUECOS else ""
        return f"Horas libres el {describir(libres[0]).split(' a las')[0]}: {horas}{extra}."

    def _reservar(args: dict) -> str:
        if estado.get("reservas", 0) >= MAX_RESERVAS_CONV:
            return "Ya he agendado tus citas; para mas cambios te atendera el responsable."
        datos = {k: (args.get(k) or "") for k in ("fecha", "hora", "nombre", "contacto", "servicio")}
        try:
            r = reservar(slug, origen=estado.get("origen", ""), **datos)
        except ValueError as e:
            return f"{e} Consulta otra hora con ver_disponibilidad."
        except Exception as e:
            # El calendario fallo: no perdemos al cliente, queda como lead para el dueño.
            nexus_util.log(f"reservas: fallo al agendar ({slug}): {e}", "ERROR")
            capturar_lead(nombre=datos["nombre"], contacto=datos["contacto"],
                          servicio=datos["servicio"] or "cita",
                          detalles=f"Quiere cita el {datos['fecha']} a las {datos['hora']} "
                                   "(no se pudo agendar automaticamente)", origen="reserva")
            return ("No he podido agendarla automaticamente, pero he pasado tu solicitud "
                    "al responsable, que te confirmara la cita.")
        estado["reservas"] = estado.get("reservas", 0) + 1
        inicio = datetime.datetime.fromisoformat(r["inicio"])
        capturar_lead(nombre=r["nombre"], contacto=r["contacto"], servicio=r["servicio"] or "cita",
                      detalles=f"CITA CONFIRMADA: {describir(inicio)}", origen="reserva")
        return f"Cita confirmada para el {describir(inicio)}. (referencia {r['id']})"

    return {"ver_disponibilidad": _ver, "reservar_cita": _reservar}
