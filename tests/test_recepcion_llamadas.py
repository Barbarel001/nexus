# -*- coding: utf-8 -*-
"""Tests de 'llamada perdida -> WhatsApp/SMS'. Sin red: el envio a Twilio se
sustituye por un enviador falso que guarda lo que se habria mandado."""

import datetime

import pytest

import nexus_db
import nexus_recepcion_llamadas as ll
import nexus_recepcion_saas as saas
import nexus_recepcion_whatsapp as wa
import onboarding_recepcion

CLIENTE = "+13055551234"
VOZ = "+13055550100"
MOVIL = "+13055559999"


@pytest.fixture(autouse=True)
def _db_temporal(tmp_path, monkeypatch):
    monkeypatch.setattr(nexus_db, "DB_PATH", str(tmp_path / "ll.db"))
    monkeypatch.setattr(wa, "AUTH_TOKEN", "")
    saas._HITS.clear()
    ll.init()
    yield
    ll.fijar_enviador(None)


@pytest.fixture()
def enviados():
    lista = []

    def falso(datos):
        lista.append(datos)
        return f"SM{len(lista)}"

    ll.fijar_enviador(falso)
    return lista


def _negocio(reenviar=MOVIL, canal="auto", plantilla="HXabc", con_wa=True):
    saas.crear_negocio("AC Miami", slug="ac")
    if con_wa:
        wa.set_wa_number("ac", VOZ)
    return ll.configurar("ac", voz_number=VOZ, reenviar_a=reenviar, canal=canal,
                         wa_template_sid=plantilla)


# --------------------------- Configuracion ---------------------------

def test_normaliza_telefonos():
    assert ll._tel("(305) 555-1234") == "+13055551234"
    assert ll._tel("whatsapp:+34600111222") == "+34600111222"
    assert ll._tel("anonymous") == ""
    assert ll._tel("+266696687") == ""          # "anonymous" de Twilio


def test_configurar_valida():
    saas.crear_negocio("AC", slug="ac")
    with pytest.raises(ValueError):
        ll.configurar("ac", voz_number="no-es-tel")
    with pytest.raises(ValueError):
        ll.configurar("ac", voz_number=VOZ, reenviar_a=VOZ)      # bucle
    with pytest.raises(ValueError):
        ll.configurar("ac", voz_number=VOZ, canal="fax")
    with pytest.raises(ValueError):
        ll.configurar("no-existe", voz_number=VOZ)
    saas.crear_negocio("Otro", slug="otro")
    ll.configurar("ac", voz_number=VOZ)
    with pytest.raises(ValueError):
        ll.configurar("otro", voz_number=VOZ)                    # numero ya usado


# --------------------------- Modo A: pasar al movil ---------------------------

def test_entrante_pasa_la_llamada_al_dueno():
    _negocio()
    xml = ll.procesar_entrante(VOZ, CLIENTE)
    assert "<Dial" in xml and MOVIL in xml and 'action="/voz/fin"' in xml   # relativo
    assert f'callerId="{CLIENTE}"' in xml


def test_entrante_se_pasa_aunque_el_negocio_no_pague(enviados):
    _negocio()
    saas.fijar_estado_cuenta("ac", activo=False)
    assert "<Dial" in ll.procesar_entrante(VOZ, CLIENTE)
    # ...pero no se manda mensaje automatico.
    ll.procesar_fin_llamada(VOZ, CLIENTE, "no-answer")
    assert enviados == []


def test_contestada_no_manda_nada(enviados):
    _negocio()
    assert ll.procesar_fin_llamada(VOZ, CLIENTE, "completed") == ll.TWIML_COLGAR
    assert enviados == [] and ll.listar_perdidas("ac") == []


def test_no_contesta_manda_whatsapp_con_plantilla(enviados):
    _negocio()
    xml = ll.procesar_fin_llamada(VOZ, CLIENTE, "no-answer")
    assert "<Say" in xml and "mensaje" in xml
    assert enviados[0]["From"] == f"whatsapp:{VOZ}"
    assert enviados[0]["To"] == f"whatsapp:{CLIENTE}"
    assert enviados[0]["ContentSid"] == "HXabc" and "AC Miami" in enviados[0]["ContentVariables"]
    p = ll.listar_perdidas("ac")[0]
    assert p["enviado"] == 1 and p["canal"] == "whatsapp"


def test_cliente_cuelga_antes_se_le_escribe_igual(enviados):
    _negocio()
    assert ll.procesar_fin_llamada(VOZ, CLIENTE, "canceled") == ll.TWIML_COLGAR
    assert len(enviados) == 1


def test_auto_cae_a_sms_si_whatsapp_falla():
    _negocio()
    intentos = []

    def falso(datos):
        intentos.append(datos)
        if "ContentSid" in datos:
            raise RuntimeError("63016 fuera de ventana")
        return "SMok"

    ll.fijar_enviador(falso)
    ll.procesar_fin_llamada(VOZ, CLIENTE, "busy")
    assert intentos[-1]["To"] == CLIENTE and intentos[-1]["From"] == VOZ
    assert "AC Miami" in intentos[-1]["Body"]
    assert ll.listar_perdidas("ac")[0]["canal"] == "sms"


def test_sin_plantilla_en_auto_usa_sms(enviados):
    _negocio(plantilla="")
    ll.procesar_fin_llamada(VOZ, CLIENTE, "no-answer")
    assert "Body" in enviados[0] and "ContentSid" not in enviados[0]


def test_canal_whatsapp_sin_plantilla_no_envia(enviados):
    _negocio(canal="whatsapp", plantilla="")
    xml = ll.procesar_fin_llamada(VOZ, CLIENTE, "no-answer")
    assert enviados == [] and "intentalo mas tarde" in xml
    assert "no se pudo enviar" in ll.listar_perdidas("ac")[0]["detalle"]


# --------------------------- Modo B: desvio condicional ---------------------------

def test_desvio_condicional_avisa_directamente(enviados):
    _negocio(reenviar="")
    xml = ll.procesar_entrante(VOZ, CLIENTE)
    assert "<Dial" not in xml and "<Say" in xml
    assert len(enviados) == 1


# --------------------------- Antispam, numero oculto, dueño ---------------------------

def test_un_mensaje_por_cliente_cada_12h(enviados):
    _negocio()
    t0 = datetime.datetime(2027, 1, 4, 10, 0)
    ll.registrar_perdida("ac", CLIENTE, "no-answer", ahora=t0)
    ll.registrar_perdida("ac", CLIENTE, "no-answer", ahora=t0 + datetime.timedelta(hours=1))
    assert len(enviados) == 1
    ll.registrar_perdida("ac", CLIENTE, "no-answer", ahora=t0 + datetime.timedelta(hours=13))
    assert len(enviados) == 2


def test_numero_oculto_no_envia(enviados):
    _negocio()
    r = ll.registrar_perdida("ac", "anonymous", "no-answer")
    assert r["enviado"] is False and enviados == []


def test_la_llamada_aparece_como_lead_para_el_dueno(enviados, monkeypatch):
    _negocio()
    avisos = []
    monkeypatch.setattr(saas, "avisar_dueno", lambda n, lead: avisos.append(lead) or True)
    ll.procesar_fin_llamada(VOZ, CLIENTE, "no-answer")
    lead = saas.listar_leads("ac")[0]
    assert lead["origen"] == "llamada_perdida" and lead["contacto"] == CLIENTE
    assert "WHATSAPP" in lead["detalles"] and len(avisos) == 1


def test_sin_credenciales_twilio_falla_limpio(monkeypatch):
    _negocio()
    monkeypatch.setattr(ll, "ACCOUNT_SID", "")
    r = ll.registrar_perdida("ac", CLIENTE, "no-answer")
    assert r["enviado"] is False and "ACCOUNT_SID" in r["motivo"]


# --------------------------- Webhooks ---------------------------

def _cliente():
    from flask import Flask
    app = Flask(__name__)
    app.register_blueprint(ll.crear_blueprint())
    return app.test_client()


def test_webhooks_de_voz(enviados):
    _negocio()
    c = _cliente()
    r = c.post("/voz/entrante", data={"To": VOZ, "From": CLIENTE})
    assert r.status_code == 200 and r.mimetype == "text/xml" and b"<Dial" in r.data
    r = c.post("/voz/fin", data={"To": VOZ, "From": CLIENTE, "DialCallStatus": "no-answer"})
    assert b"<Say" in r.data and len(enviados) == 1


def test_webhook_exige_firma_si_hay_token(monkeypatch):
    _negocio()
    monkeypatch.setattr(wa, "AUTH_TOKEN", "tok")
    r = _cliente().post("/voz/entrante", data={"To": VOZ, "From": CLIENTE})
    assert r.status_code == 403


def test_numero_desconocido():
    r = _cliente().post("/voz/entrante", data={"To": "+13050000000", "From": CLIENTE})
    assert b"no esta disponible" in r.data


def test_onboarding_configura_whatsapp_y_llamadas():
    r = onboarding_recepcion.onboard({
        "nombre": "Pool Pro", "slug": "pool", "whatsapp": VOZ,
        "llamadas": {"numero": VOZ, "reenviar_a": MOVIL, "wa_template_sid": "HX1"}})
    assert r["llamadas"] is True
    assert wa.negocio_por_wa(VOZ) == "pool" and ll.negocio_por_voz(VOZ) == "pool"
    assert ll.obtener_config("pool")["reenviar_a"] == MOVIL


# --------------------------- Regresiones de la revision ---------------------------

def test_firma_valida_detras_de_caddy(enviados, monkeypatch):
    """Twilio firma la URL publica https://; detras del proxy llega como http://."""
    _negocio()
    monkeypatch.setattr(wa, "AUTH_TOKEN", "tok")
    monkeypatch.setenv("NEXUS_BASE_URL", "https://midominio.com")
    datos = {"To": VOZ, "From": CLIENTE}
    import base64
    import hashlib
    import hmac
    base = "https://midominio.com/voz/entrante" + "".join(f"{k}{datos[k]}" for k in sorted(datos))
    firma = base64.b64encode(hmac.new(b"tok", base.encode(), hashlib.sha1).digest()).decode()
    r = _cliente().post("/voz/entrante", data=datos, base_url="http://nexus:5000",
                        headers={"X-Twilio-Signature": firma})
    assert r.status_code == 200 and b"<Dial" in r.data


def test_firma_sin_base_url_usa_cabeceras_del_proxy(monkeypatch):
    _negocio()
    monkeypatch.setattr(wa, "AUTH_TOKEN", "tok")
    monkeypatch.delenv("NEXUS_BASE_URL", raising=False)
    datos = {"To": VOZ, "From": CLIENTE}
    import base64
    import hashlib
    import hmac
    base = "https://midominio.com/voz/entrante" + "".join(f"{k}{datos[k]}" for k in sorted(datos))
    firma = base64.b64encode(hmac.new(b"tok", base.encode(), hashlib.sha1).digest()).decode()
    r = _cliente().post("/voz/entrante", data=datos, base_url="http://midominio.com",
                        headers={"X-Twilio-Signature": firma, "X-Forwarded-Proto": "https"})
    assert r.status_code == 200


def test_respuesta_por_sms_llega_al_recepcionista(monkeypatch):
    """Negocio solo-SMS (sin WhatsApp): la respuesta al aviso entra por /wa/webhook."""
    _negocio(con_wa=False, canal="sms", plantilla="")
    monkeypatch.setattr(saas, "responder_cliente",
                        lambda slug, msg, **kw: {"ok": True, "texto": f"atiende {slug}"})
    from flask import Flask
    app = Flask(__name__)
    app.register_blueprint(wa.crear_blueprint())
    r = app.test_client().post("/wa/webhook", data={"From": CLIENTE, "To": VOZ,
                                                    "Body": "necesito arreglar el AC"})
    assert b"atiende ac" in r.data
