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
  de las lluvias de ideas y todos los extras. Es la parte más grande del proyecto. Pídele a Darío las imágenes.
- Las simulaciones de los juegos de demo deben ser **deterministas**: paso fijo 1/60, aleatoriedad con
  `shared/rng.ts` y **solo `shared/detmath.ts`** para sin/cos/atan2/hypot (nunca `Math.sin` etc. en `sim.ts`:
  difieren entre navegadores). Si cambia la física, sube `REPLAY_VERSION` y regenera las repeticiones de la demo
  (`GMS_GEN_REPLAYS=1 npx vitest run src/games/shared/demo-replays.gen.test.ts`).
- Sugerir otras IA (Lovable, Gemini…) cuando encajen.

## Estado (diciembre de 2026)

| Fase | Estado |
| --- | --- |
| 0–2 · Cimientos, núcleo (estudios, juegos, builds, crónica, CLI, web, eventos), demos 3D, SDK, LiveOps con doble llave, modo demo | ✅ |
| 3 · QA: bugs con repetición exacta y nota de voz (Whisper local), `gms reproduce`; telemetría en Go; k6 | ✅ |
| 4 · Despliegues graduales con reversión automática (pruebas estadísticas) | ✅ |
| 4 · Copias de seguridad: pg_dump cifrado con age, comprobadas restaurándolas, retención, réplica Azure opcional (ADR 0010) | ✅ |
| 4 · Trazas distribuidas: OpenTelemetry → Jaeger, de Caddy a cada consulta, también a través de la outbox (ADR 0011) | ✅ |
| 5 · Assets (glTF-Transform, CLIP, presupuesto por plataforma), equipo/invitaciones/permisos, portada (landing) | ⚪ |
| 6 · Las 10 pantallas idénticas a las imágenes asentadas + tema de Keycloak en estilo GMS y en español | ⚪ |
| 7 (a decidir) · Listo para producción: SDK Unity/Godot/Unreal, subida por partes, alojamiento serio, revisión de seguridad | ⚪ |

## Arquitectura

- `services/api` — **Python FastAPI**, SQLAlchemy 2 async + asyncpg, Alembic (`migrations/versions/000N_*.py`).
  PostgreSQL 17 con **Row Level Security**: la API usa el rol `gms_app` y fija `app.user_id`/`app.studio_id`
  por transacción; las tareas de sistema usan el propietario. Crónica (auditoría) encadenada con hashes;
  eventos con **outbox** → Redis Streams `gms:events` → SSE a la web.
  Tareas de fondo en el `lifespan` de `app/main.py`: publicador de eventos, demo, controlador de despliegues.
- **Trazas** (`app/tracing.py`, `services/ingest/internal/tracing`): Caddy abre la traza (`tracing` en el Caddyfile) y
  decide el muestreo (`GMS_TRACE_RATIO`); API, ingesta y worker de IA la continúan con `traceparent`. El muestreador
  `SkipOrphanClients` descarta consultas sueltas de las tareas de fondo: una tarea nueva que quiera verse en Jaeger
  abre su tramo raíz (`tracing.tracer.start_as_current_span`). La outbox guarda el `traceparent` (migración 0009) y el
  publicador cuelga de él. La API devuelve `X-Trace-Id` (solo si la traza se guarda). Jaeger v2 guarda en memoria.
- `services/api/app/workers/transcribe.py` — worker de IA (imagen `Dockerfile.ai`, faster-whisper `small`).
  La cola es la tabla `bug_reports` con `FOR UPDATE SKIP LOCKED`.
- `services/ingest` — **Go**: `POST /ingest/v1/events` → Redis Stream `gms:telemetry` → agregador por
  juego/entorno/minuto y por versión (`gms:tm:`, `gms:tp:` HyperLogLog, `gms:tv:`, `gms:tvp:`).
- `services/backup` — **Go**: copias nocturnas (03:30 Madrid) de `gms` y `keycloak` con el rol `gms_backup`
  (migración 0008), cifradas con age → bucket `gms-copias` de RustFS; cada copia se restaura en una base temporal y
  se compara (filas + cabezas de la crónica). `gms-backup list|run|verify|restore|keygen`. Manual de desastre en
  `docs/operaciones/copias-de-seguridad.md`.
- `cli` — **Go** (cobra). `go install ./cmd/gms`. Comandos: login, init, build push/list, bugs, reproduce,
  deploy, rollout, rollback.
- `apps/web` — React 19 + Vite + react-router 7 + oidc-client-ts + Three.js. Demos en `src/games/`
  (carreras y mazmorra). SDK `sdk/js` (`@gms/sdk`): config con ETag, `track()`, `release()`.
- `infra/` — docker-compose: postgres, redis, storage (**RustFS**, compatible S3; MinIO ya no está en Docker
  Hub), keycloak (`/auth`, realm `gms`), api, ingest, worker-ai, backup, jaeger (`127.0.0.1:16686`), web, caddy
  (`127.0.0.1:8090`), k6 (perfil
  `load`), cloudflared (perfil `tunnel`, aún sin dominio).
- Identidad: Keycloak; clientes `gms-web` (PKCE) y `gms-cli` (device flow). Modo demo: token propio RS256 de la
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
