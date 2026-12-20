# -*- coding: utf-8 -*-
"""Tests de las reservas con Google Calendar. Sin red: el calculo de huecos es
puro y el calendario se sustituye por un backend falso en memoria."""

import datetime
from zoneinfo import ZoneInfo

import pytest

import nexus_db
import nexus_recepcion_reservas as res
import nexus_recepcion_saas as saas
import onboarding_recepcion

TZ = ZoneInfo("America/New_York")
# Lunes 4 de enero de 2027, 08:00 en Miami.
AHORA = datetime.datetime(2027, 1, 4, 8, 0, tzinfo=TZ)


class CalendarioFalso:
    def __init__(self, ocupados=None, falla=False):
        self.ocupados = list(ocupados or [])
        self.creados = []
        self.falla = falla

    def ocupado(self, calendar_id, desde, hasta):
        if self.falla:
            raise RuntimeError("sin acceso")
        return [(i, f) for i, f in self.ocupados if i < hasta and desde < f]

    def crear_evento(self, calendar_id, inicio, fin, titulo, descripcion):
        if self.falla:
            raise RuntimeError("sin acceso")
        self.creados.append({"cal": calendar_id, "inicio": inicio, "fin": fin,
                             "titulo": titulo, "desc": descripcion})
        self.ocupados.append((inicio, fin))
        return f"ev{len(self.creados)}"


@pytest.fixture(autouse=True)
def _db_temporal(tmp_path, monkeypatch):
    monkeypatch.setattr(nexus_db, "DB_PATH", str(tmp_path / "res.db"))
    saas._HITS.clear()
    saas._SESIONES.clear()
    saas.init()
    res.init()
    yield
    res.fijar_backend(None)


def _cfg(**kw):
    base = {"zona_horaria": "America/New_York", "duracion_min": 60, "antelacion_horas": 2,
            "dias_max": 30, "horario": {"lun": ["09:00-13:00"], "sab": []}}
    base.update(kw)
    return base


def _t(h, m=0, dia=4):
    return datetime.datetime(2027, 1, dia, h, m, tzinfo=TZ)


# --------------------------- Calculo de huecos (puro) ---------------------------

def test_huecos_respetan_horario_duracion_y_antelacion():
    libres = res.huecos_libres(_cfg(), datetime.date(2027, 1, 4), [], AHORA)
    # 08:00 + 2h de antelacion -> el primero es 10:00; tramos de 60 min hasta las 13.
    assert [f"{t:%H:%M}" for t in libres] == ["10:00", "11:00", "12:00"]


def test_huecos_excluyen_lo_ocupado_en_el_calendario():
    ocupado = [(_t(11, 30), _t(12, 15))]
    libres = res.huecos_libres(_cfg(), datetime.date(2027, 1, 4), ocupado, AHORA)
    assert [f"{t:%H:%M}" for t in libres] == ["10:00"]


def test_huecos_con_ocupado_en_utc():
    # Google devuelve horas en UTC: 15:00Z = 10:00 en Miami (invierno).
    utc = datetime.timezone.utc
    ocupado = [(datetime.datetime(2027, 1, 4, 15, 0, tzinfo=utc),
                datetime.datetime(2027, 1, 4, 16, 0, tzinfo=utc))]
    libres = res.huecos_libres(_cfg(), datetime.date(2027, 1, 4), ocupado, AHORA)
    assert "10:00" not in [f"{t:%H:%M}" for t in libres]


def test_sin_huecos_en_dia_cerrado_pasado_o_demasiado_lejos():
    assert res.huecos_libres(_cfg(), datetime.date(2027, 1, 9), [], AHORA) == []   # sabado cerrado
    assert res.huecos_libres(_cfg(), datetime.date(2027, 1, 3), [], AHORA) == []   # ayer
    assert res.huecos_libres(_cfg(dias_max=7), datetime.date(2027, 1, 18), [], AHORA) == []


def test_configurar_valida_datos():
    saas.crear_negocio("Barberia", slug="barberia")
    with pytest.raises(ValueError):
        res.configurar("barberia", calendar_id="")
    with pytest.raises(ValueError):
        res.configurar("barberia", calendar_id="a@b.com", zona_horaria="Marte/Olympus")
    with pytest.raises(ValueError):
        res.configurar("barberia", calendar_id="a@b.com", horario={"lun": ["18:00-09:00"]})
    with pytest.raises(ValueError):
        res.configurar("barberia", calendar_id="a@b.com", horario={"xyz": ["09:00-10:00"]})
    cfg = res.configurar("barberia", calendar_id="a@b.com", horario={"lunes": ["9:00-13:00"]})
    assert cfg["horario"] == {"lun": ["09:00-13:00"]}


# --------------------------- Reservar ---------------------------

def _negocio_con_reservas(backend):
    saas.crear_negocio("Barberia Miami", slug="barberia")
    res.configurar("barberia", calendar_id="dueno@gmail.com", duracion_min=60,
                   horario={"lun": ["09:00-13:00"]})
    res.fijar_backend(backend)


def test_reservar_crea_evento_y_lo_guarda():
    cal = CalendarioFalso()
    _negocio_con_reservas(cal)
    r = res.reservar("barberia", "2027-01-04", "10:00", nombre="Luis",
                     contacto="+1 305 555 0101", servicio="corte", ahora=AHORA)
    assert cal.creados[0]["cal"] == "dueno@gmail.com"
    assert cal.creados[0]["inicio"] == _t(10) and cal.creados[0]["fin"] == _t(11)
    assert "+1 305 555 0101" in cal.creados[0]["desc"]
    assert r["event_id"] == "ev1"
    assert res.listar_reservas("barberia")[0]["nombre"] == "Luis"


def test_no_reserva_hora_ocupada_ni_fuera_de_horario():
    cal = CalendarioFalso(ocupados=[(_t(10), _t(11))])
    _negocio_con_reservas(cal)
    with pytest.raises(ValueError):
        res.reservar("barberia", "2027-01-04", "10:00", contacto="x@y.com", ahora=AHORA)
    with pytest.raises(ValueError):
        res.reservar("barberia", "2027-01-04", "17:00", contacto="x@y.com", ahora=AHORA)
    with pytest.raises(ValueError):
        res.reservar("barberia", "2027-01-04", "11:00", contacto="", ahora=AHORA)
    assert cal.creados == []


def test_no_hay_doble_reserva():
    cal = CalendarioFalso()
    _negocio_con_reservas(cal)
    res.reservar("barberia", "2027-01-04", "11:00", contacto="a@b.com", ahora=AHORA)
    with pytest.raises(ValueError):
        res.reservar("barberia", "2027-01-04", "11:00", contacto="c@d.com", ahora=AHORA)


# --------------------------- Integracion con el chat ---------------------------

def test_habilitadas_requiere_config_y_backend(monkeypatch):
    saas.crear_negocio("Barberia", slug="barberia")
    monkeypatch.setattr(res, "SA_FILE", "")
    monkeypatch.setattr(res, "SA_JSON", "")
    assert res.habilitadas("barberia") is False
    res.configurar("barberia", calendar_id="a@b.com")
    assert res.habilitadas("barberia") is False   # sin clave de Google
    res.fijar_backend(CalendarioFalso())
    assert res.habilitadas("barberia") is True


def test_herramienta_reservar_confirma_y_crea_lead(monkeypatch):
    cal = CalendarioFalso()
    _negocio_con_reservas(cal)
    monkeypatch.setattr(res, "_ahora", lambda tz: AHORA)
    estado = {}
    ej = saas._ejecutor_de("barberia", saas.obtener_negocio("barberia"), estado, 3)
    ver = ej("ver_disponibilidad", {"fecha": "2027-01-04"})
    assert "10:00" in ver and "12:00" in ver
    txt = ej("reservar_cita", {"fecha": "2027-01-04", "hora": "12:00", "nombre": "Ana",
                               "contacto": "ana@x.com", "servicio": "corte"})
    assert "Cita confirmada" in txt and "12:00" in txt
    leads = saas.listar_leads("barberia")
    assert leads[0]["origen"] == "reserva" and "CITA CONFIRMADA" in leads[0]["detalles"]


def test_si_el_calendario_falla_queda_como_lead(monkeypatch):
    _negocio_con_reservas(CalendarioFalso(falla=True))
    monkeypatch.setattr(res, "_ahora", lambda tz: AHORA)
    ej = saas._ejecutor_de("barberia", saas.obtener_negocio("barberia"), {}, 3)
    txt = ej("reservar_cita", {"fecha": "2027-01-04", "hora": "10:00",
                               "contacto": "+1 305 555 0101"})
    assert "responsable" in txt
    lead = saas.listar_leads("barberia")[0]
    assert "no se pudo agendar" in lead["detalles"] and lead["servicio"] == "cita"


def test_tope_de_reservas_por_conversacion(monkeypatch):
    _negocio_con_reservas(CalendarioFalso())
    monkeypatch.setattr(res, "_ahora", lambda tz: AHORA)
    ej = saas._ejecutor_de("barberia", saas.obtener_negocio("barberia"), {}, 3)
    for h in ("10:00", "11:00"):
        assert "confirmada" in ej("reservar_cita", {"fecha": "2027-01-04", "hora": h,
                                                     "contacto": "a@b.com"})
    assert "Ya he agendado" in ej("reservar_cita", {"fecha": "2027-01-04", "hora": "12:00",
                                                     "contacto": "a@b.com"})


def test_sin_reservas_el_chat_no_ofrece_las_herramientas(monkeypatch):
    import nexus
    saas.crear_negocio("Taller", slug="taller")
    visto = {}

    def falso(historial, system_prompt=None, tools=None, ejecutar=None, model=None, max_iter=6):
        visto["tools"] = [t["name"] for t in tools]
        visto["system"] = system_prompt
        return "ok", {}

    monkeypatch.setattr(nexus, "conversar", falso)
    saas.responder_cliente("taller", "hola")
    assert "reservar_cita" not in visto["tools"]

    _negocio_con_reservas(CalendarioFalso())
    saas.responder_cliente("barberia", "quiero cita mañana")
    assert {"ver_disponibilidad", "reservar_cita"} <= set(visto["tools"])
    assert "RESERVAS" in visto["system"] and "America/New_York" in visto["system"]


def test_onboarding_configura_reservas():
    r = onboarding_recepcion.onboard({
        "nombre": "Barberia Sol", "slug": "barberia-sol",
        "reservas": {"calendar_id": "sol@gmail.com", "duracion_min": 45,
                     "horario": {"mar": ["10:00-18:00"]}}})
    assert r["reservas"] is True
    cfg = res.obtener_config("barberia-sol")
    assert cfg["calendar_id"] == "sol@gmail.com" and cfg["duracion_min"] == 45
    assert cfg["zona_horaria"] == "America/New_York"


# --------------------------- Regresiones de la revision ---------------------------

def test_tope_en_servidor_por_contacto_aunque_cambie_la_sesion(monkeypatch):
    _negocio_con_reservas(CalendarioFalso())
    monkeypatch.setattr(res, "_ahora", lambda tz: AHORA)
    for h in ("10:00", "11:00"):
        # Cada llamada con un estado NUEVO (como un sid nuevo del navegador).
        ej = saas._ejecutor_de("barberia", saas.obtener_negocio("barberia"), {}, 3)
        assert "confirmada" in ej("reservar_cita", {"fecha": "2027-01-04", "hora": h,
                                                     "contacto": "spam@x.com"})
    ej = saas._ejecutor_de("barberia", saas.obtener_negocio("barberia"), {}, 3)
    assert "Ya tienes citas" in ej("reservar_cita", {"fecha": "2027-01-04", "hora": "12:00",
                                                      "contacto": "spam@x.com"})


def test_tope_en_servidor_por_ip_aunque_cambie_el_contacto(monkeypatch):
    _negocio_con_reservas(CalendarioFalso())
    monkeypatch.setattr(res, "_ahora", lambda tz: AHORA)
    for i, h in enumerate(("10:00", "11:00")):
        ej = saas._ejecutor_de("barberia", saas.obtener_negocio("barberia"),
                               {"origen": "1.2.3.4"}, 3)
        assert "confirmada" in ej("reservar_cita", {"fecha": "2027-01-04", "hora": h,
                                                     "contacto": f"c{i}@x.com"})
    ej = saas._ejecutor_de("barberia", saas.obtener_negocio("barberia"), {"origen": "1.2.3.4"}, 3)
    assert "Ya tienes citas" in ej("reservar_cita", {"fecha": "2027-01-04", "hora": "12:00",
                                                      "contacto": "otro@x.com"})


def test_dos_clientes_a_la_vez_no_se_quedan_la_misma_hora():
    import threading
    import time

    class Lento(CalendarioFalso):
        def ocupado(self, *a):
            r = super().ocupado(*a)
            time.sleep(0.05)   # abre la ventana de carrera
            return r

    cal = Lento()
    _negocio_con_reservas(cal)
    resultados = []

    def intento(i):
        try:
            res.reservar("barberia", "2027-01-04", "10:00", contacto=f"c{i}@x.com", ahora=AHORA)
            resultados.append("ok")
        except ValueError:
            resultados.append("ocupada")

    hilos = [threading.Thread(target=intento, args=(i,)) for i in range(4)]
    [h.start() for h in hilos]
    [h.join() for h in hilos]
    assert resultados.count("ok") == 1 and len(cal.creados) == 1
