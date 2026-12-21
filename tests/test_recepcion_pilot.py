# -*- coding: utf-8 -*-
"""Tests del piloto de validacion. Sin red: prueban la captura de interes, el
embudo/metricas, la siembra de la demo y la landing (Flask)."""

import pytest

import nexus_db
import nexus_recepcion_pilot as pilot
import nexus_recepcion_saas as saas


@pytest.fixture(autouse=True)
def _db_temporal(tmp_path, monkeypatch):
    monkeypatch.setattr(nexus_db, "DB_PATH", str(tmp_path / "pilot.db"))
    saas._HITS.clear()
    saas._SESIONES.clear()
    pilot.init()


# --------------------------- Interes del dueño ---------------------------

def test_registrar_interes_valida_email():
    with pytest.raises(ValueError):
        pilot.registrar_interes(email="no-es-email")


def test_registrar_interes_guarda_y_cuenta():
    pilot.registrar_interes(email="ana@correo.com", nombre="Ana", negocio="Limpiezas Ana",
                            avisar=False)
    interesados = pilot.listar_interesados()
    assert len(interesados) == 1 and interesados[0]["email"] == "ana@correo.com"
    # Registrar interes cuenta como evento del embudo.
    assert pilot.metricas()["embudo"]["interes"] == 1


# --------------------------- Embudo / metricas ---------------------------

def test_embudo_cuenta_eventos_y_tasas():
    for _ in range(10):
        pilot.registrar_evento("landing")
    for _ in range(4):
        pilot.registrar_evento("demo_click")
    pilot.registrar_interes(email="a@b.com", avisar=False)
    m = pilot.metricas()
    assert m["embudo"]["landing"] == 10
    assert m["embudo"]["demo_click"] == 4
    assert m["embudo"]["tasa_demo"] == 0.4
    assert m["embudo"]["tasa_interes"] == 0.1


def test_evento_tipo_invalido_se_ignora():
    pilot.registrar_evento("basura")
    assert pilot.metricas()["embudo"] == {
        "landing": 0, "demo_click": 0, "interes": 0, "tasa_demo": 0.0, "tasa_interes": 0.0,
        "checkout": 0}


def test_metricas_incluye_leads_por_negocio():
    saas.crear_negocio("Negocio A", slug="a")
    saas.capturar_lead("a", contacto="600111222", servicio="x", avisar=False)
    saas.capturar_lead("a", nombre="incompleto", avisar=False)  # no cualificado
    m = pilot.metricas()
    assert m["leads"]["total"] == 2 and m["leads"]["cualificados"] == 1
    fila = [n for n in m["negocios"] if n["slug"] == "a"][0]
    assert fila["leads"] == 2 and fila["cualificados"] == 1


# --------------------------- Demo sembrada ---------------------------

def test_sembrar_demo_idempotente_y_con_tarifas():
    n1 = pilot.sembrar_demo("demo")
    n2 = pilot.sembrar_demo("demo")  # segunda vez no duplica
    assert n1["slug"] == n2["slug"] == "demo"
    assert len(n2["servicios"]) == 3          # no se duplican
    # La demo da precio real (no inventa): 3 habitaciones = 80 + 2*20.
    import nexus_recepcionista as recep
    est = recep.estimar_precio_en(n2, "limpieza de casa", 3)
    assert est["ok"] and est["desde"] == 120


# --------------------------- Landing (Flask) ---------------------------

@pytest.fixture()
def cliente_web():
    flask = pytest.importorskip("flask")
    app = flask.Flask(__name__)
    app.register_blueprint(pilot.crear_blueprint())
    return app.test_client()


def test_landing_200(cliente_web):
    r = cliente_web.get("/pilot")
    assert r.status_code == 200 and b"recepcionista" in r.data.lower()


def test_landing_css_se_renderiza(cliente_web):
    # Regresion: la landing debe formatearse (sin '{{' crudos) y traer su CSS.
    cuerpo = cliente_web.get("/pilot").get_data(as_text=True)
    # '{{' solo aparece si la plantilla se sirve SIN formatear (el bug); el CSS
    # anidado si produce '}}' legitimo, asi que solo comprobamos '{{'.
    assert "{{" not in cuerpo
    assert "system-ui" in cuerpo


def test_ir_demo_cuenta_clic_y_redirige(cliente_web):
    r = cliente_web.get("/pilot/ir-demo")
    assert r.status_code == 302 and f"/r/{pilot.DEMO_SLUG}" in r.headers["Location"]
    assert pilot.metricas()["embudo"]["demo_click"] == 1


def test_interes_endpoint_guarda(cliente_web):
    r = cliente_web.post("/pilot/interes", json={"email": "due@no.com", "negocio": "Bar Pepe"})
    assert r.status_code == 200 and r.get_json()["ok"] is True
    assert len(pilot.listar_interesados()) == 1


def test_interes_endpoint_email_malo_400(cliente_web):
    r = cliente_web.post("/pilot/interes", json={"email": "malo"})
    assert r.status_code == 400


def test_interes_endpoint_rate_limit_429(cliente_web):
    codigos = [cliente_web.post("/pilot/interes", json={"email": f"a{i}@b.com"}).status_code
               for i in range(12)]
    assert codigos.count(429) >= 1


def test_metricas_token_gate(cliente_web, monkeypatch):
    monkeypatch.setattr(pilot, "PILOT_TOKEN", "secreto")
    assert cliente_web.get("/pilot/metricas").status_code == 403
    assert cliente_web.get("/pilot/metricas?token=secreto").status_code == 200


# --------------------------- Precios y pago desde la landing ---------------------------

import nexus_recepcion_cobro as cobro  # noqa: E402


def test_planes_en_dolares():
    for p in cobro.PLANES.values():
        assert p["precio"].startswith("$") and "€" not in p["precio"]
        assert p["incluye"]


def test_empezar_crea_negocio_inactivo_y_guarda_interes():
    r = pilot.empezar(plan=cobro.PLAN_UNICO, negocio="Barberia Miami", email="Ana@Correo.com",
                      nombre="Ana")
    n = saas.obtener_negocio(r["slug"])
    assert n is not None and n["activo"] is False and n["plan"] == cobro.PLAN_UNICO
    assert n["moneda"] == "$" and n["dueno_email"] == "ana@correo.com"
    inter = pilot.listar_interesados()
    assert inter[0]["origen"] == f"checkout:{cobro.PLAN_UNICO}"
    assert pilot.metricas()["embudo"]["checkout"] == 1


def test_empezar_nunca_reutiliza_un_negocio_existente():
    saas.crear_negocio("Barberia Miami", slug="barberia-miami")
    r = pilot.empezar(plan=cobro.PLAN_UNICO, negocio="Barberia Miami", email="x@y.com")
    assert r["slug"] != "barberia-miami"
    # El negocio original sigue intacto.
    assert saas.obtener_negocio("barberia-miami")["activo"] is True


def test_empezar_valida_plan_negocio_y_email():
    with pytest.raises(ValueError):
        pilot.empezar(plan="gratis", negocio="X", email="x@y.com")
    with pytest.raises(ValueError):
        pilot.empezar(plan="premium", negocio="X", email="x@y.com")  # plan viejo
    with pytest.raises(ValueError):
        pilot.empezar(plan=cobro.PLAN_UNICO, negocio="  ", email="x@y.com")
    with pytest.raises(ValueError):
        pilot.empezar(plan=cobro.PLAN_UNICO, negocio="X", email="no-email")


def test_empezar_sin_plan_usa_la_oferta_unica():
    r = pilot.empezar(plan="", negocio="Taller Rey", email="rey@x.com")
    assert r["plan"] == cobro.PLAN_UNICO


def test_pago_activa_el_negocio_via_webhook():
    r = pilot.empezar(plan=cobro.PLAN_UNICO, negocio="Limpiezas Sol", email="sol@x.com")
    cobro.procesar_evento({"type": "checkout.session.completed", "data": {"object": {
        "customer": "cus_1", "subscription": "sub_1",
        "metadata": {"negocio": r["slug"], "plan": cobro.PLAN_UNICO}}}})
    assert saas.obtener_negocio(r["slug"])["activo"] is True


def _cliente():
    from flask import Flask
    app = Flask(__name__)
    app.register_blueprint(pilot.crear_blueprint())
    return app.test_client()


def test_landing_muestra_precios_y_boton_de_pago():
    html = _cliente().get("/pilot").get_data(as_text=True)
    assert "$149/mes" in html and "$299 de instalación" in html
    assert "/pilot/empezar" in html and f'data-plan="{cobro.PLAN_UNICO}"' in html
    assert f'name="plan" id="plan" value="{cobro.PLAN_UNICO}"' in html
    assert "€" not in html


def test_landing_ya_no_muestra_los_planes_viejos():
    html = _cliente().get("/pilot").get_data(as_text=True)
    for viejo in ("$99/mes", "$199/mes", "$299/mes", "Básico", "Premium", "<select"):
        assert viejo not in html


def test_landing_explica_instalacion_facturada_aparte(monkeypatch):
    monkeypatch.delenv("NEXUS_PILOTO_CUPOS", raising=False)
    monkeypatch.delenv("NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION", raising=False)
    html = _cliente().get("/pilot").get_data(as_text=True)
    assert "Hoy pagas el primer mes ($149)" in html
    assert "te la facturamos aparte" in html


def test_landing_explica_instalacion_en_el_pago(monkeypatch):
    monkeypatch.delenv("NEXUS_PILOTO_CUPOS", raising=False)
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION", "price_setup")
    html = _cliente().get("/pilot").get_data(as_text=True)
    assert "Hoy pagas la instalación ($299) y el primer mes ($149)" in html
    assert "facturamos aparte" not in html


def test_landing_piloto_sin_instalacion(monkeypatch):
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION", "price_setup")
    monkeypatch.setenv("NEXUS_PILOTO_CUPOS", "3")
    html = _cliente().get("/pilot").get_data(as_text=True)
    assert "Precio piloto: sin los $299 de instalación para los primeros 3 negocios" in html
    assert "7 días de aviso" in html and "quedan 3 cupos" in html
    assert "Hoy pagas la instalación" not in html


def test_endpoint_empezar_sin_stripe_responde_503_pero_guarda_el_lead(monkeypatch):
    monkeypatch.setattr(cobro, "STRIPE_KEY", "")
    r = _cliente().post("/pilot/empezar", json={"plan": cobro.PLAN_UNICO, "negocio": "Taller Rey",
                                                 "email": "rey@x.com"})
    assert r.status_code == 503 and "mensaje" in r.get_json()
    assert pilot.listar_interesados()[0]["email"] == "rey@x.com"


def test_endpoint_empezar_devuelve_url_de_stripe(monkeypatch):
    capt = {}

    def falso(slug, plan, email="", success_url=None, cancel_url=None):
        capt.update(slug=slug, plan=plan, success=success_url, cancel=cancel_url)
        return "https://checkout.stripe.com/c/pay/test"

    monkeypatch.setattr(cobro, "crear_checkout", falso)
    r = _cliente().post("/pilot/empezar", json={"plan": cobro.PLAN_UNICO, "negocio": "Spa Luz",
                                                 "email": "luz@x.com"})
    assert r.status_code == 200
    assert r.get_json()["url"].startswith("https://checkout.stripe.com/")
    assert capt["plan"] == cobro.PLAN_UNICO and "/pilot/gracias?ref=" in capt["success"]
    assert capt["cancel"].endswith("/pilot#precios")


def test_endpoint_empezar_rechaza_datos_malos():
    r = _cliente().post("/pilot/empezar", json={"plan": cobro.PLAN_UNICO, "negocio": "",
                                                 "email": "a@b.com"})
    assert r.status_code == 400


def test_pagina_gracias_escapa_ref():
    html = _cliente().get("/pilot/gracias?ref=<script>").get_data(as_text=True)
    assert "<script>" not in html.split("<body>")[1]


# --------------------------- Demo de Miami ---------------------------

def test_demo_miami_carga_y_da_precios_en_dolares():
    import json

    import nexus_recepcionista as recep
    import onboarding_recepcion
    onboarding_recepcion.onboard(json.load(open("docs/demo_miami.json", encoding="utf-8")))
    n = saas.obtener_negocio("demo-miami")
    txt = recep.formato_presupuesto(recep.estimar_precio_en(n, "mantenimiento preventivo", 2))
    assert "$208" in txt and "€" not in txt
    txt = recep.formato_presupuesto(recep.estimar_precio_en(n, "instalación de mini-split"))
    assert "$1,350" in txt and "$2,250" in txt


def test_sembrar_demo_no_mezcla_servicios_en_una_demo_existente():
    import json

    import onboarding_recepcion
    onboarding_recepcion.onboard(json.load(open("docs/demo_miami.json", encoding="utf-8")))
    antes = [s["nombre"] for s in saas.obtener_negocio("demo-miami")["servicios"]]
    pilot.sembrar_demo("demo-miami")
    despues = [s["nombre"] for s in saas.obtener_negocio("demo-miami")["servicios"]]
    assert antes == despues and "limpieza de casa" not in despues
