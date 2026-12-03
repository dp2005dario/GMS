# ADR 0008 · Notas de voz: Whisper en local y cola en PostgreSQL

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
Explicar un bug escribiendo, en mitad de una partida, es incómodo; hablando se cuenta mejor y más rápido. Pero el equipo necesita leerlo y buscarlo, así que hay que transcribirlo.

## Decisión
- El jugador graba hasta 60 s en el navegador (MediaRecorder, Opus a 32 kbps: ~250 KB por minuto). La API comprueba por los primeros bytes que es audio de verdad (WebM, Ogg, MP4 o WAV).
- Un **worker de IA aparte** (`worker-ai`) transcribe con **faster-whisper** (modelo `small`, CPU, int8). Corre en el propio servidor: la voz de los jugadores **no se envía a ningún servicio externo** y no cuesta nada por uso.
- **La cola es la propia tabla**: el worker toma el reporte `pending` más antiguo con `FOR UPDATE SKIP LOCKED`. Varios workers pueden trabajar a la vez, y si uno se cae a mitad, el reporte vuelve a estar disponible. Para este volumen, más piezas (un broker de colas) solo añadirían fallos posibles.
- Al terminar se registra `bug.transcribed` en la crónica; el evento llega a la web por el outbox y la pestaña QA se actualiza sola.
- La imagen del worker es distinta de la de la API (`Dockerfile.ai`) para que la API no cargue con ~200 MB de dependencias de IA.

## Consecuencias
- Probado con la nota de voz de la demo (en español): transcripción exacta en ~10 s en CPU, incluida la carga del modelo.
- La primera vez se descarga el modelo (~480 MB) en un volumen y se reutiliza después.
- Con una GPU (CUDA) sería varias veces más rápido; queda como opción si el volumen de reportes lo pidiera.
