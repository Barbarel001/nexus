# Desplegar el Recepcionista IA en internet — paso a paso

Guía para pasar de "no tengo servidor" a **https://tu-dominio.com/pilot cobrando con
Stripe**. Está pensada para hacerla en una tarde desde Windows, sin experiencia previa
con servidores.

**Tiempo:** 2–3 h la primera vez. **Coste fijo aproximado:** servidor ~$6–12/mes +
dominio ~$10–15/año + lo que consuma la IA (pagas por uso).

> Antes de empezar: **fusiona el PR #48** en GitHub (botón *Ready for review* →
> *Merge pull request*). El servidor descargará la rama `main`; si no fusionas, no
> tendrás precios en USD, botón de pago ni reservas.

---

## Lo que vas a necesitar (cuentas)

| Cuenta | Para qué | Notas |
|---|---|---|
| Proveedor de servidor (DigitalOcean, Hetzner, Vultr…) | La máquina donde corre todo | Elige un centro de datos en la **costa Este de EE. UU.** (Nueva York, Atlanta, Ashburn) |
| Registrador de dominios (Cloudflare, Porkbun, Namecheap…) | Tu `tu-dominio.com` | Un `.com` cuesta ~$10–15/año |
| Anthropic Console | La clave de la IA (`sk-ant-…`) | Carga saldo y pon un **límite de gasto** mensual |
| Stripe | Cobrar las suscripciones | Te pedirá datos de negocio (EIN o SSN) y una cuenta bancaria de EE. UU. para activar pagos reales |
| Google Cloud *(opcional)* | Reservas en Google Calendar | Gratis |

---

## Paso 1 — Compra el dominio (10 min)

Compra un dominio corto y fácil de decir por teléfono (p. ej. `recepcionmiami.com`).
No compres extras (email, hosting, "privacidad premium"): no los necesitas.

## Paso 2 — Crea el servidor (10 min)

En tu proveedor crea un servidor ("Droplet", "Cloud server"…) con:

- **Sistema:** Ubuntu 24.04 LTS
- **Tamaño:** 2 GB de RAM (con 1 GB la construcción de la imagen puede quedarse sin memoria)
- **Región:** costa Este de EE. UU.
- **Acceso:** clave SSH (más seguro que contraseña)

Para crear la clave SSH en Windows, abre **PowerShell** y ejecuta:

```powershell
ssh-keygen -t ed25519
# Pulsa Enter a todo. Luego muestra la clave pública y pégala en el proveedor:
type $env:USERPROFILE\.ssh\id_ed25519.pub
```

Apunta la **IP pública** del servidor (algo como `164.90.xxx.xxx`).

## Paso 3 — Apunta el dominio al servidor (5 min + espera)

En el panel DNS de tu registrador crea un registro:

| Tipo | Nombre | Valor | TTL |
|---|---|---|---|
| A | `@` | la IP del servidor | Auto |

Si usas Cloudflare, deja la nube **gris (DNS only)** al principio: Caddy necesita
conectar directo para sacar el certificado HTTPS.

Comprueba en PowerShell que ya resuelve (puede tardar de 1 min a 1 h):

```powershell
nslookup tu-dominio.com
```

## Paso 4 — Entra al servidor e instala Docker (10 min)

```powershell
ssh root@LA_IP_DEL_SERVIDOR
```

Ya dentro del servidor (Linux):

```bash
# Actualizar e instalar Docker
apt update && apt -y upgrade
curl -fsSL https://get.docker.com | sh

# Cortafuegos: solo SSH y web
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable
```

## Paso 5 — Descarga el código (2 min)

```bash
cd ~
git clone https://github.com/Barbarel001/nexus.git
cd nexus
git checkout main
mkdir -p secrets
```

## Paso 6 — Configura el `.env` (15 min)

```bash
cp .env.example .env
# Genera dos secretos aleatorios y apúntalos:
openssl rand -hex 32     # -> para NEXUS_SECRET
openssl rand -hex 16     # -> para NEXUS_PILOT_TOKEN
nano .env
```

Cambia **solo estas líneas** (las demás déjalas como están). En `nano`, `Ctrl+W` busca
y `Ctrl+O` + `Enter` guarda, `Ctrl+X` sale.

```ini
ANTHROPIC_API_KEY=sk-ant-...tu-clave...
NEXUS_MODEL=claude-haiku-4-5        # el más barato; suficiente para un recepcionista
NEXUS_SECRET=...el primer valor de openssl...
NEXUS_HTTPS=1
NEXUS_BASE_URL=https://tu-dominio.com
NEXUS_ADMIN_EMAIL=tu-email@ejemplo.com
NEXUS_REGISTRO=0                    # nadie más puede crear cuentas (gastarían tu IA)
NEXUS_RECEPCION_SAAS=1              # activa /pilot, /r/<negocio>, /panel, cobro
NEXUS_PILOT_TOKEN=...el segundo valor de openssl...
```

> Por qué `claude-haiku-4-5`: el código trae por defecto el modelo más caro. Para
> contestar preguntas y dar presupuestos sobra con el barato, y tu margen por
> cliente depende de ello. Si notas respuestas flojas, prueba `claude-sonnet-4-6`.

Pon el dominio en el `Caddyfile`:

```bash
sed -i 's/tu-dominio.com/TU-DOMINIO-REAL.com/' Caddyfile
```

## Paso 7 — Arranca (5–10 min)

```bash
docker compose up -d --build
docker compose ps                 # ambos servicios deben estar "Up" / "healthy"
docker compose logs -f --tail 50  # Ctrl+C para salir
```

Abre en el navegador:

- `https://tu-dominio.com/pilot` → la landing con precios ✅
- `https://tu-dominio.com/r/demo` → el chat de demo ✅
- `https://tu-dominio.com/pilot/metricas?token=TU_PILOT_TOKEN` → métricas ✅

Crea tu cuenta de admin en `https://tu-dominio.com/login` → *Crear cuenta*, con el
email que pusiste en `NEXUS_ADMIN_EMAIL`.

## Paso 8 — Conecta Stripe en MODO PRUEBA (30 min)

Hazlo primero en **modo prueba** (interruptor *Test mode* en el panel de Stripe).

1. **Producto y precios:** *Product catalog → Add product* "Recepcionista IA".
   Añade **2 precios en USD** y copia el ID de cada uno (`price_…`):
   - **$149, recurrente mensual** (la mensualidad).
   - **$299, pago único** (la instalación). Es opcional: si no lo pones en el `.env`,
     `/pilot` cobra solo la mensualidad y dice que la instalación se factura aparte
     (por ejemplo, 50/50 con *Invoicing*).
2. **Clave:** *Developers → API keys* → copia la *Secret key* (`sk_test_…`).
3. **Webhook:** *Developers → Webhooks → Add endpoint*:
   - URL: `https://tu-dominio.com/billing/webhook`
     (ojo: **no** `/api/stripe/webhook`, ese es para otra cosa)
   - Eventos: `checkout.session.completed`, `customer.subscription.created`,
     `customer.subscription.updated`, `customer.subscription.deleted`
   - Copia el *Signing secret* (`whsec_…`).
4. En el servidor, `nano .env` y rellena:

   ```ini
   NEXUS_STRIPE_KEY=sk_test_...
   NEXUS_STRIPE_WEBHOOK_SECRET=whsec_...
   NEXUS_STRIPE_PRICE_RECEPCION_MENSUAL=price_...      # el de $149 al mes (recurrente)
   NEXUS_STRIPE_PRICE_RECEPCION_INSTALACION=price_...  # el de $299, pago único (opcional)
   NEXUS_PILOTO_CUPOS=3   # piloto: los 3 primeros negocios no pagan la instalación
   ```

5. Recarga: `docker compose up -d --force-recreate nexus`
6. **Prueba de punta a punta:** en `/pilot` pulsa *Empezar*, rellena el formulario y
   paga con la tarjeta de prueba `4242 4242 4242 4242` (cualquier fecha futura y CVC).
   Debes volver a `/pilot/gracias`. En Stripe → *Webhooks* el evento debe salir
   **200**. En `/pilot/metricas` debe aparecer el negocio.

**Pasar a cobro real:** activa tu cuenta de Stripe (datos de negocio y banco), cambia
a *Live mode* y **repite los pasos 1–3** (en modo real los precios, la clave
`sk_live_…` y el webhook son distintos). Actualiza el `.env` y recarga.

## Paso 9 — Da de alta a tu primer cliente (10 min por cliente)

Cuando alguien pague te llega su email. Prepara su JSON copiando un ejemplo
(`docs/negocio_barberia.json`), cámbiale nombre, servicios, precios, FAQ y contraseña,
y **usa el mismo `slug`** que aparece en `/pilot/metricas` (el que se creó al pagar):

```bash
nano ~/cliente1.json
docker compose cp ~/cliente1.json nexus:/app/cliente1.json
docker compose exec nexus python onboarding_recepcion.py --archivo cliente1.json
```

Envíale sus enlaces: el chat `https://tu-dominio.com/r/<slug>` (lo pone en su web,
Instagram o Google Business) y su panel `https://tu-dominio.com/panel/<slug>`.

## Paso 10 *(opcional)* — Reservas con Google Calendar (20 min)

1. En <https://console.cloud.google.com>: crea un proyecto → *APIs & Services* →
   habilita **Google Calendar API** → *Credentials* → *Create credentials* →
   **Service account** → en la cuenta creada, *Keys → Add key → JSON*. Se descarga
   un archivo.
2. Súbelo al servidor desde PowerShell (en tu PC):

   ```powershell
   scp .\ruta\a\la-clave.json root@LA_IP:/root/nexus/secrets/google-sa.json
   ```

3. En el `.env` del servidor: `NEXUS_GOOGLE_SA_FILE=/secrets/google-sa.json` y
   `docker compose up -d --force-recreate nexus`.
4. Por cada cliente con citas: que comparta su Google Calendar con el email de la
   cuenta de servicio (`…@….iam.gserviceaccount.com`) con permiso **"Hacer cambios
   en eventos"**, y añade el bloque `"reservas"` a su JSON (ver
   `docs/negocio_barberia.json`). Vuelve a ejecutar el onboarding.
5. **Prueba primero con tu propio calendario**: pide una cita en `/r/<slug>` y mira
   que aparezca.

## Paso 10b *(opcional)* — Llamada perdida → WhatsApp/SMS (30 min + aprobaciones)

Cuando el cliente llama y el negocio no contesta, le llega un mensaje al instante y
el recepcionista sigue la conversación por WhatsApp.

1. **Twilio:** crea cuenta, compra un **número de EE. UU. con voz y SMS** (código 305/786
   si quieres que parezca local). Copia *Account SID* y *Auth Token* al `.env`:

   ```ini
   NEXUS_TWILIO_ACCOUNT_SID=AC...
   NEXUS_TWILIO_AUTH_TOKEN=...
   ```

2. En el número: *Voice → A call comes in → Webhook (POST)*
   `https://tu-dominio.com/voz/entrante`. Para WhatsApp, *Messaging* →
   `https://tu-dominio.com/wa/webhook`.
3. **Elige cómo llegan las llamadas** (bloque `"llamadas"` del JSON del cliente):
   - **Modo A (recomendado):** el número Twilio pasa a ser el del negocio y pones
     `"reenviar_a"` = su móvil. Si no contesta en 20 s, se le escribe al cliente.
   - **Modo B:** el negocio conserva su número y activa en su operador el *desvío si
     no contesto* hacia el número Twilio (en EE. UU. suele ser `*71` + número; depende
     del operador). Deja `"reenviar_a"` vacío.
4. **Permisos para escribir primero** (aquí está la espera real):
   - **WhatsApp:** registra el número como remitente de WhatsApp en Twilio y crea una
     **plantilla** (*Content Template Builder*) del tipo: *"Hola, te escribimos de
     {{1}}. Vimos tu llamada y no pudimos contestar. ¿En qué te ayudamos?"*. Cuando
     Meta la apruebe, pon su `HX...` en `"wa_template_sid"`. Sin plantilla aprobada,
     WhatsApp no deja escribir primero.
   - **SMS:** en EE. UU. hay que registrar la marca y la campaña **A2P 10DLC** en
     Twilio. Sin ese registro los SMS se bloquean. Puede tardar días o semanas:
     **empiézalo cuanto antes**.
   - Con `"canal": "auto"` se intenta WhatsApp y, si falla, SMS.
5. Prueba llamando desde tu móvil y sin contestar.

## Paso 11 — Copias de seguridad (5 min, no te lo saltes)

Toda la información (negocios, leads, reservas) está en una base SQLite dentro del
volumen de Docker. Copia diaria a las 3:00:

```bash
mkdir -p ~/backups
crontab -e
```

Añade esta línea (todo en una línea):

```
0 3 * * * cd /root/nexus && docker compose exec -T nexus python -c "import sqlite3;sqlite3.connect('/data/nexus.db').backup(sqlite3.connect('/data/backup.db'))" && docker compose cp nexus:/data/backup.db /root/backups/nexus-$(date +\%F).db && find /root/backups -name 'nexus-*.db' -mtime +14 -delete
```

Activa también los *backups/snapshots* automáticos de tu proveedor (unos $1–2/mes).

---

## Actualizar a una versión nueva

```bash
cd ~/nexus && git pull && docker compose up -d --build
```

## Si algo falla

| Síntoma | Causa probable | Qué hacer |
|---|---|---|
| El navegador dice "no seguro" o no carga | El DNS aún no apunta, o Cloudflare en naranja | `nslookup tu-dominio.com`; pon la nube gris; `docker compose logs caddy` |
| `/pilot` redirige a `/login` | Código antiguo (antes del PR #48) | `git pull` y `docker compose up -d --build` |
| "Stripe no configurado" al pagar | Falta `NEXUS_STRIPE_KEY` o un `price_…` | Revisa el `.env` y `--force-recreate nexus` |
| Pago hecho pero el negocio no se activa | Webhook mal (URL o secreto) | Stripe → Webhooks: el evento debe dar 200, no 400 |
| El chat contesta "no disponible" | Negocio inactivo (no ha pagado) | Normal; se activa al pagar |
| Errores de la IA | Clave o saldo de Anthropic | Revisa la clave y el saldo en Anthropic Console |
| Reservas: "sin acceso al calendario" | El dueño no compartió el calendario con la cuenta de servicio | Paso 10.4 |
| Se llena el disco | Imágenes viejas de Docker | `docker system prune -f` |

## Checklist final

- [ ] `https://tu-dominio.com/pilot` carga con candado
- [ ] Pago de prueba con 4242… → vuelve a `/pilot/gracias` y el webhook da 200
- [ ] `NEXUS_REGISTRO=0` y tu cuenta admin creada
- [ ] Límite de gasto puesto en Anthropic Console
- [ ] Copia de seguridad diaria configurada
- [ ] Stripe en modo real con claves, precios y webhook *live*
- [ ] Términos y privacidad (`TERMS.md`, `PRIVACY.md`) revisados y adaptados a tu negocio
