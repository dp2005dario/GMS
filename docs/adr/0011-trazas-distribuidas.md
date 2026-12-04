# ADR 0011 · Trazas distribuidas con OpenTelemetry y Jaeger

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
Una acción en GMS pasa por varios procesos: Caddy, la API (Python), PostgreSQL con Row Level Security, Redis, el almacenamiento S3, la ingesta (Go), el publicador de eventos y el worker de IA. Cuando algo va lento o falla, los logs de cada servicio dicen *qué* pasó en ese servicio, pero no *por qué* tardó una petición concreta ni en qué salto. Hay condiciones:

- **Gratis** y en el mismo PC.
- **Estándar abierto:** si mañana se cambia Jaeger por otra cosa, el código no debe cambiar.
- **Sin ruido:** las tareas de fondo consultan la base cada pocos segundos (el publicador de eventos cada 0,5 s). Si cada consulta suelta es una traza, las importantes no se encuentran.

## Decisión
1. **OpenTelemetry en todo, OTLP como protocolo y Jaeger v2 como almacén y visor** (`jaeger:2.23.0`, interfaz en http://localhost:16686, solo accesible desde el PC). Los servicios solo conocen `OTEL_EXPORTER_OTLP_ENDPOINT`. Sin esa variable no se configura nada y OpenTelemetry no hace nada (tests y desarrollo sin Docker).
2. **Caddy abre la traza.** Su directiva `tracing` crea el primer tramo de cada petición a `/api` y `/ingest`, decide si se guarda (`GMS_TRACE_RATIO`, por defecto 1 = todas) y pasa la decisión con la cabecera W3C `traceparent`. La API y la ingesta respetan esa decisión (`ParentBased`). Así el muestreo se decide en un solo sitio y nunca quedan trazas a medias. El flujo de eventos en directo (SSE) no se traza: dura horas y sería un tramo eterno.
3. **Instrumentación automática donde ya hay un estándar:** FastAPI, asyncpg (por debajo de SQLAlchemy), Redis, httpx (claves de Keycloak) y botocore (S3) en Python. `otelhttp`, `redisotel` y `otelpgx` en Go. Cada consulta aparece con su SQL, incluidos los `set_config` de Row Level Security.
4. **Muestreador propio `SkipOrphanClients`** (igual en Python y en Go): descarta los tramos de cliente (consultas, comandos de Redis) que no cuelgan de nada. Lo que sí importa de las tareas de fondo abre un tramo raíz explícito y sus consultas cuelgan de él: `despliegues.revisar` (con el veredicto y la acción del controlador), `demo.restablecer`, `transcribir nota de voz` (con un tramo `whisper` dentro) y la publicación de cada evento.
5. **La traza viaja por la outbox.** `emit()` guarda el `traceparent` activo en una columna nueva de `outbox` (migración 0009). El publicador abre su tramo `gms:events publish` (tipo *producer*) como hijo de esa traza y la reenvía en el mensaje de Redis. Resultado: la petición que creó un juego, su `COMMIT` y la publicación del evento medio segundo después salen en **una sola traza**, aunque los haga otro bucle. Lo mismo con el worker de IA: la transcripción y el evento `bug.transcribed` que publica la API son una sola traza que cruza dos procesos.
6. **`X-Trace-Id` en cada respuesta de la API.** Con ese valor se abre la traza exacta en Jaeger (`/trace/<id>`). Es lo que se pide a quien reporta un error.

## Alternativas descartadas
- **Zipkin:** sirve, pero Jaeger v2 está construido sobre el OpenTelemetry Collector, recibe OTLP directamente y su interfaz compara trazas y dibuja el grafo de servicios.
- **Grafana Tempo + Grafana:** más potente para muchos datos, pero son dos servicios más y necesita un almacén de objetos dedicado. Para un PC sobra.
- **SaaS (Honeycomb, Grafana Cloud…):** tienen capas gratuitas, pero con límites que cobran al pasarse o que obligan a mandar datos de los estudios fuera. Rompe la regla de «todo gratis, sin posibilidad de cobro».
- **Un OpenTelemetry Collector delante de Jaeger:** es lo normal en producción (muestreo por cola, varios destinos). Aquí Jaeger v2 ya *es* un Collector; añadir otro solo suma un salto. Si se cambia de destino, se pone el Collector y los servicios no cambian.
- **Trazar cada evento de telemetría hasta el agregador:** habría que guardar un `traceparent` (55 bytes) en cada entrada del flujo `gms:telemetry`, que puede tener un millón. Se traza la petición de ingesta (validación de la clave y `XADD`), no la agregación.
- **Trazas en el navegador:** el SDK web de OpenTelemetry añade peso a cada página. Caddy ya ve la petición en cuanto llega; el tramo del navegador se puede añadir en la fase 6 si hace falta medir la red del jugador.

## Consecuencias
- Una petición `POST /v1/studios/{id}/games` en la demo sale en Jaeger como: `gms-caddy api` → `gms-api POST /v1/studios/{studio_id}/games` → cada `SELECT`/`INSERT`/`COMMIT` → `gms:events publish` → `XADD`. Una de ingesta: `gms-caddy ingest` → `gms-ingest POST /v1/events` → consultas de la clave (con RLS) → `redis.pipeline xadd`.
- Jaeger guarda las trazas **en memoria** (hasta 100 000, las más antiguas se descartan) y **se pierden al reiniciarlo**. Para depurar en local basta. En producción (fase 7) iría a un almacenamiento persistente con retención, y probablemente con `GMS_TRACE_RATIO` por debajo de 1.
- Los tramos de cliente sueltos se pierden: si una tarea de fondo nueva quiere verse en Jaeger, tiene que abrir su tramo raíz. Es a propósito.
- **Comprobado en vivo en la demo:** se lanzó la build 0.4.0 (la «mala») en prod/web; el controlador la revirtió solo y esa revisión se encuentra en Jaeger buscando `gms.rollout.action=rollback`, con sus lecturas de Redis, la escritura y el evento publicado. Una nota de voz sale como una traza de dos procesos: `gms-worker-ai` (S3 → `whisper` → base de datos) y `gms-api` (publicación del evento).

## Medición del coste
1000 peticiones seguidas `GET /v1/studios/{id}/games` (~10 consultas cada una), directas a la API dentro de Docker:

| | p50 | p95 | p99 |
| --- | --- | --- | --- |
| Sin trazas | 4,1 ms | 4,6 ms | 5,2 ms |
| Con trazas, lote de exportación por defecto (512 tramos) | 5,0 ms | 6,5 ms | **21 ms** |
| Con trazas, lote de 64 tramos (**elegido**) | 5,2 ms | 8,2 ms | 9 ms |

El salto del p99 no era el envío por red: acortar el intervalo de exportación no cambiaba nada. Era la serialización protobuf, que corre en C y **retiene el GIL de Python** mientras dura. Con 512 tramos, una de cada ~50 peticiones se quedaba parada ~16 ms. Con lotes de 64 las pausas son cortas (lotes de 32 suben la mediana; de 128 vuelven a subir la cola). Queda en `OTEL_BSP_MAX_EXPORT_BATCH_SIZE`, 64 por defecto. Por Caddy, de punta a punta: p50 6,3 ms y p99 9,8 ms.

Trazar cuesta ~1 ms por petición con todas las trazas guardadas. Si en producción importa, se baja `GMS_TRACE_RATIO`: las peticiones no muestreadas no crean tramos que guardar.
