# Pantallas asentadas · fuente de la fase 6

**Esta carpeta es la referencia obligatoria de la fase 6.** Las 10 pantallas se replican al 100 %:
diseño, botones, elementos, funcionalidades, TODAS las ideas elegidas en las lluvias de ideas y todos
los extras, aplicando las correcciones anotadas en cada pantalla.

| Archivo | Qué es |
| --- | --- |
| `documento-maestro.md` | Resumen oficial: reglas, sistema visual (colores, tipografía), especificación final de cada pantalla con sus correcciones, arquitectura y hoja de ruta. Copia del doc «GMS · Documento maestro» (claude.ai, 1 dic 2026). |
| `conversacion-diseno.md` | Conversación completa en la que se diseñó cada pantalla: conceptos, prompts, ideas elegidas y descartadas y por qué. Si algo es ambiguo, manda esto. |
| `anadidos.md` | Peticiones añadidas después de asentar las pantallas (fotos de perfil, inicios de sesión, avatares de la demo). También son obligatorias. |
| `imagenes/` | Las imágenes asentadas (ChatGPT/Gemini). Nombres: `NN-nombre-estado.png`. |

## Las 10 pantallas

| # | Pantalla | Metáfora | Imágenes asentadas |
| --- | --- | --- | --- |
| 1 | Mapa del estudio | Terreno 3D vivo | A · vista principal (colores nuevos) · B · barra de comandos Ctrl+K |
| 2 | Pipeline de builds | Cadena de reactores de cristal | A · fallo en directo · B · comparar y promover |
| 3 | LiveOps | Holograma del juego (arena) | A · edición segura · B · duelo A/B |
| 4 | Time-Travel QA | Instante congelado + caja negra | A · investigación · B · realidad alternativa |
| 5 | Despliegues y versiones | Delta de versiones (río) | A · vista normal · B · sala de guerra |
| 6 | Telemetría y jugadores | Ciudad viva | A · modo Jugadores · B · modo Simulación |
| 7 | Assets y revisiones | Museo nocturno | A · revisión · B · optimización |
| 8 | Conectar un juego | Plano que cobra vida | A · juego nuevo · B · juego existente |
| 9 | Equipo, permisos y ajustes | Edificio del estudio isométrico | A · accesos · B · simulacro |
| 10 | Portada | Elenco de personajes originales | Hero + secciones (estudio en una pantalla, viaje de una build) |

Reglas que nunca cambian: logos oficiales de Steam, PlayStation, Nintendo Switch (en su rojo) y globo
para Web en todas partes; violeta = acciones, coral solo = problemas; Inter + monoespaciada; «Revertir
configuración» en LiveOps; personajes y arte siempre originales; todo gratis.

## Índice: cada imagen con sus ideas, extras y correcciones

Lo completo está en `documento-maestro.md` (tabla de cada pantalla) y `conversacion-diseno.md`. Resumen para
no perder la conexión imagen ↔ ideas:

**1 · Mapa del estudio** — `01-mapa-a-vista-principal`, `01-mapa-b-barra-comandos` (ref: `01-mapa-ref-version-previa`)
- Ideas: terreno 3D (altura = jugadores, color = salud), grietas = incidentes, caminos con bolitas = builds, modo foco,
  rastreo de la causa (líneas al commit y al cambio de config), fantasma del rollback (blanco translúcido discontinuo),
  juegos fijados (3), colaboración (cursores EM/JL, láser, notas), cubo de vista + minimapa, dev/qa/prod, línea de
  tiempo 24 h, alerta IA, buscador, leyenda que filtra, capas por plataforma, radio de impacto del canary, Modo TV,
  Vista 2D accesible, barra de comandos Ctrl+K con IA (línea de la noche, miniatura 3D, confianza 87 %, chips de fuente,
  acciones con atajos). Extras: cintas de abandono por build, sonido del estudio (apagado por defecto).
- Corregir: «Vista 20» → «Vista 2D», nota con texto real, menú con nombres coherentes, logos reales de plataforma en
  las capas (PC/Steam, PlayStation, Switch, Web), sistema tipográfico estricto en la barra de comandos.

**2 · Pipeline de builds** — `02-pipeline-a-fallo-en-directo`, `02-pipeline-b-comparar-promover` (ref: reactores)
- Ideas: reactores con estados (espera, procesando = llenado real, lento, completado, fallo, reintentando) y animación
  propia por reactor, temperatura (3× más lento), tuberías con peso (asset pesado), marcas de reintento, cámara
  inteligente, detective de errores (código/asset/entorno, IA local Ollama + Gemini de respaldo), consola de
  reparación, ETA, eco holográfico de la build anterior con deltas, panel de comparación, anillo del canary,
  checklist de promoción que bloquea. Extras: sonido, recorrido en primera persona, replay de la build.
- Corregir: en B el reactor Tests debe estar sano; sin recuadros discontinuos del fantasma.

**3 · LiveOps** — `03-liveops-a-edicion-segura`, `03-liveops-b-duelo-ab` (ref: holograma)
- Ideas: holograma con el juego real (caballero vs gigante, números de daño), diales con corredor seguro, historial
  del parámetro, hilo de dependencias («el jefe caerá en 18 s»), validación en el campo, interruptor con tapa por
  plataforma, doble llave, eventos-pad con cuenta atrás y apagado automático, grupo de control, despliegue 10/50/100
  con anillos de propagación, escudo automático, barrera de versiones, aviso de edición simultánea, lectura de
  impacto con IA (muestra pequeña), duelo A/B, rebobinado visual, arena con personajes importados en 3 niveles
  (importador + mapeo de animaciones, build web del estudio, retransmisión WebRTC). Extra: director de orquesta.
- Corregir: «Rollback» → «Revertir configuración», cuenta atrás de Doble XP, «Crashe(s)», anillos visibles.

**4 · Time-Travel QA** — `04-qa-a-investigacion`, `04-qa-b-realidad-alternativa` (ref: caja negra)
- Ideas: escena congelada 3D, barrido de colisión ±10 fotogramas, cámaras Jugador/Objeto/General, inspector
  temporal, caja negra de 4 pistas con anclas, instantánea, gms reproduce, estado compartido, IA hechos/hipótesis +
  pasos, bugs parecidos, realidad alternativa (pantalla dividida), sala compartida, reporte con un botón + nota de
  voz (Whisper), historial del bug. Extras: hipótesis verificables, trayectorias de otros jugadores.
- Corregir: «Historial/Deshacer» → «Historial del bug»; bugs parecidos real; «30 FPS» en la tarjeta del dispositivo.

**5 · Despliegues y versiones** — `05-despliegues-a-vista-normal`, `05-despliegues-b-sala-guerra` (ref: delta)
- Ideas: delta (ancho = % jugadores, partículas = jugadores reales), dique de certificación con fecha estimada,
  ampliación escalonada con semáforo, cuarentena, plan de recuperación por plataforma, paridad, regresiones entre
  plataformas, checklist de envío, calendario con ventana de silencio y efecto dominó, oleadas por región, autopsia
  del rollback, sala de guerra, «¿podemos publicar hoy?» en Ctrl+K. Extra: simulacro de día de lanzamiento.
- Corregir: «Todo en orden» = estado real; PlayStation sin ✓ en sincronizado; NADA de donut (ref); Switch en su rojo.

**6 · Telemetría y jugadores** — `06-telemetria-a-jugadores`, `06-telemetria-b-simulacion` (ref: ciudad)
- Ideas: ciudad viva con 3 modos. Jugadores: ciudad fantasma (niveles que se apagan), dificultad, sesiones y
  regreso, partidas en la nube. Infraestructura: tráfico = ingesta, sonda por barrio, seguir una petición
  (OpenTelemetry), muestreo adaptativo, previsión de la cola. Simulación: carga escalonada con k6 y punto de quiebre,
  control (patrón, errores, retardo), apagón de servicio, datos simulados separados, registro en vivo. IA con
  evidencias, línea de 24 h, privacidad. Extras: perfiles de jugadores y rutas.
- Corregir: ciudad fantasma muy visible; sesiones sin barras; en Simulación, panel de plataformas con datos simulados.

**7 · Assets y revisiones** — `07-assets-a-revision`, `07-assets-b-optimizacion` (ref: museo)
- Ideas: museo con assets reales (luz = fase), pestañas por tipo, comparación que se comprueba sola (+21 % ✓),
  regla 1,75 m, marcas ancladas a la cámara, iluminación del juego, presupuesto por plataforma, vista previa de
  reducción, versión optimizada (glTF-Transform, LODs), mapa de densidad, revisión automática, búsqueda CLIP,
  prioridad por bloqueos, cadena de entrega, conjuntos, pasarela a la arena de LiveOps, recorrido del museo.
  Extras: rayos X, modo VR (WebXR).
- Corregir: logos (nada de Xbox/cámara); polígonos iguales en todas las plataformas, cambia el límite.

**8 · Conectar un juego** — `08-conectar-a-juego-nuevo`, `08-conectar-b-juego-existente` (ref: plano)
- Ideas: dos caminos, plano que cobra vida, detección automática, comprobación previa, game.yaml sincronizado,
  terminal sincronizada con el plano, prueba de conexión con diagnóstico, bóveda de secretos, permisos mínimos,
  importar juego existente, plan de migración, modo espejo. Extras: gms dev, informe con IA, historial de infra.
- Corregir: aviso de QA antes de crear (no a la vez); pasos 1-5; en B la terminal muestra gms import pendiente.

**9 · Equipo, permisos y ajustes** — `09-equipo-a-accesos`, `09-equipo-b-simulacro` (ref: pestañas/tabla)
- Ideas: edificio isométrico, ascensor, 4 pestañas, pase de freelance, kit de bienvenida, salida segura,
  simulador de accesos, guardián de producción, limpieza de permisos, crónica encadenada, recibos de aprobación,
  aviso de desviaciones, almacenamiento por tipo con simulador, salud de conexiones, simulacro de cuenta comprometida.
- Corregir: plantas sin acceso en gris; en el simulacro candado abierto coral = alcanzable; la crónica registra
  acciones sobre recursos, NUNCA «X accedió a…».

**10 · Portada** — `10-portada-a-hero-elenco` (arriba), `10-portada-b-estudio-en-una-pantalla` (sección Producto), `10-portada-c-viaje-de-una-build` (sección Cómo funciona).
- Ideas: elenco original, titular «Del primer commit al jugador», «Probar demo · sin registro», «Ver el código»,
  logos, secciones Producto (estudio en una pantalla), Cómo funciona (viaje de una build), Arquitectura interactiva,
  Sobre mí con historia, aviso legal; Modo reclutador «Tengo 2 minutos», parallax, insignias de calidad reales.
- Corregir: «GAME MANAGEEMNT SYSTEM».
