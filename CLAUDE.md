# GMS · Game Management System

Proyecto de portfolio de Darío (junior, buscando su primer trabajo). Nombre completo: **Game Management System
architected for Pipeline Integration of Upcoming Titles**. Plataforma para que cualquier estudio de videojuegos
conecte sus juegos y tenga resuelto: builds, despliegues, configuración en vivo, QA, telemetría y equipo.
Alcance de un proyecto de 6–9 meses, hecho en ~1 mes junto a Claude. Nivel senior: cada decisión se justifica
(ADR en `docs/adr/`) y se prueba.

## Reglas que no se rompen

- **Todo gratis.** Nada con cargos recurrentes ni por uso. **Nunca Oracle Cloud** (mala experiencia previa).
- **Registro abierto** para cualquier estudio.
- **Español** en la interfaz, mensajes de error, textos de la CLI, comentarios, docs y commits.
- **Logos oficiales** de Steam, PlayStation, Switch (en su rojo) y Web (logo de HTML5) en todos los sitios donde
  aparezca una plataforma (`apps/web/src/platforms.ts`, `PlatformLogo`).
- «Rollback» se dice **«Revertir configuración»** en LiveOps.
- **Pantallas asentadas = réplica al 100 %.** La interfaz actual es PROVISIONAL a propósito. En la **fase 6** se
  rehacen las **10 pantallas** exactamente como las imágenes asentadas (ChatGPT/Gemini), con TODAS las ideas
  de las lluvias de ideas y todos los extras. Es la parte más grande del proyecto. **Fuente obligatoria: `docs/pantallas/`** (README, documento maestro con
  la especificación de cada pantalla y la conversación de diseño completa; imágenes en `docs/pantallas/imagenes/`).
- Las simulaciones de los juegos de demo deben ser **deterministas**: paso fijo 1/60, aleatoriedad con
  `shared/rng.ts` y **solo `shared/detmath.ts`** para sin/cos/atan2/hypot (nunca `Math.sin` etc. en `sim.ts`:
  difieren entre navegadores). Si cambia la física, sube `REPLAY_VERSION` y regenera las repeticiones de la demo
  (`GMS_GEN_REPLAYS=1 npx vitest run src/games/shared/demo-replays.gen.test.ts`).
- Sugerir otras IA (Lovable, Gemini…) cuando encajen.
- **Fase 6: cada pantalla se asienta antes de pasar a la siguiente.** Al terminar una pantalla, se le enseña a Darío
  la comparación lado a lado con su imagen asentada y su checklist completa de `docs/fase-6.md`: cada elemento, idea,
  extra y corrección, marcado ✅ o explicado si falta. **No se empieza la siguiente pantalla hasta que Darío escriba
  «ASENTADO».** Si pide cambios, se hacen y se vuelve a enseñar la comparación con la checklist.
- **Fase 6: calidad casi idéntica a la imagen (ADR 0017).** Las escenas de cámara fija (9, 7, 10) son un vídeo de Cycles
  con la capa interactiva encima. Las que giran (1, 2, 3, 5, 6) usan glTF con la luz horneada en Blender, más Three.js
  con bloom, reflejos y emisivos. Scripts en `render/`; Blender 5.3 portable en `C:\herramientas`.
- **Fase 6: en los renders de Blender no va NADA que dependa del estudio** (nombres, assets, personajes, juegos, datos,
  colores de estado). El render es solo el escenario genérico, igual para todos; lo de cada estudio lo pone la web
  encima con sus datos reales (p. ej. el museo: pedestales vacíos y aros neutros en el render; la web coloca en 3D
  los assets reales y tiñe cada aro con su fase). Se comprueba con un estudio nuevo que suba lo suyo.

## Estado (diciembre de 2026)

| Fase | Estado |
| --- | --- |
| 0–2 · Cimientos, núcleo (estudios, juegos, builds, crónica, CLI, web, eventos), demos 3D, SDK, LiveOps con doble llave, modo demo | ✅ |
| 3 · QA: bugs con repetición exacta y nota de voz (Whisper local), `gms reproduce`; telemetría en Go; k6 | ✅ |
| 4 · Despliegues graduales con reversión automática (pruebas estadísticas) | ✅ |
| 4 · Copias de seguridad: pg_dump cifrado con age, comprobadas restaurándolas, retención, réplica Azure opcional (ADR 0010) | ✅ |
| 4 · Trazas distribuidas: OpenTelemetry → Jaeger, de Caddy a cada consulta, también a través de la outbox (ADR 0011) | ✅ |
| 5 · Bloque 1 · Museo de assets: motor glTF-Transform, presupuestos por plataforma, optimización a KTX2/meshopt, CLIP + pgvector, revisión anclada, CLI `gms asset`, pestaña web (ADR 0012) | ✅ |
| 5 · Bloque 2 · Equipo: invitaciones por enlace (sha256, un solo uso), pases de freelance por juegos y fecha aplicados en RLS, matriz de permisos única (`app/permissions.py`), crónica filtrable (ADR 0013) | ✅ |
| 5 · Bloque 3 · Portada provisional en `/` sin sesión (`components/Landing.tsx`, contenido en `landing.ts`); el panel se carga aparte (`StudioApp.tsx`, lazy). **Fase 5 cerrada** | ✅ |
| 6 · Las 10 pantallas idénticas a las imágenes asentadas + tema de Keycloak en estilo GMS y en español. Plan por bloques en `docs/fase-6.md` (decisiones al final); prompts de imágenes en `docs/fase-6-prompts.md`. **La portada (6.3) se hace la penúltima**, justo antes del cierre (6.24) | 🟡 |
| 6.0 · Marco común: `Topbar` (campana de avisos, ajustes, `Avatar` con color de persona), `ScreenHeader` (título de cada pantalla y cambio de pantalla; sin pestañas), barra de comandos con grupos y teclas, atajo «G + letra», datos puros en `shell.ts` | ✅ |
| 6.1 · Personas: fotos de perfil (`app/avatars.py`: claim `picture`, subida, 256 px WebP en `avatars/`, URL con clave aleatoria), `Avatar` con foto en barra, equipo, crónica y museo, «Mi perfil» y «Borrar mi cuenta» (`app/accounts.py` + `delete_account` de Keycloak), equipo de la demo ampliado (migración 0012) | ✅ |
| 6.2 · Acceso: tema de Keycloak GMS en español (`infra/keycloak/themes/gms`, login + correo, ADR 0014), Google/GitHub/Microsoft/Discord/GitLab activados por `GMS_IDP_*` + `sync.sh`, foto por proveedor, cuentas vinculadas en «Mi perfil», recuperar contraseña y confirmar email con Mailpit. Falta que Darío pruebe cada proveedor (`docs/operaciones/proveedores-de-acceso.md`) | 🟡 |
| 6.4 · Pantalla 9 · A (Personas y Accesos): motor de escenas 3D (`scene/engine.ts`) y Vista 2D, edificio con una planta por zona de la matriz (`ZONES`), simulador, guardián de producción (despliegues a prod con doble llave, estado `awaiting`), pase de freelance, kit de bienvenida, limpieza de permisos (`permission_uses`), presencia voluntaria, salida segura (`assets.owner_id`), invitar por email, almacenamiento y conexiones reales (ADR 0015) | ✅ |
| 6.5 · Pantalla 9 · B (Auditoría, Infraestructura y Simulacro): simulacro de cuenta comprometida (`app/oversight.py`, solo lee), recibos de aprobación atados al sha256, desviaciones frente a los accesos acordados (`access_agreements`), conservación de builds (`retention_rules`, estado `purged`), sello de la crónica (ADR 0016) | ✅ |
| 6.4b · Edificio de la pantalla 9 renderizado en Blender (ADR 0017): `render/edificio/` (escena, capas, publicar), personas de Mixamo (`render/comun/personas.py`), web `BuildingScene.tsx` + `scene/edificio.ts` (puro) + `scene/edificioGl.ts` (WebGL2). Render genérico: nombre del estudio, letreros y equipo real los pone la web. Vídeos en la Release `escenas-v1` (`sh scripts/escenas.sh`). Asentado por Darío el 7 dic 2026 | ✅ |
| 6.6 + 6.7 · Pantalla 7 (Assets y revisiones, ADR 0018): sala de Cycles genérica (`render/museo/`, pedestales laterales vacíos) y assets REALES en 3D encima (`components/museo/`, `scene/museoEscena.ts`, lógica pura en `museo.ts`): comparar versiones (silueta/deslizador), objetivos medibles («Hoja +21 % ✓»), cadena de entrega con responsable, dependencias y prioridad (`unblocks`), conjuntos, optimización con opciones, densidad, rayos X; tipos animación/textura/UI/audio; migración 0015. Falta que Darío lo asiente | 🟡 |
| 7 (a decidir) · Listo para producción: SDK Unity/Godot/Unreal, subida por partes, alojamiento serio, revisión de seguridad | ⚪ |

## Arquitectura

- `services/api` — **Python FastAPI**, SQLAlchemy 2 async + asyncpg, Alembic (`migrations/versions/000N_*.py`).
  PostgreSQL 17 con **Row Level Security**: la API usa el rol `gms_app` y fija `app.user_id`/`app.studio_id`
  por transacción; las tareas de sistema usan el propietario. Crónica (auditoría) encadenada con hashes;
  eventos con **outbox** → Redis Streams `gms:events` → SSE a la web.
  **Permisos**: `require("clave")` de `app/permissions.py` (la misma tabla que sirve `GET /v1/permissions` a la web);
  no listas de roles sueltas. Cada estudio de `GET /v1/studios` trae `permissions` (las claves que tienes ahí, ya con
  el límite de los pases) y la web pregunta con `can(studio, "clave")` (`apps/web/src/permissions.ts`): nunca
  `studio.role === …`. Lo que no puedes hacer no se enseña (botón oculto o mensaje claro), en vez de chocar con un 403. RLS: `gms_access()` (membresía activa y no caducada si hay `app.user_id`) y
  `gms_games()` (juegos del pase) dentro de cada política, siempre como `(SELECT …)` para que sean InitPlan.
  Tareas de fondo en el `lifespan` de `app/main.py`: publicador de eventos, demo, controlador de despliegues.
- **Trazas** (`app/tracing.py`, `services/ingest/internal/tracing`): Caddy abre la traza (`tracing` en el Caddyfile) y
  decide el muestreo (`GMS_TRACE_RATIO`); API, ingesta y worker de IA la continúan con `traceparent`. El muestreador
  `SkipOrphanClients` descarta consultas sueltas de las tareas de fondo: una tarea nueva que quiera verse en Jaeger
  abre su tramo raíz (`tracing.tracer.start_as_current_span`). La outbox guarda el `traceparent` (migración 0009) y el
  publicador cuelga de él. La API devuelve `X-Trace-Id` (solo si la traza se guarda). Jaeger v2 guarda en memoria.
- `services/api/app/workers/` — worker de IA (imagen `Dockerfile.ai`): `transcribe.py` (faster-whisper `small`, cola
  `bug_reports`) y `assets.py` (cola `asset_versions` en `pending`); ambas con `FOR UPDATE SKIP LOCKED`. `clip.py`: CLIP
  local (`clip-ViT-B-32` imagen + `clip-ViT-B-32-multilingual-v1` texto), compartido con la búsqueda de la API.
- `services/worker-assets` — **Node** + glTF-Transform + meshoptimizer + sharp + KTX-Software + FBX2glTF. Servicio HTTP
  interno sin estado (no toca la base): ficha técnica, validador Khronos, comprobaciones, miniatura (rasterizador por
  software), variantes por plataforma en rojo con LOD1/2. Presupuestos y semáforo en `services/api/app/assets.py`.
  Museo de la demo en `services/api/app/demo_assets.py` (créditos de cada modelo); los GLB grandes están en la
  Release `assets-demo-v1` (`scripts/assets-demo.sh` los baja y comprueba).
- `services/ingest` — **Go**: `POST /ingest/v1/events` → Redis Stream `gms:telemetry` → agregador por
  juego/entorno/minuto y por versión (`gms:tm:`, `gms:tp:` HyperLogLog, `gms:tv:`, `gms:tvp:`).
- `services/backup` — **Go**: copias nocturnas (03:30 Madrid) de `gms` y `keycloak` con el rol `gms_backup`
  (migración 0008), cifradas con age → bucket `gms-copias` de RustFS; cada copia se restaura en una base temporal y
  se compara (filas + cabezas de la crónica). `gms-backup list|run|verify|restore|keygen`. Manual de desastre en
  `docs/operaciones/copias-de-seguridad.md`.
- `cli` — **Go** (cobra). `go install ./cmd/gms`. Comandos: login, init, build push/list, bugs, reproduce,
  deploy, rollout, rollback, asset push/list/search/pull.
- `apps/web` — React 19 + Vite + react-router 7 + oidc-client-ts + Three.js. `App.tsx` solo enruta (portada, `/invitacion`,
  `/callback`, `/play`); el panel con sesión está en `StudioApp.tsx` y se descarga en diferido: la portada no debe
  importar nada del panel ni Three.js (lo comprueba la lista de scripts en Playwright). Demos en `src/games/`
  (carreras y mazmorra). Museo (pantalla 7): `components/museo/MuseumScreen.tsx` + `MuseumStage.tsx`; la ficha técnica
  completa sigue en `AssetDetailView.tsx` con el visor `AssetViewer.tsx`
  (meshopt + KTX2; el transcodificador de Basis lo sirve en `/basis/` un plugin de `vite.config.ts`). SDK `sdk/js` (`@gms/sdk`): config con ETag, `track()`, `release()`.
- `infra/` — docker-compose: postgres (`pgvector/pgvector:pg17-trixie`), redis, storage (**RustFS**, compatible S3; MinIO ya no está en Docker
  Hub), keycloak (`/auth`, realm `gms`), api, ingest, worker-ai, worker-assets, backup, jaeger (`127.0.0.1:16686`), mail (Mailpit, `127.0.0.1:8025`), web, caddy
  (`127.0.0.1:8090`), k6 (perfil
  `load`), cloudflared (perfil `tunnel`, aún sin dominio).
- Identidad: Keycloak; clientes `gms-web` (PKCE) y `gms-cli` (device flow). Tema propio `gms` (login y email), montado
  desde `infra/keycloak/themes/gms`: sin caché en `start-dev`, se ve al recargar. Textos en `messages_es.properties`
  (todas las claves; `python3 infra/keycloak/comprobar_tema.py --jar <keycloak-themes.jar>`). Correo: Mailpit
  (`mail`, bandeja en http://localhost:8025). Proveedores sociales: `GMS_IDP_*` en `infra/.env` + `sync.sh`. Modo demo: token propio RS256 de la
  API (clave en memoria; al reiniciar la API la web pide un pase nuevo sola).

## Cómo trabajar

- Repo en `C:\gmd-proyecto\gms` (Windows 11, Docker Desktop con WSL2). Puerto **8090** (el 8080 lo reserva
  Windows). Web: http://localhost:8090 · API: /api/docs · Jaeger: http://localhost:16686 (servicios `gms-caddy`, `gms-api`,
  `gms-ingest`, `gms-worker-ai`; API de consulta en `/api/v3/…`)
- Levantar/reconstruir: `cd infra && docker compose up -d --build` (o solo los servicios tocados).
  Si Caddy sirve una config vieja: `docker compose restart caddy`. Logs: `docker compose logs api --tail 50`.
- Tests (todo debe pasar antes de entregar):
  - API: `cd services/api && pytest -q` (necesita PostgreSQL de pruebas y, para algunos, `GMS_TEST_REDIS`).
    `ruff check . && ruff format --check .` (línea 120).
  - Go: `cd services/ingest && go vet ./... && go test ./...` · `cd cli && go vet ./... && go test ./...`
  - Copias: `cd services/backup && go vet ./... && go test ./...`. El test de punta a punta necesita
    `GMS_TEST_PG_ADMIN` (superusuario de un PostgreSQL 17 desechable) y pg_dump 17 en el PATH: en Windows se pasa en
    un contenedor `golang:1.26-alpine` con `apk add postgresql17-client`.
  - En este PC no hay Python ni PostgreSQL de pruebas instalados: los tests de la API se pasan en un contenedor
    `python:3.12` junto a `postgres:17` y `redis:7-alpine` desechables en una red de Docker.
  - Web: `cd apps/web && npx tsc --noEmit -p . && npx vitest run && npm run build`. En este PC no hay Node: se pasa
    en un contenedor `node:22` copiando `apps/web` (sin `node_modules`) y `sdk/` a `/repo` y haciendo `npm ci`.
- **Verificar de verdad**, no solo con tests: abrir la web, probar el flujo en la demo
  («Probar la demo · sin registro», estudio «Estudio Cronos (demo)», juegos `circuito-cronos` y `cripta-cronos`).
  La demo se restablece cada noche a las 04:00 (Madrid) y al arrancar si su contenido cambió.
- Commits en español, un commit por bloque terminado («Fase N: …»). No subir nunca `infra/.env`.
- CI en GitHub Actions (`.github/workflows/ci.yml`): api, ingest, backup, cli, web, compose.

## Lecciones aprendidas (no repetir)

- Escenas de Blender: todo lo propio de un estudio (nombre, letreros, personas reales) va **encima, en la web**; el render
  es el mismo para todos. Lecciones de Blender (holdout que no se hereda, AgX, memoria de Mixamo…) en `render/README.md`.
- Sin Python ni Pillow en este PC para imágenes: Blender (`-b --factory-startup -P script.py`) con numpy sirve para
  recortar y comparar; ffmpeg va en Docker (`linuxserver/ffmpeg`: SVT-AV1, x264, libwebp).
- Fase 6: las clases CSS nuevas del marco llevan el prefijo `shell-` (`.screen-card`, `.screen-head` y `.screen-icon` ya los usa la portada y chocaron). Antes de crear una clase, `grep` en `styles.css`.
- Comprobación visual de cada bloque: Playwright a 1440×810 con la imagen asentada al lado; las capturas van a `capturas/<bloque>/` (fuera de git).
- Para iniciar sesión con Keycloak desde Playwright en Docker, entra por `http://localhost:8090` (la regla del resolver lo
  lleva al anfitrión): `localhost` es un origen seguro y coincide con las `redirectUris`. Por `host.docker.internal` no
  hay `crypto.subtle` y no se puede hacer PKCE. `prompt=create` no abre el registro en Keycloak 26.0: hay que pulsar «Regístrate».
- Ajustes del realm que ya existe (el JSON solo se importa la primera vez): `infra/keycloak/clients/sync.sh`. Desde Git
  Bash: `MSYS_NO_PATHCONV=1 docker compose exec keycloak sh /opt/keycloak/data/clients/sync.sh`.
- kcadm: una clave de config con punto (`user.attribute`) se escribe `-s 'config."user.attribute"=x'`; sin comillas la
  toma como objeto anidado («Cannot parse the JSON»).
- Tema de Keycloak: el CSS genérico de botones va dentro de `:where()`; si no, gana a `.gms-button-primary`.
- Playwright no intercepta (`page.route`) los saltos de una redirección: para ver a dónde manda Keycloak, `page.on("request")`.
- Python con versiones exactas: `services/api/requirements.lock` (API y tests) y `requirements-ai.lock` (Whisper y
  CLIP; torch va fijado en `Dockerfile.ai`). Instalar siempre con `pip install -c requirements.lock …` (lo hacen los
  Dockerfiles y la CI). Para actualizar: instalar sin `-c` en un `python:3.12` limpio, pasar ruff y pytest, y volcar
  `pip freeze`. Node (`package-lock.json` + `npm ci`) y Go (`go.sum`) ya iban fijados.
- FastAPI 0.16x trae telemetría OpenTelemetry nativa, activa por defecto: duplica nuestros tramos y con
  OpenTelemetry 1.46 falla en cada petición (`get_logger() takes 1 positional argument`). Va apagada en `main.py`
  (`telemetry={…: False}`); las trazas las pone `opentelemetry-instrumentation-fastapi`.
- Una tabla nueva con `studio_id` va también en `TABLES` de `app/studio_data.py` (si no, borrar el estudio choca con
  su clave foránea).
- Zonas del edificio y permisos: la web no repite la lógica. `apps/web/src/fixtures/permissions.json` lo genera la API
  (`GMS_WRITE_FIXTURE=1 pytest tests/test_access.py -k fixture`); pytest falla si no está al día y vitest comprueba
  que la web calcula lo mismo y conoce las mismas claves (`PERMISSIONS` en `permissions.ts`).
- Cualquier app FastAPI nueva (también la del worker de IA) lleva la telemetría nativa apagada: con ella cada ruta da 500.
- Three.js en Chromium sin GPU (Playwright en Docker) dibuja a segundos por fotograma: el motor deja de girar solo y
  las capturas salen; para comprobar el diseño sin esperas, `reducedMotion: "reduce"`.
- Borrar un estudio entero: `app/studio_data.py` (con la sesión del propietario; lo usan la demo y «Borrar mi cuenta»).
- En la barra de pestañas de la pantalla 9 solo van los `role="tab"` dentro del `tablist`: un botón más (el del
  simulacro) va fuera, o axe da `aria-required-children`. Las columnas que hacen scroll llevan `tabIndex={0}`.
- `.shell-team-tabs button.active` gana a una clase suelta: los botones especiales de esa barra se escriben con
  `.shell-team-tabs .clase` para ganar en especificidad.

- El violeta de marca (#8b7bff) con texto blanco da 3,3:1 (no llega a AA): en la portada los botones principales usan
  #6a58f0 (4,9:1). Comprobar con axe (`@axe-core/playwright`, requiere `browser.newContext()`).
- Un módulo que se prueba con vitest no puede importar `auth.ts`/`api.ts` (tocan `window`): datos y funciones puras en
  archivos aparte (`assets.ts`, `team.ts`, `landing.ts`) y las llamadas en `*Api.ts`.

- `col = ANY((SELECT f()))` con una función que devuelve `uuid[]` falla («uuid = uuid[]»): hace falta `::uuid[]`.
- Quien sale del estudio o es quitado: escribe antes la crónica y luego borra la membresía (si no, RLS ya no deja
  leer la entrada anterior para encadenar el hash).
- `/:estudio/equipo` es una ruta de la web: el slug de juego «equipo» está reservado.

- Un decorador mal colocado en `main.py` tumbó la API: el test `test_api_starts_with_the_rollout_controller_enabled`
  arranca la API con todas las tareas de fondo; mantenerlo.
- Tras un `IntegrityError` en un flush, los objetos de SQLAlchemy caducan: guarda en variables lo que necesites antes.
- `faster-whisper` 1.2 necesita `av<16`.
- redis-py 8 trae un timeout de lectura de 5 s por defecto: todo `XREAD`/`BLPOP` bloqueante necesita `socket_timeout`
  mayor que la espera.
- Las imágenes `minio/minio` y `minio/mc` ya no están en Docker Hub: para mirar RustFS usa boto3 desde el contenedor
  de la API o la consola en :9001.
- Exportar trazas en lotes grandes congela la API: la serialización protobuf retiene el GIL (p99 de 5 a 21 ms con
  512 tramos). Lote por defecto 64 (`OTEL_BSP_MAX_EXPORT_BATCH_SIZE`). Medir con 1000 peticiones directas a `api:8000`.
- Jaeger v2 no tiene `/api/services`: su API es `/api/v3/services`, `/api/v3/traces/<id>`, `/api/v3/traces?query.…`.
- El controlador de despliegues usa pruebas estadísticas (z = 3,0); medir cambios con
  `services/api/scripts/simulate_rollouts.py`.
- pgvector: la imagen debe ser `-trixie` (la bookworm trae otra glibc y descuadra la colación: `REINDEX` si se cambia).
  La extensión vive también en `template1` y la comprobación de copias restaura con `--no-comments` (`gms_backup` no
  puede crear extensiones).
- CLIP: comparar texto con texto no sirve (0,86–0,97 para todo) y el multilingüe no capta «cofre» ni «tonel»: la
  búsqueda es imagen + 0,15 × palabras coincidentes. Duplicado desde 0,98 (piezas del mismo pack dan 0,95–0,97).
- Simplificar: por pieza, no el modelo entero (las aristas duras lo bloquean); las piezas tercas pierden costuras y,
  si aun así no bajan, `simplifySloppy` con aviso. Primitivas vacías fuera (rompen el codificador meshopt).
- La historia sembrada de la demo no puede quedar en el futuro: el reloj de la siembra cuenta archivos y revisiones.
- Para ver la web en un Chromium headless (Playwright en Docker): `host.docker.internal:8090`, con
  `--unsafely-treat-insecure-origin-as-secure` (si no, no hay `crypto.subtle`) y `--host-resolver-rules=MAP localhost
  host.docker.internal` (las URL firmadas de RustFS apuntan a `localhost:9000`).
