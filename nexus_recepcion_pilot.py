#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
RECEPCIONISTA IA — PILOTO de validacion.

El objetivo NO es mas producto: es responder la unica pregunta que importa antes
de construir cobro y canales — ¿un negocio real quiere esto y lo probaria?

Aporta lo minimo para ponerlo delante de duenos reales y MEDIR el resultado:

  - Una landing (/pilot) que explica el recepcionista, enlaza a una DEMO en vivo
    (/r/<demo>) y recoge el interes del dueño (nombre, negocio, email).
  - Un negocio de DEMO sembrado (idempotente) para que la demo funcione al instante.
  - Metricas del embudo: visitas a la landing, clics a la demo, interesados y, por
    negocio, leads capturados y cualificados. Asi el piloto se lee con numeros, no
    con opiniones.

Se apoya en la capa multi-tenant (nexus_recepcion_saas). Opt-in con el mismo flag
NEXUS_RECEPCION_SAAS=1. Datos en la misma base SQLite (nexus_db).

Configurable por entorno:
    NEXUS_PILOT_DEMO_SLUG   Slug del negocio de demo (defecto: "demo").
    NEXUS_PILOT_TOKEN       Si se define, /pilot/metricas exige ?token=... (protege
                            las metricas cuando la app esta expuesta en internet).
"""

import datetime
import os
import re
import sqlite3
import uuid

import nexus_db
import nexus_recepcion_saas as saas
import nexus_util

DEMO_SLUG = os.environ.get("NEXUS_PILOT_DEMO_SLUG") or "demo"
PILOT_TOKEN = os.environ.get("NEXUS_PILOT_TOKEN") or ""

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_TIPOS_EVENTO = ("landing", "demo_click", "interes", "checkout")


# --------------------------- Base de datos ---------------------------

def _conn():
    conn = sqlite3.connect(nexus_db.DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init() -> None:
    """Crea las tablas del piloto si no existen. Idempotente."""
    saas.init()  # el piloto se apoya en la capa multi-tenant
    with _conn() as c:
        c.execute("""CREATE TABLE IF NOT EXISTS pilot_interesados(
            id TEXT PRIMARY KEY,
            creado TEXT NOT NULL,
            nombre TEXT DEFAULT '',
            negocio TEXT DEFAULT '',
            email TEXT NOT NULL,
            mensaje TEXT DEFAULT '',
            origen TEXT DEFAULT 'landing')""")
        c.execute("""CREATE TABLE IF NOT EXISTS pilot_eventos(
            id TEXT PRIMARY KEY,
            creado TEXT NOT NULL,
            tipo TEXT NOT NULL,
            ref TEXT DEFAULT '')""")
        c.execute("CREATE INDEX IF NOT EXISTS idx_pilot_eventos_tipo ON pilot_eventos(tipo)")


def _ahora() -> str:
    return datetime.datetime.now().strftime("%Y-%m-%d %H:%M")


# --------------------------- Eventos y embudo ---------------------------

def registrar_evento(tipo: str, ref: str = "") -> None:
    """Anota un evento del embudo (landing / demo_click / interes). Nunca lanza."""
    if tipo not in _TIPOS_EVENTO:
        return
    try:
        init()
        with _conn() as c:
            c.execute("INSERT INTO pilot_eventos(id, creado, tipo, ref) VALUES(?,?,?,?)",
                      (uuid.uuid4().hex[:10], _ahora(), tipo, (ref or "")[:64]))
    except Exception as e:
        nexus_util.log(f"pilot: no pude registrar evento {tipo}: {e}", "WARN")


def _contar_eventos() -> dict:
    with _conn() as c:
        filas = c.execute("SELECT tipo, COUNT(*) AS n FROM pilot_eventos GROUP BY tipo").fetchall()
    d = {t: 0 for t in _TIPOS_EVENTO}
    for f in filas:
        d[f["tipo"]] = f["n"]
    return d


# --------------------------- Interes del dueño ---------------------------

def registrar_interes(email: str, nombre: str = "", negocio: str = "",
                      mensaje: str = "", origen: str = "landing", avisar: bool = True) -> dict:
    """Guarda el interes de un dueño. Lanza ValueError si el email es invalido."""
    email = (email or "").strip().lower()
    if not _EMAIL_RE.match(email):
        raise ValueError("Email invalido.")
    init()
    fila = {
        "id": uuid.uuid4().hex[:10],
        "creado": _ahora(),
        "nombre": (nombre or "").strip(),
        "negocio": (negocio or "").strip(),
        "email": email,
        "mensaje": (mensaje or "").strip(),
        "origen": (origen or "landing").strip(),
    }
    with _conn() as c:
        c.execute("""INSERT INTO pilot_interesados(id, creado, nombre, negocio, email, mensaje, origen)
                     VALUES(?,?,?,?,?,?,?)""",
                  (fila["id"], fila["creado"], fila["nombre"], fila["negocio"],
                   fila["email"], fila["mensaje"], fila["origen"]))
    registrar_evento("interes", fila["negocio"] or email)
    if avisar:
        _avisar_interes(fila)
    return fila


def listar_interesados() -> list:
    init()
    with _conn() as c:
        rows = c.execute("SELECT * FROM pilot_interesados ORDER BY creado DESC").fetchall()
    return [dict(r) for r in rows]


def _avisar_interes(fila: dict) -> bool:
    """Avisa (best-effort) de un nuevo interesado por Web Push. Nunca lanza."""
    titulo = "Nuevo interesado — piloto recepcionista"
    cuerpo = f"{fila.get('nombre') or '(sin nombre)'} · {fila.get('negocio') or '-'} · {fila['email']}"
    try:
        import nexus_push
        if nexus_push.configurado():
            return bool(nexus_push.enviar(titulo, cuerpo, url="/pilot/metricas"))
    except Exception as e:
        nexus_util.log(f"pilot: aviso interes fallo: {e}", "WARN")
    return False


# --------------------------- Empezar (alta + pago) ---------------------------

def _slug_libre(nombre: str) -> str:
    """Slug derivado del nombre que no choque con ningun negocio existente."""
    base = saas.slugify(nombre)[:40]
    slug, i = base, 2
    while saas.obtener_negocio(slug) is not None:
        slug, i = f"{base}-{i}", i + 1
    return slug


def empezar(plan: str, negocio: str, email: str, nombre: str = "") -> dict:
    """Da de alta un negocio NUEVO desde la landing, listo para pagar.

    - Guarda al dueño como interesado (el lead no se pierde aunque no pague).
    - Crea el negocio INACTIVO (activo=0): el webhook de Stripe lo activa al pagar.
      Nunca reutiliza un negocio existente (el slug siempre es nuevo).
    Devuelve {slug, plan}. Lanza ValueError si falta algo o el plan no existe."""
    import nexus_recepcion_cobro as cobro
    plan = (plan or cobro.PLAN_UNICO).strip().lower()
    if plan not in cobro.PLANES:
        raise ValueError("Elige un plan.")
    negocio = (negocio or "").strip()
    if not negocio:
        raise ValueError("Escribe el nombre de tu negocio.")
    registrar_interes(email=email, nombre=nombre, negocio=negocio,
                      mensaje=f"Plan elegido: {cobro.PLANES[plan]['nombre']}",
                      origen=f"checkout:{plan}")
    cobro.init()
    slug = _slug_libre(negocio)
    saas.crear_negocio(negocio, slug=slug, dueno_email=(email or "").strip().lower(),
                       moneda="$")
    saas.fijar_estado_cuenta(slug, activo=False, plan=plan)
    registrar_evento("checkout", slug)
    return {"slug": slug, "plan": plan}


# --------------------------- Metricas del embudo ---------------------------

def metricas() -> dict:
    """Resumen del piloto: embudo (landing -> demo -> interes) y, por negocio, leads
    capturados y cualificados. Es lo que se mira para decidir si seguir."""
    init()
    ev = _contar_eventos()
    landing, demo, interes = ev["landing"], ev["demo_click"], ev["interes"]
    con_interes = len(listar_interesados())
    por_negocio = []
    total_leads = total_cual = 0
    for n in saas.listar_negocios():
        leads = saas.listar_leads(n["slug"])
        cual = [l for l in leads if l.get("calificado")]
        total_leads += len(leads)
        total_cual += len(cual)
        por_negocio.append({
            "slug": n["slug"], "nombre": n["nombre"],
            "leads": len(leads), "cualificados": len(cual),
        })
    return {
        "embudo": {
            "landing": landing,
            "demo_click": demo,
            "interes": max(interes, con_interes),
            "tasa_demo": round(demo / landing, 3) if landing else 0.0,
            "tasa_interes": round(max(interes, con_interes) / landing, 3) if landing else 0.0,
            "checkout": ev["checkout"],
        },
        "leads": {"total": total_leads, "cualificados": total_cual,
                  "tasa_cualificacion": round(total_cual / total_leads, 3) if total_leads else 0.0},
        "negocios": por_negocio,
    }


# --------------------------- Sembrar la demo ---------------------------

def sembrar_demo(slug: str = None) -> dict:
    """Crea (idempotente) un negocio de DEMO listo para la landing: una empresa de
    limpieza con tarifas y FAQ, para que /r/<slug> funcione al instante."""
    slug = slug or DEMO_SLUG
    negocio = saas.obtener_negocio(slug)
    if negocio is not None and negocio.get("servicios"):
        # Ya hay una demo con tarifas (p. ej. la de Miami cargada con onboarding):
        # no la tocamos, o le mezclariamos los servicios de limpieza.
        return negocio
    if negocio is None:
        saas.crear_negocio("Limpiezas Demo", slug=slug, sector="limpieza",
                           zona="tu ciudad", horario="L-V 9:00-18:00", idioma="es")
    saas.actualizar_negocio(slug, politica="Presupuesto sin compromiso. Productos incluidos.")
    saas.agregar_servicio(slug, "limpieza de casa", base=80, por_unidad=20,
                          unidad="habitacion", unidades_incluidas=1,
                          notas="incluye productos y materiales")
    saas.agregar_servicio(slug, "limpieza de oficina", base=120, por_unidad=0.5,
                          unidad="m2", unidades_incluidas=100, margen=0.15)
    saas.agregar_servicio(slug, "limpieza fin de obra", base=250, margen=0.2,
                          notas="segun estado y superficie")
    saas.agregar_faq(slug, "¿Que zona cubris?", "Trabajamos en tu ciudad y alrededores.")
    saas.agregar_faq(slug, "¿Cuando podeis venir?", "De lunes a viernes, de 9 a 18h. Dinos tu fecha preferida.")
    saas.agregar_faq(slug, "¿Los productos van incluidos?", "Si, llevamos todo el material y los productos.")
    return saas.obtener_negocio(slug)


# --------------------------- Landing (Flask blueprint) ---------------------------

_LANDING = """<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Recepcionista IA para tu negocio</title>
<style>
:root{{color-scheme:light dark;--fg:#18181b;--bg:#ffffff;--muted:#6b7280;--card:#f4f4f5;--acc:#2563eb}}
@media(prefers-color-scheme:dark){{:root{{--fg:#e5e5e5;--bg:#0b0b0c;--muted:#9ca3af;--card:#17171a}}}}
*{{box-sizing:border-box}}
body{{margin:0;font-family:system-ui,sans-serif;color:var(--fg);background:var(--bg);line-height:1.5}}
.wrap{{max-width:760px;margin:0 auto;padding:0 16px}}
.hero{{padding:56px 16px 24px;text-align:center}}
h1{{font-size:2rem;margin:0 0 12px}}
.sub{{color:var(--muted);font-size:1.1rem;max-width:36rem;margin:0 auto 24px}}
.cta{{display:inline-block;padding:12px 22px;border-radius:12px;background:var(--acc);color:#fff;text-decoration:none;font-weight:600}}
.cta.sec{{background:transparent;color:var(--acc);border:1px solid var(--acc);margin-left:8px}}
.grid{{display:grid;gap:12px;grid-template-columns:1fr;margin:32px 0}}
@media(min-width:640px){{.grid{{grid-template-columns:1fr 1fr 1fr}}}}
.card{{background:var(--card);border-radius:14px;padding:16px}}
.card h3{{margin:0 0 6px;font-size:1rem}}
.card p{{margin:0;color:var(--muted);font-size:.95rem}}
form{{background:var(--card);border-radius:14px;padding:20px;margin:24px 0 56px}}
label{{display:block;font-size:.9rem;margin:10px 0 4px}}
input,textarea{{width:100%;padding:10px;border-radius:10px;border:1px solid #8886;background:transparent;color:inherit;font:inherit}}
button{{margin-top:14px;padding:12px 22px;border:0;border-radius:12px;background:var(--acc);color:#fff;font-weight:600;cursor:pointer}}
.ok{{color:#16a34a;font-weight:600}}
.err{{color:#dc2626}}
h2{{text-align:center;margin:48px 0 4px}}
.planes{{display:grid;gap:12px;grid-template-columns:1fr;margin:20px auto;max-width:420px}}
.plan{{background:var(--card);border-radius:14px;padding:20px;display:flex;flex-direction:column;border:2px solid transparent}}
.plan.dest{{border-color:var(--acc)}}
.plan h3{{margin:0}}
.precio{{font-size:1.8rem;font-weight:700;margin:6px 0 2px}}
.setup{{color:var(--muted);margin:0 0 12px}}
.plan ul{{margin:0 0 16px;padding-left:18px;color:var(--muted);font-size:.95rem;flex:1}}
.plan button{{margin-top:0;width:100%}}
.centro{{text-align:center}}
select{{width:100%;padding:10px;border-radius:10px;border:1px solid #8886;background:transparent;color:inherit;font:inherit}}
small{{color:var(--muted)}}
</style></head><body>
<div class="hero"><div class="wrap">
<h1>Un recepcionista con IA que responde a tus clientes 24/7</h1>
<p class="sub">Contesta las preguntas de siempre, da presupuestos con TUS precios (nunca inventados)
y te pasa el cliente ya cualificado. Pensado para negocios pequeños.</p>
<a class="cta" href="/pilot/ir-demo">Probar la demo</a>
<a class="cta sec" href="#precios">Ver precios</a>
</div></div>
<div class="wrap">
<div class="grid">
<div class="card"><h3>Responde solo</h3><p>Atiende dudas frecuentes y precios aprobados a cualquier hora.</p></div>
<div class="card"><h3>Precios que tu decides</h3><p>La IA nunca inventa una cifra: usa tus tarifas.</p></div>
<div class="card"><h3>Leads cualificados</h3><p>Te avisa con el contacto y el servicio ya recogidos.</p></div>
</div>
<h2 id="precios">Precios</h2>
<p class="centro"><small>{cobro_texto}</small></p>
<div class="planes">{planes}</div>
<form id="fe" name="empezar">
<h3 id="empezar">Empieza hoy</h3>
<small>Pagas con tarjeta en Stripe (pago seguro). En menos de 24 h te escribimos para dejar tu recepcionista listo.</small>
{opciones}
<label>Tu negocio *</label><input name="negocio" required autocomplete="organization">
<label>Tu nombre</label><input name="nombre" autocomplete="name">
<label>Email *</label><input name="email" type="email" required autocomplete="email">
<button id="bpagar">Ir al pago</button>
<p id="msge"></p>
</form>
<form id="f" name="interes">
<h3 id="interes">¿Tienes dudas antes de pagar?</h3>
<small>Escríbenos y te contestamos. Sin compromiso.</small>
<label>Tu nombre</label><input name="nombre" autocomplete="name">
<label>Tu negocio</label><input name="negocio" autocomplete="organization">
<label>Email *</label><input name="email" type="email" required autocomplete="email">
<label>¿Que necesitas?</label><textarea name="mensaje" rows="3"></textarea>
<button>Enviar</button>
<p id="msg"></p>
</form>
</div>
<script>
fetch('/pilot/evento/landing',{{method:'POST'}}).catch(()=>{{}});
const f=document.getElementById('f'),msg=document.getElementById('msg');
f.addEventListener('submit',async e=>{{e.preventDefault();
 const d=Object.fromEntries(new FormData(f).entries());
 try{{const r=await fetch('/pilot/interes',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify(d)}});
 const j=await r.json();
 if(r.ok){{f.reset();msg.className='ok';msg.textContent=j.mensaje||'¡Gracias! Te escribimos pronto.';}}
 else{{msg.textContent=j.error||'Revisa el email e intentalo de nuevo.';}}
 }}catch(err){{msg.textContent='No se pudo enviar. Intentalo de nuevo.';}}}});
document.querySelectorAll('[data-plan]').forEach(b=>b.addEventListener('click',()=>{{
 document.getElementById('plan').value=b.dataset.plan;
 document.getElementById('empezar').scrollIntoView({{behavior:'smooth'}});}}));
const fe=document.getElementById('fe'),me=document.getElementById('msge'),bp=document.getElementById('bpagar');
fe.addEventListener('submit',async e=>{{e.preventDefault();
 const d=Object.fromEntries(new FormData(fe).entries());
 bp.disabled=true;me.className='';me.textContent='Preparando el pago…';
 try{{const r=await fetch('/pilot/empezar',{{method:'POST',headers:{{'Content-Type':'application/json'}},body:JSON.stringify(d)}});
 const j=await r.json();
 if(r.ok&&j.url){{location.href=j.url;return;}}
 me.className=r.status===503?'ok':'err';
 me.textContent=j.mensaje||j.error||'No se pudo iniciar el pago. Intentalo de nuevo.';
 }}catch(err){{me.className='err';me.textContent='No se pudo conectar. Intentalo de nuevo.';}}
 bp.disabled=false;}});
</script></body></html>"""

_GRACIAS = """<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>¡Pago recibido!</title>
<style>:root{{color-scheme:light dark}}body{{font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:64px 16px;text-align:center;line-height:1.5}}
a{{color:#2563eb}}</style></head><body>
<h1>¡Gracias! Pago recibido ✅</h1>
<p>En menos de 24 h te escribimos al email que nos diste para configurar tu
recepcionista con tus servicios, precios y horario.</p>
<p><small>Referencia: {ref}</small></p>
<p><a href="/pilot">Volver</a></p>
</body></html>"""


def _html_planes() -> tuple:
    """Tarjeta de precio y campo del plan para el formulario, a partir de cobro.PLANES.
    Hoy hay una sola oferta ($299 de instalacion + $149 al mes)."""
    import html

    import nexus_recepcion_cobro as cobro
    tarjetas = []
    for clave, p in cobro.PLANES.items():
        items = "".join(f"<li>{html.escape(x)}</li>" for x in p.get("incluye", []))
        libres = cobro.cupos_piloto_libres()
        if not p.get("instalacion"):
            setup = ""
        elif libres:
            setup = (f'<p class="setup"><s>{html.escape(p["instalacion"])} de instalación</s> '
                     f'gratis en el piloto ({"queda 1 cupo" if libres == 1 else f"quedan {libres} cupos"})</p>')
        else:
            setup = f'<p class="setup">+ {html.escape(p["instalacion"])} de instalación (pago único)</p>'

        tarjetas.append(
            f'<div class="plan dest"><h3>{html.escape(p["nombre"])}</h3>'
            f'<div class="precio">{html.escape(p["precio"])}</div>{setup}<ul>{items}</ul>'
            f'<button type="button" data-plan="{clave}">Empezar</button></div>')
    campo = f'<input type="hidden" name="plan" id="plan" value="{html.escape(cobro.PLAN_UNICO)}">'
    return "".join(tarjetas), campo


def _texto_cobro() -> str:
    """Qué se paga hoy y qué después. Depende de si el Checkout cobra la instalacion
    (NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION definido) o si se factura aparte."""
    import nexus_recepcion_cobro as cobro
    p = cobro.PLANES[cobro.PLAN_UNICO]
    mes = p["precio"].replace("/mes", "")
    if cobro.cupos_piloto_libres():
        return (f"Precio piloto: sin los {p['instalacion']} de instalación para los primeros "
                f"{cobro.cupos_piloto()} negocios. Hoy pagas el primer mes ({mes}) y después "
                f"{mes} al mes. Cancela cuando quieras con 7 días de aviso.")
    if cobro.instalacion_en_checkout():
        return (f"Hoy pagas la instalación ({p['instalacion']}) y el primer mes ({mes}). "
                f"Después, {mes} al mes. Cancela cuando quieras.")
    return (f"Hoy pagas el primer mes ({mes}). La instalación de {p['instalacion']} te la "
            "facturamos aparte: mitad al empezar y mitad al dejarlo listo. Cancela cuando quieras.")


def crear_blueprint():
    """Blueprint del piloto:
        GET  /pilot                landing
        GET  /pilot/ir-demo        cuenta el clic y redirige a la demo (/r/<slug>)
        POST /pilot/evento/<tipo>  anota un evento del embudo
        POST /pilot/interes        guarda el interes del dueño
        POST /pilot/empezar        alta del negocio + sesion de Stripe -> {url}
        GET  /pilot/gracias        vuelta de Stripe tras pagar
        GET  /pilot/metricas       embudo + leads (protegible con NEXUS_PILOT_TOKEN)
    """
    from flask import Blueprint, abort, jsonify, redirect, request

    bp = Blueprint("recepcion_pilot", __name__)

    @bp.get("/pilot")
    def landing():
        planes, opciones = _html_planes()
        import html
        return _LANDING.format(planes=planes, opciones=opciones,
                               cobro_texto=html.escape(_texto_cobro()))

    @bp.get("/pilot/ir-demo")
    def ir_demo():
        registrar_evento("demo_click", DEMO_SLUG)
        return redirect(f"/r/{DEMO_SLUG}", code=302)

    @bp.post("/pilot/evento/<tipo>")
    def evento(tipo):
        # "checkout" solo lo anota el servidor al iniciar un pago real.
        if tipo != "checkout":
            registrar_evento(tipo)
        return jsonify({"ok": True})

    @bp.post("/pilot/interes")
    def interes():
        ip = (request.headers.get("X-Forwarded-For", request.remote_addr or "?")
              .split(",")[0].strip())
        if not saas.permitido(f"pilot-interes|{ip}", limite=10, ventana=3600):
            return jsonify({"error": "Demasiados envios; intentalo mas tarde."}), 429
        datos = request.get_json(silent=True) or request.form.to_dict() or {}
        try:
            registrar_interes(email=datos.get("email", ""), nombre=datos.get("nombre", ""),
                              negocio=datos.get("negocio", ""), mensaje=datos.get("mensaje", ""))
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
        return jsonify({"ok": True, "mensaje": "¡Gracias! Te escribimos pronto con tu recepcionista."})

    @bp.post("/pilot/empezar")
    def empezar_pago():
        import nexus_recepcion_cobro as cobro
        ip = (request.headers.get("X-Forwarded-For", request.remote_addr or "?")
              .split(",")[0].strip())
        if not saas.permitido(f"pilot-empezar|{ip}", limite=5, ventana=3600):
            return jsonify({"error": "Demasiados intentos; intentalo mas tarde."}), 429
        d = request.get_json(silent=True) or request.form.to_dict() or {}
        try:
            r = empezar(plan=d.get("plan", ""), negocio=d.get("negocio", ""),
                        email=d.get("email", ""), nombre=d.get("nombre", ""))
        except ValueError as e:
            return jsonify({"error": str(e)}), 400
        try:
            url = cobro.crear_checkout(
                r["slug"], r["plan"], (d.get("email") or "").strip(),
                success_url=f"{cobro.BASE_URL}/pilot/gracias?ref={r['slug']}",
                cancel_url=f"{cobro.BASE_URL}/pilot#precios")
        except RuntimeError as e:
            # Stripe sin configurar: el dueño ya quedo guardado como interesado.
            nexus_util.log(f"pilot: checkout no disponible ({e})", "WARN")
            return jsonify({"error": str(e), "mensaje":
                            "¡Apuntado! El pago online no está activo ahora mismo; "
                            "te escribimos hoy para completar el alta."}), 503
        except Exception as e:
            nexus_util.log(f"pilot: checkout {r['slug']} fallo: {e}", "ERROR")
            return jsonify({"error": "No se pudo iniciar el pago. Te escribimos para completarlo."}), 502
        return jsonify({"url": url, "slug": r["slug"]})

    @bp.get("/pilot/gracias")
    def gracias():
        import html
        return _GRACIAS.format(ref=html.escape((request.args.get("ref") or "")[:64]))

    @bp.get("/pilot/metricas")
    def ver_metricas():
        if PILOT_TOKEN and request.args.get("token") != PILOT_TOKEN:
            abort(403)
        return jsonify(metricas())

    return bp
