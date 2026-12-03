# ADR 0009 · Despliegues graduales con reversión automática

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
Publicar una versión para todos los jugadores a la vez convierte cualquier fallo en un incidente para todos. Los estudios grandes lanzan por etapas y vigilan métricas, pero casi siempre con una persona mirando gráficas a deshoras.

## Decisión
- Cada plataforma y entorno tiene una **versión estable** (`releases`) y como mucho **un lanzamiento vivo** (índice único parcial en la base de datos).
- El juego pregunta qué versión le toca (`GET /v1/runtime/release?platform=…&player=…`). El jugador cae en un **cubo fijo 0–99** (SHA-256 del lanzamiento y del jugador): no salta de versión en cada consulta, y cada lanzamiento reparte de nuevo.
- La telemetría lleva la versión (`0.3.2+7`); el servicio de ingesta en Go agrega **por versión** además de por juego.
- Un **controlador** (en la API, con un *advisory lock* de PostgreSQL para que solo actúe uno) revisa cada 15 s los lanzamientos en curso y compara, desde el inicio de la etapa:
  - **errores por jugador** (`error` + `crash` / jugadores únicos): la nueva puede tener como mucho 1,5× los de la estable + 0,02;
  - **FPS medios**: como mucho 5 menos que la estable;
  - y solo juzga con un mínimo de jugadores en la versión nueva.
- **No basta con que los números sean peores: tiene que ser estadísticamente significativo.** Los errores se tratan como un proceso de Poisson (se usa el límite inferior de la tasa de la versión nueva) y los FPS con una prueba de Welch (la ingesta guarda también la suma de cuadrados para tener la varianza). Se exige z = 3,0 en vez del 2,33 clásico porque se comprueba cada 15 s y mirar muchas veces infla los falsos positivos.
- Medido con `services/api/scripts/simulate_rollouts.py` (400 lanzamientos por caso): con z = 2,33 una versión buena se revertía por error el 3,8 % de las veces con 160 jugadores; con z = 3,0, ≤ 0,8 %, y una mala se detecta en ~30 s en el 92–100 % de los casos con 150–210 jugadores. Con muy pocos jugadores el controlador no decide: la etapa espera, que es lo seguro.
- Peor → **se revierte sola** al momento. Sana y cumplida la espera de la etapa → avanza; al terminar el 100 % sana, pasa a ser la estable.
- Cada comprobación se guarda (`rollout_checks`) y cada acción va a la crónica encadenada, con quién la tomó (una persona o GMS) y por qué.

## Consecuencias
- Un fallo grave llega como mucho al primer % de jugadores durante unos segundos o minutos.
- Las métricas son genéricas a propósito (errores, FPS); cada estudio podrá añadir las suyas en los umbrales.
- La demo trae una build «mala» (0.4.0) para ver la reversión automática en directo. Sus jugadores son simulados y lo dice la demo; con jugadores reales, el controlador mide lo que pasa de verdad.
