<div align="center">

# GMS · Game Management System
### *architected for Pipeline Integration of Upcoming Titles*

**Del primer commit al jugador.**
La plataforma que conecta la producción de un estudio de videojuegos (builds, QA, assets) con el juego en vivo (LiveOps, telemetría, jugadores).

![Steam](https://img.shields.io/badge/Steam-000000?style=for-the-badge&logo=steam&logoColor=white)
![PlayStation](https://img.shields.io/badge/PlayStation-0070D1?style=for-the-badge&logo=playstation&logoColor=white)
![Nintendo Switch](https://img.shields.io/badge/Nintendo_Switch-E60012?style=for-the-badge&logo=nintendoswitch&logoColor=white)
![Web](https://img.shields.io/badge/Web-8B7BFF?style=for-the-badge&logo=googlechrome&logoColor=white)

![Python](https://img.shields.io/badge/Python-FastAPI-3776AB?logo=python&logoColor=white)
![Go](https://img.shields.io/badge/Go-00ADD8?logo=go&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis_Streams-DC382D?logo=redis&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-2496ED?logo=docker&logoColor=white)
![Cloudflare](https://img.shields.io/badge/Cloudflare-F38020?logo=cloudflare&logoColor=white)

</div>

---

## ¿Qué es GMS?

Cada vez que un estudio empieza un juego nuevo, vuelve a montar lo mismo: dónde se guardan las builds, cómo se prueban, cómo se despliegan en cada plataforma, cómo se cambian valores del juego en vivo y cómo se sabe qué está pasando con los jugadores.

**GMS es el plano de control que lo resuelve una vez para todos los juegos.** Un juego nuevo se conecta con un comando (`gms init`) y desde ese momento tiene versiones, despliegues, datos y servidores ya resueltos.

## Lo que hace

| Pantalla | Qué resuelve |
| --- | --- |
| 🗺️ **Mapa del estudio** | Todos los juegos como un terreno 3D vivo. Una grieta es un error; la IA rastrea su causa hasta el commit exacto |
| ⚛️ **Pipeline de builds** | Cada paso es un reactor: se calienta si va lento, se agrieta si falla, y un detective de errores explica por qué |
| 🎛️ **LiveOps** | Cambia valores del juego en vivo y ve el efecto al instante en un holograma; doble llave, interruptor de emergencia y duelos A/B |
| ⏪ **Time-Travel QA** | Congela el instante exacto de un bug y lo reproduce en tu PC con `gms reproduce`, fotograma a fotograma |
| 🌊 **Despliegues** | Un delta de versiones por plataforma, con canary, rollback automático y dique de certificación para consolas |
| 🌃 **Telemetría** | Una ciudad viva donde cada ventana es un jugador; pruebas de carga de 10.000 jugadores simulados |
| 🏛️ **Assets** | Un museo nocturno para revisar modelos 3D con presupuesto por plataforma y optimización automática |
| 📐 **Conectar un juego** | Un plano que se dibuja mientras GMS crea toda la infraestructura del juego |
| 🏢 **Equipo** | Permisos, pases de freelance con caducidad y una crónica de auditoría encadenada con hashes |

## Arquitectura

```mermaid
flowchart LR
    subgraph Cloudflare
        WEB[Web · React + Three.js]
        EDGE[Edge Workers<br/>caché de LiveOps]
    end
    subgraph PC["Servidor propio · Docker"]
        CADDY[Caddy]
        API[API · Python FastAPI]
        INGEST[Ingesta · Go]
        WORKERS[Workers<br/>IA · assets · canary]
        PG[(PostgreSQL)]
        REDIS[(Redis Streams)]
        S3[(Almacenamiento S3)]
        KC[Keycloak]
        BACKUP[Copias · Go<br/>pg_dump + age]
        JAEGER[Jaeger<br/>trazas]
    end
    AZ[(Azure Blob<br/>réplica opcional)]
    GAME[Juego + SDK] --> EDGE
    WEB --> EDGE
    EDGE -- Cloudflare Tunnel --> CADDY
    CADDY --> API & INGEST & KC
    API --> PG & REDIS & S3
    INGEST --> REDIS
    BACKUP --> PG & S3
    BACKUP -. réplica cifrada .-> AZ
    REDIS --> WORKERS
    CADDY & API & INGEST & WORKERS -. OpenTelemetry .-> JAEGER
    CLI[CLI gms · Go] --> API
```

- **Multi-estudio real:** cada estudio está aislado a nivel de base de datos con Row Level Security.
- **Orientado a eventos:** cada acción se guarda junto a su evento en la misma transacción (*outbox*); un publicador los lleva a Redis Streams y la web los recibe al instante por Server-Sent Events.
- **Resiliente:** si el servidor cae, los juegos siguen funcionando con la última configuración cacheada en el borde.
- **Copias que se restauran:** cada noche se copian las bases cifradas con age, y cada copia se restaura en una base temporal y se compara con el original antes de darla por buena.
- **Trazas de punta a punta:** cada petición se sigue en Jaeger desde Caddy hasta cada consulta a PostgreSQL, Redis y S3, también cuando salta de proceso (el evento que publica la outbox segundos después, o la nota de voz que transcribe el worker de IA). Cada respuesta de la API trae `X-Trace-Id`.
- **Coste cero:** todo corre en hardware propio y en capas gratuitas sin posibilidad de cobro.

Las decisiones de diseño están documentadas en [`docs/adr`](docs/adr).

## Estado

| Fase | Estado |
| --- | --- |
| 0 · Cimientos | ✅ Hecha |
| 1 · Núcleo: estudios, juegos, builds, crónica, CLI, web, eventos en tiempo real | ✅ Hecha |
| 2 · Demo viva: carreras y mazmorra 3D, SDK, LiveOps con doble llave, modo demo sin registro | ✅ Hecha |
| 3 · QA y telemetría: bugs con repetición exacta y nota de voz (Whisper), `gms reproduce`, matemáticas deterministas, telemetría en Go y prueba de carga | ✅ Hecha |
| 4 · Despliegues graduales con reversión automática, copias de seguridad cifradas y comprobadas, trazas distribuidas (OpenTelemetry + Jaeger) | ✅ Hecha |
| 5 · Museo de assets: presupuesto por plataforma, optimización automática, búsqueda con IA, revisión anclada | ✅ Hecha |
| 5 · Equipo: invitaciones por enlace, pases de freelance con caducidad (también en RLS), matriz de permisos, crónica filtrable | ✅ Hecha |
| 5 · Portada provisional: qué es GMS, las 10 pantallas, el viaje de una build y la arquitectura, sin Three.js y accesible (axe sin fallos) | ✅ Hecha |
| 6 · Las 10 pantallas idénticas a los diseños asentados, con todas sus ideas y extras | ⚪ Pendiente |

## Probar sin registrarse

En la portada, **«Probar la demo · sin registro»** abre *Estudio Cronos (demo)*: dos juegos (carreras y mazmorra), builds de un equipo ficticio, historial de LiveOps y una propuesta pendiente de doble llave que puedes aprobar tú. Si propones un cambio arriesgado, Lucía (la productora ficticia) lo aprueba en segundos. Todo se restablece cada noche a las 4:00.

## Arrancar en local

Requisitos: [Docker Desktop](https://www.docker.com/products/docker-desktop/).

```bash
git clone https://github.com/dp2005dario/GMS.git
cd gms/infra
cp .env.example .env      # cambia las contraseñas
docker compose run --rm --no-deps backup keygen   # claves de las copias: pégalas en .env
docker compose up -d --build
# Cuando Keycloak termine de arrancar (un minuto): «Borrar mi cuenta» y el enlace de vuelta a GMS
docker compose exec keycloak sh /opt/keycloak/data/clients/sync.sh
```

| Servicio | URL |
| --- | --- |
| **Web de GMS** | http://localhost:8090 |
| Estado de la API | http://localhost:8090/api/health |
| Documentación de la API | http://localhost:8090/api/docs |
| Keycloak | http://localhost:8090/auth |
| Consola de almacenamiento | http://localhost:9001 |

## Demo viva: LiveOps

1. En la web, abre un juego → pestaña **LiveOps** → elige una demo:
   - **Carreras · Circuito Cronos**: coches 3D, rivales con IA, derrapes, turbo y ciudad neón.
   - **Mazmorra · Cripta Cronos**: un caballero contra oleadas de esqueletos y el Rey Esqueleto.
2. A la izquierda corre la demo (Three.js), un juego real conectado con el SDK de GMS.
3. Mueve un dial y pulsa «Aplicar»: el juego cambia en uno o dos segundos.
4. Fuera del corredor seguro, o en parámetros críticos, el cambio necesita **una segunda persona** (doble llave).
5. «Revertir configuración» vuelve a la versión anterior al instante.

Las demos son **deterministas** (paso de física fijo y semilla): la misma semilla, configuración y entradas producen exactamente la misma partida.

### Reportar un bug y revivirlo

1. Dentro del juego, pulsa **Reportar bug** (o **F8**). En ese instante se guarda la **repetición exacta** de los últimos ~60 s (estado inicial, entrada del jugador en cada fotograma y cada cambio de LiveOps) y una captura.
2. El estudio lo ve al momento en la pestaña **QA**, con aviso en tiempo real.
3. El visor reproduce la partida fotograma a fotograma (pausa, ← →, 0,25×–4×, línea de tiempo) y al final compara la **huella del estado**: si coincide, lo que ves es bit a bit lo que vio el jugador.
4. Desde la terminal: `gms bugs` y `gms reproduce 12`.
5. El jugador puede **contarlo con su voz** (hasta 60 s). Un worker de IA lo transcribe con **Whisper en local**: la voz no sale del servidor.

No se graba vídeo: una repetición de un minuto ocupa unos pocos KB comprimida. Para que sea idéntica en cualquier navegador, la física usa **matemáticas deterministas** propias (ver ADR 0006).

### Despliegues graduales

En la pestaña **Despliegues** se lanza una build a un % de jugadores (5 → 25 → 50 → 100 %). GMS compara en directo la versión nueva con la estable (errores por jugador y FPS) y **la revierte sola si va peor**. En la demo hay una build preparada para fallar (v0.4.0): lánzala y mira cómo GMS la retira en un par de minutos.

```ts
const info = await gms.release("web");   // qué versión le toca a este jugador (y etiqueta la telemetría)
```

### Telemetría y prueba de carga

Los juegos envían eventos con el SDK (`gms.track("death", oleada)`); el servicio **gms-ingest (Go)** los recibe y los agrega por minuto en Redis. La pestaña **Telemetría** muestra jugadores, eventos y FPS en directo. En la demo hay jugadores simulados para que nunca esté vacía.

```bash
cd infra
# 2.000 jugadores durante 3 minutos (crea antes una clave en LiveOps → Claves)
docker compose --profile load run --rm k6 run /scripts/telemetria.js -e GMS_KEY=gms_prod_… -e PLAYERS=2000
```

```ts
import { GMS } from "@gms/sdk";
const gms = new GMS({ key: "gms_prod_…" });
gms.onChange((values) => aplicar(values));
await gms.start();
```

### Museo de assets

En la pestaña **Assets** están los modelos 3D del estudio. Cada uno lleva un semáforo por plataforma (Steam, PlayStation, Switch y web) frente al presupuesto de su tipo, con el motivo de cada rojo. Al subir un modelo, el **worker-assets (Node + glTF-Transform)** hace varias cosas:

- lo valida con el validador oficial de Khronos;
- saca su ficha técnica y su miniatura;
- para cada plataforma que se pasa, crea una **versión optimizada**: geometría simplificada pieza a pieza, texturas KTX2, LOD1/LOD2 y compresión meshopt.

La ficha enseña el antes y el después. En la demo, el jefe *Thornwarden* pasa de 979.305 triángulos (66,9 MB) a 13.117 en Switch (1,7 MB).

- **Búsqueda en lenguaje natural** con CLIP en local («cofre del tesoro dorado») y aviso de **posibles duplicados**.
- **Visor 3D** con el original o cada variante, sus LOD, vista de alambre y animaciones.
- **Versiones con diferencias** («+33 huesos, animaciones nuevas: Attack, Idle…») y **revisión** con comentarios anclados a un ángulo de cámara y a un fotograma: «Ver desde aquí» vuelve justo a ese punto.
- Autor, licencia y fuente de cada modelo, a la vista.

```bash
gms asset push capitan.glb --kind character --tags soldado,tercios --note "Con esqueleto y 5 animaciones"
gms asset list --red switch            # lo que aún no cabe en Switch
gms asset search "cofre del tesoro dorado"
gms asset pull thornwarden --platform switch   # la variante optimizada para Switch
```

Por qué está hecho así: [`docs/adr/0012-museo-de-assets.md`](docs/adr/0012-museo-de-assets.md).

### Equipo, invitaciones y pases de freelance

En **Equipo** (icono de personas, abajo en la barra lateral, o `/<estudio>/equipo`):

- **Invitar** crea un enlace de un solo uso con rol y caducidad. Se manda por donde se quiera; quien no tenga cuenta
  la crea al abrirlo y entra directamente. El secreto va en el fragmento (`#t=…`) y GMS solo guarda su SHA-256.
- Un **pase de freelance** limita el acceso a algunos juegos y hasta una fecha. Al llegar, el acceso se pierde solo:
  lo comprueba la API y, además, PostgreSQL con Row Level Security.
- **Permisos** enseña la matriz que aplica la API, sacada de la misma tabla (`services/api/app/permissions.py`).
- **Crónica**: quién hizo qué, filtrable, con la verificación de la cadena de hashes.

En la demo hay un pase activo (Iván, solo Cripta Cronos) y uno caducado (Paula). Por qué está hecho así:
[`docs/adr/0013-equipo-invitaciones-y-pases.md`](docs/adr/0013-equipo-invitaciones-y-pases.md).

### Copias de seguridad

El servicio **gms-backup (Go)** copia cada noche las bases `gms` y `keycloak` con `pg_dump`. Las cifra con [age](https://age-encryption.org), las guarda en RustFS y, si se configura, también en Azure. Antes de darla por buena, **restaura cada copia** en una base temporal y comprueba que cada tabla tiene las mismas filas y que cada crónica termina en el mismo hash. Retención: 7 días, 4 semanas y 6 meses.

```bash
docker compose exec backup gms-backup list
docker compose exec backup gms-backup verify --base gms
```

Manual de recuperación de desastre (probado en un servidor vacío): [`docs/operaciones/copias-de-seguridad.md`](docs/operaciones/copias-de-seguridad.md).

## Estructura

```
apps/        web y portada (TypeScript)
edge/        Cloudflare Workers
services/    api (Python) · ingest (Go, telemetría) · backup (Go, copias) · worker-assets (Node, modelos 3D)
load/        pruebas de carga (k6)
cli/         CLI gms (Go)
sdk/         SDK para los juegos
infra/       docker-compose, Caddy, PostgreSQL
docs/adr/    decisiones de arquitectura
docs/operaciones/  manuales (recuperación de desastre)
```

## Probar la API

Abre http://localhost:8090/api/docs, pulsa **Authorize** y crea una cuenta o inicia sesión. El registro es abierto y lo gestiona Keycloak (OpenID Connect con PKCE); la API verifica la firma, el emisor, la audiencia y la caducidad de cada token.

| Método | Ruta | Qué hace |
| --- | --- | --- |
| `GET` | `/v1/me` | Tu usuario |
| `POST` | `/v1/studios` | Crea un estudio (quedas como propietario) |
| `GET` | `/v1/studios` | Tus estudios |
| `POST` | `/v1/studios/{id}/games` | Conecta un juego: crea sus entornos dev, qa y prod |
| `GET` | `/v1/studios/{id}/games` | Juegos del estudio |
| `POST` | `/v1/studios/{id}/games/{id}/builds` | Registra una build y devuelve una URL firmada para subirla |
| `POST` | `…/builds/{id}/complete` | Confirma la subida (comprueba el tamaño) |
| `GET` | `…/builds` · `…/builds/{id}` | Historial de builds y enlace de descarga temporal |
| `GET` | `/v1/studios/{id}/audit` | Crónica del estudio |
| `GET` | `/v1/studios/{id}/audit/verify` | Comprueba que nadie ha alterado la crónica |
| `POST` | `/v1/runtime/reports` | El juego reporta un bug con su repetición (clave de entorno, máx. 30/hora) |
| `GET` | `…/reports` · `…/reports/{n}` · `…/reports/{n}/replay` | Bugs del juego, detalle y repetición |
| `PATCH` | `…/reports/{n}` | Marcar resuelto, «no se arreglará» o reabrir |

## CLI `gms`

```bash
cd cli
go install ./cmd/gms   # instala gms en tu PATH (carpeta go/bin)

gms login               # inicia sesión desde el navegador (flujo de dispositivo OAuth)
gms init --game ecos-del-vacio          # conecta la carpeta con un juego (crea gms.yaml)
gms build push dist/juego.zip -p steam -v 0.4.2   # hash, registro, subida y verificación
gms build list
gms bugs                # bugs abiertos del juego
gms reproduce 12        # descarga la repetición del bug #12 y la abre en el visor
gms deploy 14 --stages 5,25,50,100 --bake 10m   # lanzamiento gradual con reversión automática
gms rollout             # estado de los lanzamientos
gms rollback web        # revertir ya
gms asset push modelo.glb --kind prop   # sube un modelo 3D al museo y espera a que se procese
gms asset list --red switch             # assets que se pasan del presupuesto de Switch
gms asset search "espada dorada"        # búsqueda en lenguaje natural
gms asset pull espada --platform web    # baja la variante optimizada para la web
```

En CI se usa la variable `GMS_TOKEN` en lugar de `gms login`.

## Modelos grandes de la demo

Los originales de Meshy y Sketchfab (hasta 70 MB) no se guardan en git: están adjuntos a la Release
`assets-demo-v1`. Para tenerlos en local:

```bash
sh scripts/assets-demo.sh        # descarga los que falten y comprueba su sha256
```

Sin ellos todo funciona igual; la demo simplemente no los incluye en el museo de assets.

## Tests

Necesitan un PostgreSQL de pruebas (en CI se levanta solo).

```bash
cd services/api
pip install -e ".[dev]"
pytest
```

Los tests comprueban, entre otras cosas, que un estudio no puede ver los datos de otro **ni siquiera consultando PostgreSQL directamente**, y que la crónica detecta cualquier modificación.

---

<div align="center">

Modelos 3D de [Kenney](https://kenney.nl) y [KayKit](https://kaylousberg.com) (licencia CC0). «Capitán de los Tercios» generado con [Meshy](https://www.meshy.ai) (CC BY 4.0). «[THORNWARDEN — The Armored Grove](https://sketchfab.com/3d-models/thornwarden-the-armored-grove-63be3d4c4d104bdf8fc45462cce8d2ce)» de [Atahan Danaci](https://sketchfab.com/Atahan.Danaci) (CC BY 4.0). «[car concept MAD A14](https://sketchfab.com/3d-models/car-concept-mad-a14-e64f22cef9604f8e9193cd78b07ee87f)» de carmodifier, diseño de Mohammad Ali Derogar (CC BY-NC 4.0, solo uso no comercial); es también el coche del jugador en Circuito Cronos, en la versión optimizada por el museo de GMS. Detalle en los `CREDITOS.md` de `apps/web/public/assets/`. La nota de voz de ejemplo de la demo está sintetizada con [Piper](https://github.com/OHF-Voice/piper1-gpl) (voz «davefx», CC0).
Proyecto personal de portfolio. Steam, PlayStation y Nintendo Switch son marcas de sus respectivos propietarios; GMS no está afiliado a ellos.

</div>
