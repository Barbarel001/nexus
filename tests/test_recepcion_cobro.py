# -*- coding: utf-8 -*-
"""Tests del cobro por suscripcion (Stripe), sin claves ni red: firma del webhook,
procesamiento de eventos, gate de actividad y el endpoint (checkout/webhook)."""

import json

import pytest

import nexus_db
import nexus_recepcion_cobro as cobro
import nexus_recepcion_saas as saas


@pytest.fixture(autouse=True)
def _db_temporal(tmp_path, monkeypatch):
    monkeypatch.setattr(nexus_db, "DB_PATH", str(tmp_path / "cobro.db"))
    saas._HITS.clear()
    saas._SESIONES.clear()
    cobro.init()


def _evento(tipo, obj):
    return {"type": tipo, "data": {"object": obj}}


# --------------------------- Migracion / estado ---------------------------

def test_init_agrega_columnas_de_cobro():
    saas.crear_negocio("A", slug="a")
    e = cobro.estado_cobro("a")
    assert e is not None and "current_period_end" in e and "stripe_customer_id" in e


def test_estado_negocio_inexistente_none():
    assert cobro.estado_cobro("fantasma") is None


# --------------------------- Firma del webhook (hmac, sin lib stripe) ---------------------------

def test_firma_valida_y_invalida():
    payload = b'{"hello":"world"}'
    cab = cobro.firmar(payload, "whsec_test")
    assert cobro.verificar_firma(payload, cab, secret="whsec_test") is True
    # Secreto equivocado -> falla.
    assert cobro.verificar_firma(payload, cab, secret="otro") is False
    # Payload alterado -> falla.
    assert cobro.verificar_firma(b'{"hello":"tampered"}', cab, secret="whsec_test") is False


def test_firma_caducada_falla():
    payload = b'{}'
    cab = cobro.firmar(payload, "whsec_test", ts=1)  # timestamp muy viejo
    assert cobro.verificar_firma(payload, cab, secret="whsec_test", tolerancia=300) is False


def test_firma_sin_secreto_o_cabecera_falla():
    assert cobro.verificar_firma(b'{}', "", secret="whsec_test") is False
    assert cobro.verificar_firma(b'{}', "t=1,v1=x", secret="") is False


# --------------------------- Procesar eventos (activa/desactiva el gate) ---------------------------

def test_checkout_completado_activa_y_guarda_ids():
    saas.crear_negocio("A", slug="a")
    saas.fijar_estado_cuenta("a", activo=False)  # arranca inactivo
    ev = _evento("checkout.session.completed", {
        "customer": "cus_1", "subscription": "sub_1",
        "metadata": {"negocio": "a", "plan": "pro"}})
    cobro.procesar_evento(ev)
    e = cobro.estado_cobro("a")
    assert e["activo"] is True and e["plan"] == "pro"
    assert e["stripe_customer_id"] == "cus_1" and e["stripe_subscription_id"] == "sub_1"
    # El gate publico del recepcionista ya lo ve activo.
    assert saas.negocio_activo(saas.obtener_negocio("a")) is True


def test_subscription_impago_desactiva_por_customer():
    saas.crear_negocio("A", slug="a")
    cobro.procesar_evento(_evento("checkout.session.completed", {
        "customer": "cus_1", "subscription": "sub_1", "metadata": {"negocio": "a", "plan": "pro"}}))
    cobro.procesar_evento(_evento("customer.subscription.updated", {
        "id": "sub_1", "customer": "cus_1", "status": "past_due"}))
    assert saas.negocio_activo(saas.obtener_negocio("a")) is False


def test_subscription_reactivada():
    saas.crear_negocio("A", slug="a")
    cobro.procesar_evento(_evento("checkout.session.completed", {
        "customer": "cus_1", "subscription": "sub_1", "metadata": {"negocio": "a", "plan": "pro"}}))
    cobro.procesar_evento(_evento("customer.subscription.updated", {
        "id": "sub_1", "customer": "cus_1", "status": "past_due"}))
    cobro.procesar_evento(_evento("customer.subscription.updated", {
        "id": "sub_1", "customer": "cus_1", "status": "active", "current_period_end": 4102444800}))
    e = cobro.estado_cobro("a")
    assert e["activo"] is True and e["current_period_end"] == 4102444800


def test_subscription_cancelada_desactiva():
    saas.crear_negocio("A", slug="a")
    cobro.procesar_evento(_evento("checkout.session.completed", {
        "customer": "cus_1", "subscription": "sub_1", "metadata": {"negocio": "a", "plan": "pro"}}))
    cobro.procesar_evento(_evento("customer.subscription.deleted", {"id": "sub_1", "customer": "cus_1"}))
    assert saas.negocio_activo(saas.obtener_negocio("a")) is False


def test_checkout_sin_negocio_valido_se_ignora():
    msg = cobro.procesar_evento(_evento("checkout.session.completed", {
        "customer": "cus_x", "metadata": {"negocio": "fantasma", "plan": "pro"}}))
    assert "ignorado" in msg.lower()


def test_evento_desconocido_se_ignora():
    assert "ignorado" in cobro.procesar_evento(_evento("invoice.paid", {})).lower()


def test_evento_no_cruza_negocios():
    saas.crear_negocio("A", slug="a")
    saas.crear_negocio("B", slug="b")
    cobro.procesar_evento(_evento("checkout.session.completed", {
        "customer": "cus_a", "subscription": "sub_a", "metadata": {"negocio": "a", "plan": "pro"}}))
    # Un impago de la suscripcion de A no debe tocar a B.
    cobro.procesar_evento(_evento("customer.subscription.deleted", {"id": "sub_a", "customer": "cus_a"}))
    assert saas.negocio_activo(saas.obtener_negocio("a")) is False
    assert saas.obtener_negocio("b")["activo"] is True


# --------------------------- Checkout: configuracion ---------------------------

def test_crear_checkout_sin_stripe_lanza(monkeypatch):
    saas.crear_negocio("A", slug="a")
    monkeypatch.setattr(cobro, "STRIPE_KEY", "")
    with pytest.raises(RuntimeError):
        cobro.crear_checkout("a", cobro.PLAN_UNICO)


def test_crear_checkout_plan_invalido():
    saas.crear_negocio("A", slug="a")
    with pytest.raises(ValueError):
        cobro.crear_checkout("a", "inexistente")
    # Los planes viejos ($99/$199/$299 al mes) ya no se venden.
    for viejo in ("basico", "pro", "premium"):
        with pytest.raises(ValueError):
            cobro.crear_checkout("a", viejo)


def test_oferta_unica_del_deck():
    assert list(cobro.PLANES) == [cobro.PLAN_UNICO]
    p = cobro.PLANES[cobro.PLAN_UNICO]
    assert p["precio"] == "$149/mes" and p["instalacion"] == "$299"
    assert p["price_env"] == "NEXUS_STRIPE_PRICE_RECEPCION_MENSUAL"
    assert p["instalacion_env"] == "NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION"


class _RespuestaFalsa:
    def __init__(self, cuerpo):
        self._cuerpo = cuerpo

    def read(self):
        return self._cuerpo

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _capturar_checkout(monkeypatch):
    """Sustituye la llamada a Stripe y devuelve un dict con los datos enviados."""
    import urllib.parse
    capt = {}
    monkeypatch.delenv("NEXUS_PILOTO_CUPOS", raising=False)

    def falso(req, timeout=None):
        capt["url"] = req.full_url
        capt["datos"] = urllib.parse.parse_qs(req.data.decode())
        return _RespuestaFalsa(b'{"url": "https://checkout.stripe.com/c/pay/x"}')

    monkeypatch.setattr(cobro.urllib.request, "urlopen", falso)
    monkeypatch.setattr(cobro, "STRIPE_KEY", "sk_test_x")
    return capt


def test_checkout_solo_mensualidad_si_no_hay_precio_de_instalacion(monkeypatch):
    saas.crear_negocio("A", slug="a")
    capt = _capturar_checkout(monkeypatch)
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_MENSUAL", "price_mes")
    monkeypatch.delenv("NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION", raising=False)
    assert cobro.instalacion_en_checkout() is False
    url = cobro.crear_checkout("a", cobro.PLAN_UNICO, "due@x.com")
    assert url.startswith("https://checkout.stripe.com/")
    d = capt["datos"]
    assert d["mode"] == ["subscription"]
    assert d["line_items[0][price]"] == ["price_mes"]
    assert "line_items[1][price]" not in d
    assert d["metadata[plan]"] == [cobro.PLAN_UNICO]


def test_checkout_cobra_instalacion_y_mensualidad(monkeypatch):
    saas.crear_negocio("A", slug="a")
    capt = _capturar_checkout(monkeypatch)
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_MENSUAL", "price_mes")
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION", "price_setup")
    assert cobro.instalacion_en_checkout() is True
    cobro.crear_checkout("a", "")  # sin plan -> la oferta unica
    d = capt["datos"]
    assert d["line_items[0][price]"] == ["price_mes"]
    assert d["line_items[1][price]"] == ["price_setup"]
    assert d["line_items[1][quantity]"] == ["1"]


def test_checkout_sin_precio_mensual_lanza(monkeypatch):
    saas.crear_negocio("A", slug="a")
    _capturar_checkout(monkeypatch)
    monkeypatch.delenv("NEXUS_STRIPE_PRICE_RECEPCION_MENSUAL", raising=False)
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION", "price_setup")
    with pytest.raises(RuntimeError, match="NEXUS_STRIPE_PRICE_RECEPCION_MENSUAL"):
        cobro.crear_checkout("a", cobro.PLAN_UNICO)


def _pagar(slug, sub):
    saas.crear_negocio(slug.title(), slug=slug)
    cobro.procesar_evento(_evento("checkout.session.completed", {
        "customer": f"cus_{sub}", "subscription": sub, "metadata": {"negocio": slug}}))


def test_cupos_piloto(monkeypatch):
    monkeypatch.delenv("NEXUS_PILOTO_CUPOS", raising=False)
    assert cobro.cupos_piloto() == 0 and cobro.cupos_piloto_libres() == 0
    monkeypatch.setenv("NEXUS_PILOTO_CUPOS", "no-numero")
    assert cobro.cupos_piloto() == 0
    monkeypatch.setenv("NEXUS_PILOTO_CUPOS", "3")
    saas.crear_negocio("Sin pagar", slug="sin-pagar")  # no cuenta: no ha pagado
    assert cobro.cupos_piloto_libres() == 3
    _pagar("uno", "sub_1")
    _pagar("dos", "sub_2")
    assert cobro.cupos_piloto_libres() == 1
    _pagar("tres", "sub_3")
    _pagar("cuatro", "sub_4")
    assert cobro.cupos_piloto_libres() == 0


def test_checkout_piloto_no_cobra_instalacion(monkeypatch):
    saas.crear_negocio("A", slug="a")
    capt = _capturar_checkout(monkeypatch)
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_MENSUAL", "price_mes")
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION", "price_setup")
    monkeypatch.setenv("NEXUS_PILOTO_CUPOS", "3")
    assert cobro.instalacion_en_checkout() is False
    cobro.crear_checkout("a", cobro.PLAN_UNICO)
    d = capt["datos"]
    assert d["line_items[0][price]"] == ["price_mes"]
    assert "line_items[1][price]" not in d
    assert d["metadata[piloto]"] == ["1"]


def test_checkout_cobra_instalacion_al_llenarse_el_piloto(monkeypatch):
    capt = _capturar_checkout(monkeypatch)
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_MENSUAL", "price_mes")
    monkeypatch.setenv("NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION", "price_setup")
    monkeypatch.setenv("NEXUS_PILOTO_CUPOS", "1")
    _pagar("primero", "sub_1")
    saas.crear_negocio("Segundo", slug="segundo")
    cobro.crear_checkout("segundo", cobro.PLAN_UNICO)
    d = capt["datos"]
    assert d["line_items[1][price]"] == ["price_setup"]
    assert "metadata[piloto]" not in d


def test_webhook_sin_plan_guarda_la_oferta_unica():
    saas.crear_negocio("A", slug="a")
    cobro.procesar_evento(_evento("checkout.session.completed", {
        "customer": "cus_1", "subscription": "sub_1", "metadata": {"negocio": "a"}}))
    assert cobro.estado_cobro("a")["plan"] == cobro.PLAN_UNICO


# --------------------------- Endpoint (Flask) ---------------------------

@pytest.fixture()
def cliente_web():
    flask = pytest.importorskip("flask")
    app = flask.Flask(__name__)
    app.register_blueprint(cobro.crear_blueprint())
    return app.test_client()


def test_webhook_firma_mala_400(cliente_web):
    r = cliente_web.post("/billing/webhook", data=b"{}",
                         headers={"Stripe-Signature": "t=1,v1=malo"})
    assert r.status_code == 400


def test_webhook_valido_procesa(cliente_web, monkeypatch):
    saas.crear_negocio("A", slug="a")
    saas.fijar_estado_cuenta("a", activo=False)
    monkeypatch.setattr(cobro, "WEBHOOK_SECRET", "whsec_test")
    payload = json.dumps(_evento("checkout.session.completed", {
        "customer": "cus_1", "subscription": "sub_1",
        "metadata": {"negocio": "a", "plan": "basico"}})).encode()
    cab = cobro.firmar(payload, "whsec_test")
    r = cliente_web.post("/billing/webhook", data=payload,
                         headers={"Stripe-Signature": cab, "Content-Type": "application/json"})
    assert r.status_code == 200
    assert saas.negocio_activo(saas.obtener_negocio("a")) is True


def test_checkout_endpoint_503_sin_stripe(cliente_web, monkeypatch):
    saas.crear_negocio("A", slug="a")
    monkeypatch.setattr(cobro, "STRIPE_KEY", "")
    r = cliente_web.post("/billing/a/checkout", json={"plan": cobro.PLAN_UNICO})
    assert r.status_code == 503


def test_checkout_endpoint_404_negocio(cliente_web):
    assert cliente_web.post("/billing/fantasma/checkout", json={"plan": "pro"}).status_code == 404


def test_estado_endpoint(cliente_web):
    saas.crear_negocio("A", slug="a")
    r = cliente_web.get("/billing/a/estado")
    assert r.status_code == 200 and "activo" in r.get_json()


# --------------------------- Regresiones de la revision ---------------------------

def test_no_checkout_sobre_suscripcion_activa(monkeypatch):
    saas.crear_negocio("Victima", slug="victima")
    cobro.procesar_evento({"type": "checkout.session.completed", "data": {"object": {
        "customer": "cus_v", "subscription": "sub_v",
        "metadata": {"negocio": "victima", "plan": "pro"}}}})
    monkeypatch.setattr(cobro, "STRIPE_KEY", "sk_test_x")
    with pytest.raises(ValueError):
        cobro.crear_checkout("victima", cobro.PLAN_UNICO)


def test_webhook_no_reasigna_suscripcion_activa():
    saas.crear_negocio("Victima", slug="victima")
    ev = {"type": "checkout.session.completed", "data": {"object": {
        "customer": "cus_v", "subscription": "sub_v",
        "metadata": {"negocio": "victima", "plan": "pro"}}}}
    cobro.procesar_evento(ev)
    ev["data"]["object"].update(customer="cus_atacante", subscription="sub_atacante")
    assert "ignorado" in cobro.procesar_evento(ev)
    assert cobro.estado_cobro("victima")["stripe_subscription_id"] == "sub_v"
