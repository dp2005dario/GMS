# ADR 0007 · Telemetría: ingesta en Go, Redis Streams y agregados por minuto

**Estado:** aceptada · **Fecha:** 2026-12-03

## Contexto
Miles de jugadores enviando eventos cada pocos segundos es otro orden de carga que la web del estudio. Si la API en Python atendiera también eso, una partida popular podría tumbar el panel de los desarrolladores.

## Decisión
- Un servicio aparte en **Go** (`services/ingest`) recibe lotes de eventos en `POST /ingest/v1/events`. La ruta caliente hace lo mínimo: validar la clave (con caché en memoria de 60 s; la consulta respeta Row Level Security), validar el lote entero, `XADD` en tubería a un flujo de Redis y responder **202** sin esperar.
- Límite por clave con un cubo de fichas en memoria, 256 KB por lote y 500 eventos como máximo; el flujo se acota a ~1 M de entradas.
- Un agregador (grupo de consumidores de Redis) resume por **juego, entorno y minuto**: contadores en un hash y jugadores únicos en un **HyperLogLog** (12 KB fijos por minuto, error ~0,8 %). Caducan a las 48 h.
- El minuto lo marca el servidor al recibir, no el reloj del jugador.
- La API lee esos agregados para la pestaña Telemetría. El SDK agrupa eventos cada 5 s y, al cerrar la pestaña, envía lo pendiente con `sendBeacon`.

## Consecuencias
- Medido con k6 en local: 1.000 jugadores simulados, 0 errores, p95 de 0,8 ms y el agregador sin retraso.
- Entrega «al menos una vez»: tras una caída del agregador un lote puede contarse dos veces. Para paneles en directo es aceptable.
- No se guardan eventos individuales para siempre: para análisis histórico hará falta exportarlos a un almacén columnar (por ejemplo ClickHouse), ya en la fase 7.
