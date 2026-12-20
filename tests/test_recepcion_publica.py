# -*- coding: utf-8 -*-
"""Con login activo (NEXUS_MULTIUSER=1, como en docker-compose), la superficie
publica del recepcionista debe seguir accesible y el resto de Nexus protegido."""

import os
import subprocess
import sys

_SCRIPT = r'''
import nexus_web
c = nexus_web.app.test_client()
out = []
for m, p in [("get", "/pilot"), ("get", "/r/demo"), ("post", "/billing/webhook"),
             ("post", "/pilot/empezar"), ("post", "/wa/webhook"), ("get", "/panel/demo"),
             ("post", "/voz/entrante"),
             ("get", "/"), ("post", "/api/chat")]:
    r = getattr(c, m)(p)
    out.append(f"{m.upper()} {p} {r.status_code} {r.headers.get('Location', '')}")
print("\n".join(out))
'''


def test_rutas_publicas_con_login_activo(tmp_path):
    env = dict(os.environ, NEXUS_MULTIUSER="1", NEXUS_RECEPCION_SAAS="1",
               NEXUS_SECRET="x", NEXUS_DB_PATH=str(tmp_path / "n.db"),
               NEXUS_USERS_DIR=str(tmp_path / "u"))
    raiz = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    r = subprocess.run([sys.executable, "-c", _SCRIPT], cwd=raiz, env=env,
                       capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    res = {" ".join(linea.split()[:2]): linea.split()[2:] for linea in r.stdout.strip().splitlines()
           if linea.startswith(("GET", "POST"))}
    # Publicas: nunca redirigen al login ni piden CSRF de Nexus.
    assert res["GET /pilot"][0] == "200"
    assert res["GET /r/demo"][0] == "200"
    assert res["POST /billing/webhook"][0] == "400"       # firma invalida, pero llega
    assert res["POST /pilot/empezar"][0] == "400"         # faltan datos, pero llega
    assert res["POST /wa/webhook"][0] != "302"
    assert res["POST /voz/entrante"][0] == "200"          # TwiML, sin login
    assert res["GET /panel/demo"][1:] != ["/login"]
    # Nexus (asistente personal) sigue protegido.
    assert res["GET /"][1] == "/login"
    assert res["POST /api/chat"][0] in ("401", "403")


_SCRIPT_REG = r'''
import nexus_web
c = nexus_web.app.test_client()
r1 = c.post("/register", data={"email": "extrano@x.com", "password": "Clave-larga-123"})
r2 = c.post("/register", data={"email": "admin@x.com", "password": "Clave-larga-123"})
print(r1.status_code, r2.status_code, r2.headers.get("Location", ""))
'''


def test_registro_cerrado_solo_admin(tmp_path):
    env = dict(os.environ, NEXUS_MULTIUSER="1", NEXUS_REGISTRO="0",
               NEXUS_ADMIN_EMAIL="admin@x.com", NEXUS_SECRET="x",
               NEXUS_DB_PATH=str(tmp_path / "n.db"), NEXUS_USERS_DIR=str(tmp_path / "u"))
    raiz = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    r = subprocess.run([sys.executable, "-c", _SCRIPT_REG], cwd=raiz, env=env,
                       capture_output=True, text=True, timeout=60)
    assert r.returncode == 0, r.stderr
    linea = [x for x in r.stdout.strip().splitlines() if x[:1].isdigit()][-1].split()
    assert linea[0] == "403"          # un desconocido no puede registrarse
    assert linea[1] == "302" and linea[2] == "/"   # el admin si
