# Fase 6 · Plan: las 10 pantallas asentadas

**Estado: plan para revisar. No hay nada programado todavía.**

Fuente obligatoria: `docs/pantallas/` (README, `documento-maestro.md`, `conversacion-diseno.md`, `anadidos.md` e
`imagenes/`). Si este plan y esa carpeta no coinciden, manda la carpeta (y dentro de ella, la conversación).

Objetivo: rehacer la interfaz provisional para que las 10 pantallas sean **réplica al 100 %** de las imágenes
asentadas, con todas las ideas elegidas, todos los extras y las correcciones apuntadas. Además entran los añadidos
del 4 dic (fotos de perfil, inicio de sesión con Google/GitHub/Microsoft/Discord/GitLab y avatares de la demo) y el
tema de Keycloak en estilo GMS y en español.

Leyenda de las tablas:

| Marca | Significado |
| --- | --- |
| ✅ | El backend ya lo da (API, datos o servicio existentes). Solo falta la interfaz. |
| 🟡 | Hay una base, pero falta ampliarla (un campo, un endpoint, datos de la demo…). |
| ⚪ | Está por construir entero (backend + interfaz). |

---

## 0 · Reglas de la fase

### Cómo se entrega cada bloque

> **Regla de entrega (5 dic 2026, Darío). Vale siempre, también en sesiones nuevas.** Al terminar cada pantalla se
> enseña:
> 1. la **comparación lado a lado** con su imagen asentada;
> 2. su **checklist completa** de este documento: cada elemento, idea, extra y corrección, marcado ✅ o explicado si
>    falta.
>
> **No se pasa a la siguiente pantalla hasta que Darío escriba «ASENTADO».** Si pide cambios, se hacen y se vuelve a
> enseñar la comparación con la checklist.

Un bloque solo se da por terminado cuando cumple todo esto:

1. La pantalla (o el estado A/B) queda **completa**: todos los elementos de su tabla, sus extras y sus correcciones.
   No se deja nada «para luego» dentro del bloque.
2. Se comprueba a mano. Captura en Playwright a 1440×810, **al lado de la imagen asentada**, que reviso yo y te
   enseño a ti.
3. Pasan las comprobaciones automáticas:
   - axe sin fallos;
   - prueba con `prefers-reduced-motion`;
   - Vista 2D, en las pantallas 3D;
   - el flujo funciona en la demo («Probar la demo · sin registro»).
4. Tests en verde:
   - API: pytest y ruff;
   - Go: vet y test;
   - web: tsc, vitest y build.

   Además hay tests nuevos de todo lo nuevo, y la portada no importa nada del panel.
5. Si hay una decisión técnica nueva, lleva su ADR.
6. `CLAUDE.md` queda al día.
7. Commit «Fase 6: …» y push. Al final te digo qué tienes que probar tú.

### Reglas que valen para todas las pantallas (de `documento-maestro.md`)

**Color**
- Fondo #0A0C11.
- Violeta #8B7BFF = marca y acciones. Con texto blanco encima se usa #6a58f0, por contraste AA (lección de la fase 5).
- Cian #5CC8FF = estable.
- Lima #B7F36B con ↑ = creciendo.
- Coral #FF7A59 **solo** para problemas. Los problemas además laten, llevan ⚠ y tienen textura de grieta: nunca
  basta solo el color.
- Fantasma = blanco translúcido con borde discontinuo.
- Personas = rosa, amarillo suave, blanco… Nunca colores de estado.

**Tipografía**
- Inter, más una monoespaciada solo para código.
- Escala de tamaños: 20 / 15 / 13 / 11 en mayúsculas / 13 mono. Botones a 14 en seminegrita.
- Solo 3 colores de texto: #ECEEF3, #A7AFBF y #C3C9D6.
- La letra se sirve desde nuestro propio servidor: nada de Google Fonts, ni por privacidad ni por la regla de «todo gratis».

**Lo que no se usa**
- Gráficos de barras, de tarta o de donut.
- Tarjetas KPI genéricas.
- Gráficos de líneas estándar. Las líneas finas de tendencia del panel «Rendimiento por plataforma» de las
  imágenes 5A y 6 sí se permiten, porque son parte de la imagen asentada.

**Plataformas**
- Logos oficiales en todas partes: Steam, PlayStation, Nintendo Switch **en su rojo** y HTML5 para Web
  (`platforms.ts`, `PlatformLogo`).
- Aviso legal de marcas en la portada.
- Ninguna imagen manda sobre esto: donde una imagen muestre otra cosa (Xbox, una cámara, «PC/Móvil»), se pone
  el logo correcto.

**Movimiento y accesibilidad**
- Con `prefers-reduced-motion` las animaciones se suavizan.
- Cada metáfora 3D tiene una **Vista 2D** accesible con la misma información.
- Todo se maneja con teclado.

**Datos honestos**
- Lo de la demo es simulado y determinista, y se etiqueta así.
- La IA separa **hechos** de **hipótesis**.
- Nada de predicciones inventadas: lo descartado en las lluvias de ideas sigue descartado.

**Privacidad**
- La presencia es solo disponibilidad voluntaria.
- La crónica registra acciones sobre recursos, nunca «X accedió a…».
- La telemetría son solo agregados con un tamaño mínimo de grupo.

**Textos**
- Todo en español.
- En LiveOps, «Rollback» se dice **«Revertir configuración»**.
- En builds y despliegues el botón sigue siendo «Rollback», como en las imágenes asentadas.

**Arte**
- Los personajes son siempre originales.
- Única excepción acordada a la réplica exacta: el arte de los personajes 3D. Será estilizado (modelos CC0 o los
  del museo, más animaciones gratuitas) con la misma luz y los mismos efectos.

### El marco común (el mismo en las 9 pantallas de la app)

Sale de todas las imágenes:

**Barra superior**
- Logo de GMS y «GMS · Estudio Cronos».
- Buscador «Buscar… Ctrl K»: muestra ⌘K en Mac.
- Píldoras dev / qa / prod, con la activa en violeta.
- Campana con contador.
- Ajustes.
- La persona, con su foto, su nombre y la versión de GMS debajo («v3.1.0» en las imágenes; irá la versión real).

**Menú lateral**
- Iconos de los juegos con su nombre, y el juego activo resaltado.
- Abajo: «Estado en vivo: Online» y ajustes.

**Corrección común a todas las imágenes:** los nombres de los juegos del menú están inventados y con erratas
(«Phyllie Iter», «Proyecto Iter», «Build Assets»…). Irán los juegos reales del estudio, con nombres coherentes.

**Lo que ya hay:** `Topbar`, `Sidebar` (con `can()` para Equipo y Conectar juego), `CommandPalette`, `PlatformLogo` y
el SSE de eventos. Se rehacen con el sistema visual nuevo.

---

## 1 · Mapa del estudio

**Metáfora:** terreno 3D vivo.

**Imágenes:**
- `01-mapa-a-vista-principal`
- `01-mapa-b-barra-comandos`
- Solo de apoyo: `01-mapa-ref-version-previa`

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Terreno 3D | Girar 360° y zoom. Altura = jugadores activos; color = salud | 🟡 Jugadores y crashes por juego, entorno y minuto ya los da la ingesta (`gms:tm`, HLL). Falta un endpoint de resumen del estudio que junte todos los juegos |
| Grietas rojas | Aparecen cuando suben los errores; clic = abrir el incidente | ⚪ No hay modelo de **incidente**. Se deriva de las reversiones automáticas y de los picos de crashes (comparados con la hora habitual) → tabla `incidents` |
| Caminos y bolitas | Despliegues y builds en camino; clic = build, commit y fase | ✅ builds, releases y rollouts por plataforma |
| Tooltip | Nombre, jugadores, build y salud | ✅ con el resumen de arriba |
| Modo foco | El resto se atenúa y desatura (sin desenfoque real) | Solo interfaz |
| Rastreo de la causa | Líneas de luz hasta el commit y el cambio de configuración sospechosos, más la explicación de la IA | ⚪ **Motor de correlación** (compartido con las pantallas 2, 4 y 5): despliegues y cambios de config justo antes del incidente → «causa probable» con confianza y fuentes. La IA solo redacta |
| Fantasma del rollback | Pico blanco translúcido y discontinuo con los datos **reales** de la versión anterior | ✅ métricas por versión (`gms:tv`) y `baseline_build_id` |
| Juegos fijados | Hasta 3, a la derecha, con su indicador de salud | ⚪ Preferencia por persona (tabla `user_prefs` o almacenamiento local; decidir en el bloque) |
| Colaboración | Cursores del equipo (EM, JL), puntero láser, notas pegadas en el terreno | ⚪ **Canal de colaboración en directo** (WebSocket + Redis pub/sub; hoy solo hay SSE, que va en un solo sentido). Las notas se guardan (tabla `map_notes`); los cursores no |
| Cubo de vista y minimapa | Girar, zoom, reiniciar; clic en el minimapa = la cámara vuela allí | Solo interfaz |
| dev / qa / prod | Cambia el entorno que muestra el mapa | ✅ |
| Línea de tiempo | Reproduce las últimas 24 h | 🟡 La ingesta agrega por minuto. Falta guardar la serie de 24 h por juego (la retención de Redis basta) |
| Alerta de la IA | «Build 1.4.2: más crashes en Switch. ¿Rollback?»; Rollback con confirmación y Ver detalles | 🟡 El rollback existe (`rollouts/{id}/rollback`); el texto sale del motor de correlación |
| Menú y buscador | Ir a juegos, builds, bugs y commits | 🟡 `CommandPalette` existe; falta buscar bugs y commits |
| Leyenda | Clic en un color = filtrar por estado | Solo interfaz |
| Capas por plataforma | El terreno muestra solo esa plataforma | ✅ Las métricas ya van por plataforma |
| Radio de impacto | Al pasar sobre una build: se ilumina el % al que llegará («Canary 10 % · 4.200 jugadores») | ✅ % del rollout × jugadores de la plataforma |
| Modo TV | Recorrido automático que se detiene en cada incidente | Solo interfaz (necesita los incidentes) |
| Vista 2D | Versión plana y accesible | Solo interfaz |
| **Barra de comandos Ctrl+K (imagen B)** | Pregunta en lenguaje natural → la IA responde, filtra el mapa y mueve la cámara. La respuesta trae: línea de la noche (22:00 → 08:00) con despliegues ◆ e incidente ●, miniatura 3D en vivo del pico, «Causa probable» con anillo de confianza (87 %), chips de fuente (commit, config, build), «Ir al incidente» / «Ver informe», grupos ACCIONES / JUEGOS / BUILDS con atajos (Ctrl R, Ctrl T, Ctrl B) y el pie «↑↓ navegar · Enter abrir · Esc cerrar» | ⚪ **Capa de IA** (ver § Transversal): intención → consulta a la API; la IA nunca inventa números, solo redacta lo que devuelve el motor |
| Extra · cintas de abandono | Jugadores que abandonan con cada build | 🟡 Jugadores por versión ✅; falta el cálculo de abandono (sesiones que no vuelven) |
| Extra · sonido del estudio | Ambiente armonioso o inquietante según el estado; **apagado por defecto** | Solo interfaz (WebAudio) |

**Correcciones**
- «Vista 20» → «Vista 2D».
- La nota pegada lleva texto real («Revisar daño de espada»).
- El menú resalta el juego en foco.
- Leyenda en español y coherente: «Cian = estable · Lima ↑ = creciendo · Coral = problema». En la B pone «Coral/red».
- Icono de commit genérico: no el logo de GitHub.
- Las capas de plataforma son **Steam / PlayStation / Switch / Web** con sus logos, no «PC / Móvil».
- En la B, la barra de comandos con el sistema tipográfico estricto.
- El botón Rollback de la alerta va con contorno coral, sin relleno.

---

## 2 · Pipeline de builds

**Metáfora:** cadena de reactores de cristal.

**Imágenes:**
- `02-pipeline-a-fallo-en-directo`
- `02-pipeline-b-comparar-promover`
- Solo de apoyo: `02-pipeline-ref-concepto-reactores`

**El mayor hueco del backend.** Hoy una build es un artefacto que se sube (`builds`: plataforma, versión, commit,
sha256, tamaño, estado). **No hay pasos de pipeline.** Hace falta:

- Tablas `pipeline_runs` y `pipeline_steps`: paso, estado, inicio y fin, intentos, registro, % de progreso y métricas.
- Pasos: commit → importar assets → compilar → tests → empaquetar → deploy a QA → canary 10 % → producción.
- Un **informador de pasos**. La CLI tendrá `gms build run` / `gms build step`, y habrá una acción de GitHub
  Actions que reporta cada paso.
- Los 3 últimos pasos se enlazan con los despliegues que ya existen.
- Para la demo, un **simulador determinista** de ejecuciones, con fallos, reintentos y lentitud realistas.

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Reactores 3D con estados | En espera (respira) · procesando (el líquido sube al % **real**) · lento (violeta, distorsión de calor, vibración) · completado (clic de luz y descarga por la tubería) · fallo (coral, chispas, humo, grieta, y el registro se abre solo) · reintentando (vapor y marca). El pulso de la tubería va a la velocidad real del paso | ⚪ pasos con progreso |
| Animación propia de cada reactor | Commit (lluvia de código y `</>`), Importar assets (iconos que vuelan y se ordenan), Compilar (cubo que se ensambla), Tests (láser y ✓ por grupo), Empaquetar (caja que se pliega y muestra el tamaño), Deploy a QA (el mando se ilumina y lanza un haz), Canary (1 de cada 10 figuras), Producción (portal, remolino, onda expansiva) | Solo interfaz |
| Ola violeta al promover · energía hacia atrás en el rollback · portal al llegar a producción | Animaciones de acción | ✅ las acciones (promover y rollback ya existen en despliegues) |
| Temperatura del reactor | «3× más lento de lo normal» | ⚪ La mediana histórica por paso sale de `pipeline_steps` |
| Tuberías con peso | Se estrechan con un asset pesado: «Asset pesado: roca_4k.png · 212 MB» | 🟡 El museo conoce tamaños y presupuestos; el paso «importar assets» informa de los archivos que procesa |
| Marcas de reintento | «2 reintentos»: tests inestables | ⚪ intentos por paso |
| Cámara inteligente | Sigue al reactor activo y encuadra el fallo | Solo interfaz |
| Detective de errores | Clasifica la causa (Código / **Asset** / Entorno), limpia el registro y resalta la línea clave, y la IA explica la causa | ⚪ Clasificador por reglas (patrones del registro), más la capa de IA (Ollama local, Gemini de respaldo) |
| Consola de reparación | «Reintentar desde aquí» (sin recompilar lo bueno), «Reimportar asset», «Limpiar caché» | ⚪ Órdenes al ejecutor (en la demo, al simulador) |
| Tiempo estimado | «~4 min», con el historial | ⚪ |
| Tarjeta de la build | «Build 1.4.2 · sha256: 9f3c…a21 · 640 MB · PC · Switch · Web» | ✅ (con logos, no texto) |
| Botones | «Promover a QA» (violeta; bloqueado si hay fallo o falta algo crítico) y «Rollback» (contorno coral) | 🟡 Promover = crear el release o rollout ✅; falta el bloqueo por checklist |
| Historial reciente | 1.4.2, 1.4.1… con su punto de estado; clic = abrir esa build | ✅ |
| **Comparar con build anterior (B)** | Interruptor «Comparar con 1.4.1»: eco holográfico tenue detrás de cada reactor, que se llena a la velocidad de la build anterior (carrera fantasma), y deltas encima («+12 s», «−3 s», «+40 s» en coral). Al pasar el ratón, las dos versiones lado a lado | ⚪ tiempos por paso de las dos ejecuciones |
| Panel de comparación | «+60 MB (texturas)», plataformas PC ✓ · Switch ✓ · Web ✓, regresión «Carga del nivel 2: +0,8 s» | 🟡 El tamaño ✅. El desglose por tipo sale del paso de empaquetado (manifiesto). La regresión de carga sale de la telemetría por versión |
| Anillo del canary | Late según los crashes del 10 %: «Crashes 0,2 % · estable». Si se dispara, coral y frena | ✅ `rollout_checks` y el controlador estadístico |
| Checklist de promoción | Tests críticos ✓, compatible con config remota ✓, tamaño dentro del límite ✓, «1 riesgo: carga del nivel 2». Bloquea si falta algo crítico | ⚪ Reglas configurables por juego; compatibilidad con la barrera de versiones de LiveOps |
| Extras | Sonido (el mismo sistema de la pantalla 1), recorrido en primera persona por las tuberías (el «modo TV» de esta pantalla), replay de la ejecución (rebobinar la línea de tiempo) | Solo interfaz y datos de pasos |

**Correcciones**
- En la B, el reactor Tests está **sano**.
- El fantasma no lleva recuadros ni líneas discontinuas: es un eco holográfico.
- La marca «2 reintentos» se queda (es historial).
- Plataformas con logos.
- Subtítulo: «Del commit al jugador» (la imagen pone «De tu commit a la cancha»).

---

## 3 · LiveOps

**Metáfora:** holograma del juego (arena).

**Imágenes:**
- `03-liveops-a-edicion-segura`
- `03-liveops-b-duelo-ab`
- Solo de apoyo: `03-liveops-ref-concepto-holograma`

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Holograma del juego | El minijuego real en bucle: caballero contra gigante, números de daño y barra de vida, conectado a la configuración de pruebas. Si cambias un valor, se ve al instante | 🟡 La config con ETag y el SDK ✅. Falta la **arena de combate** determinista (como las demos, con `rng.ts` y `detmath.ts`) |
| Diales con corredor seguro | Dial circular con franja segura (32–55), zona de aviso y valor actual → nuevo. Fuera del rango: «Fuera del rango seguro · requiere aprobación», y el dial se resiste | ✅ `safe_min` / `safe_max`, `critical` y `needs_approval_because` |
| Historial del parámetro | Quién lo cambió, por qué y con qué efecto; recuperar con un clic | 🟡 Versiones con `changes` y `reason` ✅. Falta el «efecto» (métricas de antes y después de cada versión) |
| Hilo de dependencias | «El jefe caerá en 18 s (antes 30 s)»: cuenta real (vida ÷ daño por segundo) | ⚪ Fórmulas declaradas por juego (`config_dependencies`) |
| Validación | Error en su propio campo, con borde coral: «Se esperaba número, recibido texto». No deja publicar | ✅ validación de tipos y límites (se comprueba en el bloque) |
| Interruptor de emergencia | Físico, con tapa de seguridad (abrir la tapa = confirmar), **por plataforma** («Desactivar en: Switch») | ⚪ Interruptores por plataforma en la config (el SDK los recibe filtrados por plataforma) |
| Doble llave | «Noelia ✓ · Jorge (pendiente)» | ✅ approve / reject y la matriz `liveops.approve` |
| Eventos en vivo | Botones grandes (Doble XP, Lluvia de meteoritos, Invasión), con cuenta atrás y apagado automático («Empieza en 2 h 14 min · se apaga el lunes 08:00») | ⚪ `live_events` programados; el controlador de fondo los enciende y apaga |
| Grupo de control | «Grupo de control: 5 %»: no recibe el evento | ⚪ Asignación determinista por id anónimo del jugador (hash) |
| Despliegue gradual | «Publicar al 10 % → 50 % → 100 %», con anillos de propagación **bien visibles** | ⚪ Hoy los rollouts graduales son de builds. Hay que extenderlos a versiones de configuración, reutilizando el controlador estadístico |
| Escudo automático | «Revertir si crashes > 0,9 % en Switch» | 🟡 El controlador y las pruebas estadísticas ✅ (son de builds); se reutiliza para config |
| Barrera de versiones | «Compatible con 1.4.0 · 1.4.1 · 1.4.2»; bloquea el envío a versiones que no lo soportan | ⚪ Versión mínima por parámetro; el SDK ya envía la versión del juego |
| Aviso de edición simultánea | Avisa si dos personas tocan el mismo valor | ⚪ Canal de colaboración en directo, más control optimista con ETag |
| Impacto en vivo (últimos 5 min) | Jugadores, crash(es) y sesión media, frente a antes | 🟡 Jugadores y crashes ✅; falta la duración de sesión (evento de inicio y fin en el SDK) |
| Lectura de impacto con IA | «Sesión media +3 min sin más crashes · muestra pequeña, espera 20 min» | ⚪ Prueba estadística (la misma del controlador) + IA que redacta |
| Rebobinado visual | Al deshacer o apagar, la escena rebobina de 65 a 40 | Solo interfaz |
| Historial con «Deshacer» | Últimas versiones | ✅ `config/revert` |
| **Duelo A/B (B)** | Holograma partido: «A · daño_espada 55» VS «B · 65», cada una al 10 %, con métricas (duración del combate, victorias, sesión media, crashes), «Ganadora probable · 92 % de confianza», «Publicar B al 100 %» y «Detener experimento». IA: «Recomendación» | ⚪ Experimentos (`experiments`: variantes, reparto determinista, métricas por variante, prueba estadística). El SDK pide la config de su variante |
| Arena con personajes importados (3 niveles) | **Nivel 1:** personajes del museo con sus animaciones asignadas (atacar, recibir golpe, morir) y valores conectados. **Nivel 2:** la build web del estudio dentro del holograma. **Nivel 3:** retransmisión WebRTC desde un PC del estudio. **Los 3 son obligatorios** al terminar el proyecto | 🟡 El museo ✅ (glTF, animaciones en la ficha técnica). ⚪ mapeo de animaciones y valores; ⚪ alojar builds web (las builds ya se suben ✅); ⚪ señalización WebRTC |
| Extra · director de orquesta | Línea temporal para encadenar eventos (viernes Doble XP → sábado misión → domingo recompensas) | ⚪ secuencias sobre `live_events` |

**Correcciones**
- «Rollback» → **«Revertir configuración»**.
- «Kill-Switch» → «Interruptor de emergencia».
- Cuenta atrás de Doble XP legible («Empieza en 2 h 14 min · se apaga el lunes 08:00»).
- «Crashe(s)» → «Crashes».
- Anillos de propagación claramente visibles.

---

## 4 · Time-Travel QA

**Metáfora:** instante congelado + caja negra.

**Imágenes:**
- `04-qa-a-investigacion`
- `04-qa-b-realidad-alternativa`
- Solo de apoyo: `04-qa-ref-concepto-caja-negra`

**Ventaja:** los bugs ya traen **repetición exacta**: simulación determinista, entradas, `config_version`,
`client`, captura y nota de voz. Con eso se puede volver a simular cualquier fotograma en el navegador. Casi
todo lo «imposible» de esta pantalla es posible con nuestras demos.

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Cabecera del bug | «Bug #402 · El personaje atraviesa el suelo», Crítico, «Pablo (QA)», Switch (con logo) | ✅ |
| Escena congelada 3D | El fotograma exacto del fallo; se gira («Arrastra para girar la escena»), con etiquetas (Personaje en salto, roca_v3, Colisión ausente) | 🟡 Repetición ✅. Se simula hasta el fotograma N en el navegador; las etiquetas salen del estado de la simulación |
| Barrido de colisión | Volúmenes de colisión visibles; la superficie que falló en coral («Debió frenar aquí»); avance de −10 … 0 … +10 fotogramas | 🟡 La simulación expone sus colisionadores (cambio solo de interfaz de depuración; **no** cambia la física ni `REPLAY_VERSION`) |
| Cámaras | Jugador · Objeto · General, con órbita automática al fallo | Solo interfaz |
| Inspector temporal | Objeto seleccionado: posición, velocidad, «colisión activa: sí → no» en coral, a lo largo del tiempo | 🟡 Se saca volviendo a simular; se marca el cambio anómalo |
| Caja negra · últimos 60 s | 4 pistas alineadas: Juego (miniaturas), Mando («A → stick ↗ → L1»), Telemetría (FPS de 60 a 30), Config («daño_espada 40 → 65»). Línea coral del fallo, cabezal, marcas «−55 s colisión», «−24 s salto», «0 s fallo» y **anclas** | 🟡 Entradas ✅ (repetición) y config ✅. ⚪ FPS del cliente en el reporte (el SDK y el `BugReporter` guardan muestras de FPS); miniaturas renderizadas al vuelo |
| Instantánea | Build 1.4.2 · a3f9c21 · Config v12 (daño_espada 65) · Partida guardada: nivel 2 · «Switch · portátil · 61 % batería · 30 FPS» | 🟡 Build y config ✅. Partida y dispositivo en `client` (se amplía lo que envía el SDK) |
| Terminal | `gms reproduce --bug-id=402` → «Entorno reproducido en 8 s», con interruptores Modo depuración y Captura de logs | ✅ `gms reproduce`. 🟡 Las opciones pasan a ser flags de la CLI |
| Reproducir en mi PC | Botón violeta | 🟡 Enlace profundo (`gms://` o la orden copiada) |
| Estado compartido | «Jorge está reproduciendo este bug · revisando roca_v3» | ⚪ `gms reproduce` avisa a la API → evento SSE |
| Resumen de IA | **Hechos** (✓) e **Hipótesis** (?) separados, y «Pasos para reproducir» a partir de los eventos reales | ⚪ Capa de IA + motor de correlación |
| Bugs parecidos | Número **real**, por asset, plataforma o config | ⚪ Similitud por campos (y por texto con los embeddings que ya tenemos de CLIP o con la transcripción) |
| Enlaces | Commit a3f9c21 e «Incidente en el mapa del estudio» | 🟡 Commit ✅; el incidente sale de la pantalla 1 |
| Historial del bug | Reportado → reproducido → causa encontrada → arreglado | 🟡 Estados del bug ✅ (open / closed); falta ampliarlos y registrar quién y cuándo |
| **Realidad alternativa (B)** | «Cambiar condición: Config v12 → v11» → «Volver a simular». Pantalla dividida: «Lo que pasó · Config v12» y «Lo que habría pasado · Config v11», sincronizadas, con el veredicto «Con Config v11 el fallo NO ocurre · causa confirmada» | 🟡 Determinismo ✅ y versiones de config ✅. Se vuelve a simular en el navegador con la otra config; el veredicto se calcula al comparar los estados |
| Sala compartida | Cursores (PB, JG) y notas clavadas en la escena («Aquí falla») | ⚪ Canal de colaboración en directo; notas guardadas por bug |
| Reporte con un botón | 60 s grabados (incluidos los casi-fallos), marcas «aquí empieza» y «aquí ocurre», comprobación de integridad, nota de voz transcrita en local | 🟡 Reporte, repetición y Whisper ✅. ⚪ marcas de inicio y fallo, y comprobación previa al envío |
| Extras | Hipótesis verificables (escribir «la colisión desaparece al saltar» y comprobarlo contra los eventos grabados) y trayectorias de otros jugadores (líneas tenues) | ⚪ Consultas sobre la repetición; trayectorias agregadas (privacidad: anónimas y con un mínimo de grupo) |

**Correcciones**
- «Historial · Deshacer» (viene de LiveOps) → **«Historial del bug»**.
- «Bugs parecidos» con el número real (2 en una imagen y 1 en la otra).
- «30 FPS» en la tarjeta del dispositivo.
- «Cąja negra» y los textos cortados del menú.

---

## 5 · Despliegues y versiones

**Metáfora:** delta de versiones (río).

**Imágenes:**
- `05-despliegues-a-vista-normal`
- `05-despliegues-b-sala-guerra`
- Solo de apoyo: `05-despliegues-ref-concepto-delta`

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Delta de versiones | Un canal por plataforma, con su logo. Ancho = % de jugadores. Partículas proporcionales a los jugadores **en tiempo real** | ✅ releases, rollouts (%) y jugadores por versión |
| Dique de certificación | Bloquea las consolas hasta la aprobación: «1.4.2 en certificación · día 3 de 5 · aprobación estimada: jue 4 dic» | ⚪ `certifications` (envío, estado, fechas). La estimación sale del historial del estudio. Sony y Nintendo no tienen API pública: el estado se registra a mano o con la CLI |
| Ampliación escalonada con semáforo | «25 → 30 → 40 → 50 %»; semáforo verde / ámbar («faltan datos · espera 20 min») / coral | ✅ etapas del rollout y veredicto estadístico (`insufficient` = ámbar) |
| Cuarentena | La versión revertida pasa a un canal lateral coral, «Cuarentena · bloqueada», y no se puede volver a publicar por error | 🟡 La reversión automática ✅; falta la marca de cuarentena en la build y el bloqueo |
| Plan de recuperación | Por plataforma: Steam y Web «volver a 1.4.1 al instante»; consolas «interruptor de emergencia o parche corrector». Nunca promete un imposible | 🟡 Rollback ✅ (PC y Web); el interruptor sale de la pantalla 3 |
| Paridad | «Steam 1.4.2 y PlayStation 1.4.1 no pueden jugar juntos · juego cruzado afectado» | ⚪ Matriz de compatibilidad entre versiones (declarada por el juego) |
| Regresiones entre plataformas | «1.4.2: +40 % errores de memoria en Switch frente a PC» | 🟡 Métricas por versión y plataforma ✅; falta el tipo de error |
| Checklist de envío | Requisitos **configurados por el estudio** (los de Sony y Nintendo son confidenciales) y comparación con el último paquete aprobado | ⚪ |
| Calendario | Lanzamientos («Parche 1.4.3 · 12 dic»), ventana de silencio rayada (viernes por la tarde: confirmación extra) y efecto dominó al arrastrar fechas | ⚪ `release_calendar` y `quiet_windows` |
| Oleadas por región | Vista opcional del río dividido por regiones | ⚪ Región en la telemetría (aproximada, sin IP guardada) y en el rollout |
| Autopsia del rollback | Informe automático: causa probable, jugadores afectados y qué empeoró | 🟡 `rollout_checks` ✅, más el motor de correlación y la IA |
| Estado por plataforma | Panel con versión, % y tendencia | ✅ |
| «¿Podemos publicar hoy?» | Lo responde Ctrl+K | Capa de IA |
| Publicar / Rollback | Botones | ✅ |
| **Sala de guerra (B)** | «Sala de guerra · Lanzamiento 1.4.3 · T+00:42». Una tarjeta por plataforma con responsable (**foto**), estado y siguiente hito («Ana · 50 % · siguiente: 100 % a las 19:00»). Actividad en directo («Noelia aprobó ampliar Steam al 50 %»). «Lanzamiento sincronizado · 3 de 4 plataformas listas». Aviso de IA. «Mantener el plan» y «Pausar lanzamiento» | 🟡 La crónica y el SSE ✅. ⚪ `launches` (lanzamiento coordinado, responsables, hitos y espera sincronizada) |
| Extra · simulacro de día de lanzamiento | Lanzamiento acelerado con un problema incluido para practicar (game day), usando el generador de tráfico de la demo | ⚪ |

**Correcciones**
- «Todo en orden» muestra el **estado real** (por ejemplo «2 avisos»).
- En el lanzamiento sincronizado, PlayStation va **sin ✓**.
- Nada de donut.
- Switch en su rojo, pero sano y tranquilo (sin latido ni ⚠).
- Las fotos de la sala de guerra son las de cada persona (añadido 1).
- Datos coherentes: PlayStation bloqueada en el dique, Web en 1.4.1 · 100 % tras la reversión.

---

## 6 · Telemetría y jugadores

**Metáfora:** ciudad viva.

**Imágenes:**
- `06-telemetria-a-jugadores`
- `06-telemetria-b-simulacion`
- Solo de apoyo: `06-telemetria-ref-concepto-ciudad`

**Selector de 3 modos:** Jugadores · Infraestructura · Simulación. Además hay un interruptor de Dificultad.

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Ciudad 3D | Barrios = plataformas con logo; ventanas = jugadores; tráfico = eventos por segundo | ✅ jugadores por plataforma y eventos por minuto |
| Rendimiento por plataforma | «Switch 61.540 jug. · 30 FPS · 12 s · 0,4 %», con tendencia | 🟡 Jugadores y crashes ✅; FPS y tiempo de carga ⚪ (eventos `perf` del SDK) |
| **Jugadores** · ciudad fantasma | Edificios = niveles; las ventanas se apagan donde abandonan («Nivel 2 · −30 % de jugadores en Switch»). **Muy visible** | ⚪ Eventos `level_start` / `level_end` / `quit` en el SDK y en las demos, más un agregado de embudo por nivel |
| Jugadores · capa de dificultad | Muertes, reintentos y tiempo por nivel y plataforma | ⚪ mismos eventos |
| Jugadores · sesiones y regreso | Rápidas / medias / maratones (**sin barras**) y «Vuelven tras el evento: 62 %» | ⚪ Sesiones (inicio y fin) y regreso por id anónimo (HLL por día) |
| Jugadores · partidas en la nube | Núcleo central con pulsos desde los barrios: «Partidas guardadas hoy: 1,2 M · conflictos resueltos: 37» | ⚪ **No existe un servicio de partidas en la nube.** Mínimo honesto: API de guardado del SDK (`save` / `load` con versión y resolución de conflictos por versión), objetos en RustFS |
| **Infraestructura** · tráfico = ingesta | Calles atascadas si sube la latencia o la cola, comparado con lo normal para esa hora | 🟡 La ingesta en Go ✅; falta exponer la longitud del stream, la latencia p95 y la referencia por hora |
| Infraestructura · sonda por barrio | Rendimiento por plataforma, separando carga y combate | ⚪ eventos `perf` con fase |
| Infraestructura · seguir una petición | Clic en una calle → recorrido real por los servicios con su tiempo (OpenTelemetry) | ✅ Jaeger v2 (`/api/v3/traces`): la API lo consulta y lo devuelve |
| Infraestructura · muestreo adaptativo | Bajo carga, prioriza crashes y errores e indica el % muestreado | ⚪ en la ingesta (Go) |
| Infraestructura · previsión de la cola | «La cola se llenará en 6 minutos» (extrapolación) | ⚪ |
| **Simulación** · prueba escalonada | 500 → 1.000 → 2.000 → 5.000 → 10.000 jugadores simulados, con comportamientos (exploran / combaten / guardan partida) y punto de quiebre («Primer límite: 6.800 jugadores · la cola empieza a crecer») | 🟡 k6 en el perfil `load` ✅. ⚪ Lanzarlo desde la web: un servicio «laboratorio» que arranca k6 con escenarios por escalones y comportamientos, y devuelve los resultados en vivo |
| Simulación · control | Patrón de tráfico (Pico agresivo…), tasa de errores, retardo de red | ⚪ parámetros de k6 e inyección en la ingesta de pruebas |
| Simulación · apagón de servicio | Apagar de verdad un servicio en el entorno de pruebas y ver la recuperación («Servicio de partidas · apagado · recuperación automática en 4 s ✓») | ⚪ **Riesgo de seguridad**: no se da el socket de Docker a la API. Servicio «caos» aparte, con una lista cerrada de contenedores de prueba (decidido) |
| Simulación · separación de datos | «Tráfico simulado · no se mezcla con datos reales»: etiquetado y limpiado al terminar | ⚪ Marca `synthetic` en la ingesta, con claves de agregado aparte |
| Simulación · registro en vivo | «03:14:02 Servicio de partidas offline → iniciando autorrecuperación» | ⚪ SSE desde el laboratorio |
| Simulación · impacto en vivo (carga) | Jugadores 5.000 / 10.000 · errores de red 0,12 % · latencia p95 82 ms | ⚪ |
| IA con evidencias | «Abandono en Nivel 2 (Switch) · Evidencia: carga 4 s más lenta, +18 % de muertes» | Capa de IA sobre los agregados |
| Línea de tiempo de 24 h | Rebobinar la ciudad | 🟡 serie por minuto |
| Privacidad | Solo agregados, ids anónimos y tamaño mínimo de grupo | 🟡 La ingesta ya es anónima; falta aplicar el mínimo de grupo en la API |
| Extras | Perfiles de jugadores (exploradores, competitivos, coleccionistas, agrupados automáticamente) y rutas por el mapa del juego | ⚪ agrupación sencilla sobre agregados; rutas anónimas con un mínimo de grupo |

**Correcciones**
- La ciudad fantasma, muy visible.
- Sesiones y flujo de eventos en **dos paneles sin barras**.
- En Simulación, el panel de plataformas muestra **datos simulados etiquetados**.
- «Todo en orden» = estado real.
- Los colores siguen a los datos (Steam con 1,2 % no va en verde).
- «Lanzar prueba» está en el panel de la prueba de carga.
- Workers en unidades reales («4/4 sanos», no «2000/2000»).
- Erratas: «Últime actualización», «Estado en viio».
- «Insight de IA» → en español.

---

## 7 · Assets y revisiones

**Metáfora:** museo nocturno.

**Imágenes:**
- `07-assets-a-revision`
- `07-assets-b-optimizacion`
- Solo de apoyo: `07-assets-ref-concepto-museo`

**La pantalla con más backend hecho** (fase 5, bloque 1): glTF-Transform, ficha técnica, validador, revisión automática,
miniaturas, variantes por plataforma con LOD1/2 y KTX2/meshopt, presupuestos y semáforo, CLIP + pgvector,
revisión anclada, CLI `gms asset`.

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Museo 3D | Los assets reales en pedestales; el color de la luz es su fase. El asset en revisión, en el centro bajo el foco | ✅ (los GLB y las miniaturas se sirven ya) |
| Lista de assets | Pestañas Modelos · Texturas · Animaciones · Audio · UI. Fases «En progreso / En revisión / Cambios pedidos / Aprobado / En el juego». Logos de plataforma por asset. «Desbloquea a 3 personas» | 🟡 Modelos ✅. ⚪ texturas sueltas, animaciones, audio y UI como tipos de asset. ⚪ fase «En el juego» (ligada a una build). ⚪ prioridad por bloqueos (depende de las dependencias) |
| Comparación de versiones | v1 · v2 · v3. Silueta translúcida de la v2 sobre la v3, con la parte cambiada en violeta. Modo deslizador. **Medición automática**: «Hoja +21 % ✓ cambio cumplido» | 🟡 Versiones y diff de la ficha ✅. ⚪ Medición: comparar cajas envolventes por eje, y la petición «+20 %» guardada como objetivo medible en la revisión |
| Regla y escala | Silueta humana de 1,75 m y medición entre dos puntos | Solo interfaz |
| Marcas ancladas a la cámara | ① ② «Ver desde este ángulo» (y en animaciones, el fotograma) | ✅ revisión anclada (cámara). 🟡 fotograma |
| Comentarios de revisión | Con autor (**foto**) y hora | ✅ |
| Iluminación del juego | Estudio · Mazmorra · Exterior día · Combate | Solo interfaz (entornos HDR CC0 servidos por nosotros) |
| Presupuesto técnico | «Polígonos 12.480 / 15.000 ✓», «Textura 4K · demasiado grande para Switch» (logo) | ✅ |
| Dependencias | «Bloquea: Animación de ataque» | ⚪ `asset_dependencies` |
| Origen | «Subido desde Blender» | 🟡 La CLI y la web ya suben; falta el campo de origen (el exportador o un complemento de Blender lo envía) |
| Aprobar / Pedir cambios / Usar en la arena de LiveOps | Botones | ✅ las dos primeras. ⚪ la pasarela (pantalla 3, nivel 1) |
| Cadena de entrega | Concepto ✓ → Modelado ● → Texturas → Animación → Motor, «Responsable: Marcos». Al aprobar, avisa al siguiente. Fases configurables por estudio | ⚪ |
| Revisión automática | «pivote ✓ · escala ✓ · nombres ✓» | ✅ comprobaciones del worker |
| **Optimización (B)** · vista partida | Deslizador «Textura 4K» / «Textura 1K · Switch»: «−48 MB de memoria · las runas siguen legibles ✓» | ✅ variante por plataforma con memoria estimada |
| Matriz por plataforma | Logos, polígonos, texturas y tamaño frente al **límite** de cada plataforma | ✅ presupuestos y semáforo |
| Generar versión optimizada | LOD 0 · LOD 1 · LOD 2, más la configuración (reducir texturas, LOD, comprimir ASTC/BC) | ✅ variantes con LOD1/2 y KTX2. 🟡 opciones elegibles desde la web (`reprocess` con parámetros) |
| Mapa de densidad | Colorea la malla según dónde se concentran los polígonos | Solo interfaz (calculado en el navegador sobre el GLB) |
| Conjunto | «Guerrero + armadura + espada · 41.200 / 45.000 polígonos en Switch ✓» | ⚪ `asset_sets` y suma de las fichas |
| Vista previa «Ver en contexto» | | Solo interfaz |
| Búsqueda por descripción y parecidos | «Espada medieval azul», con CLIP local | ✅ `/assets/search` y `/similar` |
| Recorrido del museo | La cámara recorre los pedestales que necesitan decisión hoy | Solo interfaz |
| Extras | Rayos X (puntos de agarre y colisiones) y modo VR con WebXR (Meta Quest, sin instalar nada) | 🟡 Rayos X: nodos y extras del glTF. WebXR: solo interfaz |

**Correcciones**
- Logos de plataforma: siempre los 4 oficiales. **Nada de Xbox, cámara ni iconos tachados.**
- Los polígonos son los mismos en todas las plataformas; lo que cambia es el **límite** de cada una
  («12.480 de 10.000 en Switch ✗»).
- El conjunto es coherente con la espada.
- La silueta de la v2, claramente visible.
- «ambios pedidos» → «Cambios pedidos».
- «Nitendo» → «Nintendo Switch».
- «Activos del juego» → «Assets del juego».

---

## 8 · Conectar un juego

**Metáfora:** plano que cobra vida.

**Imágenes:**
- `08-conectar-a-juego-nuevo`
- `08-conectar-b-juego-existente`
- Solo de apoyo: `08-conectar-ref-concepto`

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Dos caminos | Pestañas «Juego nuevo» / «Juego existente» | — |
| Formulario | Nombre (15/50), motor Unity · Unreal · Godot con logos y «Detectado automáticamente», plataformas con logos | ✅ crear el juego (motor, repositorio, plataformas, entornos) |
| Plano que cobra vida | Las piezas se dibujan y se encienden al crearse: Entornos DEV / QA / PROD, Bóveda de secretos, Builds automáticas, SDK, Almacenamiento, Jugadores, Permisos de GitHub y el núcleo GMS. Después, **cada pieza se puede pulsar** para ver su configuración | 🟡 La creación ✅. ⚪ eventos por paso (los emite la API y llegan por SSE) |
| Detección automática | Motor y plataformas detectados desde el repositorio | ⚪ Lectura del repositorio público con la API gratuita de GitHub: `project.godot`, `ProjectSettings/ProjectVersion.txt`, `.uproject`, workflows |
| Comprobación previa | Git ✓, Godot 4.3 ✓, «Entorno QA · necesita atención» (ámbar). Tres estados: listo / atención / bloqueante | ⚪ |
| Configuración automática con tiempos | Entornos 12 s · claves 18 s · GitHub 21 s · compilación 25 s · SDK 28 s | 🟡 Entornos y claves ✅. ⚪ conectar GitHub y configurar la compilación (genera el workflow) |
| game.yaml sincronizado | Pantalla ↔ archivo, con validación línea a línea | 🟡 `gms init` ya escribe la configuración; falta un esquema compartido y un editor con validación |
| Terminal en directo | `gms init "Project Valkyrie"`, «Sincronizado con el plano en directo» | 🟡 La CLI ✅; falta que informe de cada paso a la API |
| Prueba de conexión | «Señal recibida del juego ✓ (12 ms)». Si falla, diagnóstico (red / entorno / SDK sin iniciar) y código para pegar | 🟡 La ingesta ve el primer evento; falta un endpoint de «ping» y el diagnóstico |
| Bóveda de secretos | Claves separadas dev · qa · prod, revocables, nunca en archivos ni en registros | ✅ claves por entorno, guardadas como hash y revocables. ⚪ secretos del estudio (tokens de GitHub, etc.): cifrados con age en PostgreSQL (decidido) |
| Permisos de GitHub | «Solo lectura de código · escribir builds · Permisos mínimos» | ⚪ GitHub App (gratis) con permisos mínimos |
| Listo en 28 s | «Infraestructura lista en 28 s · la primera build depende del motor» | — |
| Siguientes pasos | Subir el primer asset, Lanzar la primera build, Invitar al equipo (enlazan a las pantallas 7, 2 y 9) | ✅ |
| **Juego existente (B)** | Repositorio «Analizado ✓». «Detectado en tu proyecto»: Unity 2022 LTS, 3 workflows, 128 builds anteriores, Configuración remota: 46 parámetros. Plano con lo existente en sólido y lo nuevo de GMS en violeta discontinuo | ⚪ `gms import` y análisis del repositorio. Importar el historial (releases y tags de GitHub) y la config (JSON o YAML) |
| Plan de migración | «+4 piezas nuevas · ~2 cambios · 0 eliminaciones», «Revisar plan» (como el plan de Terraform), «Migrar por etapas» y «Cancelar» | ⚪ |
| Modo espejo | «Observando sin afectar a los jugadores» | ⚪ El SDK en modo solo lectura: GMS recibe telemetría pero no sirve config |
| Extras | `gms dev` (entorno local con un comando), informe del proyecto con IA e historial de la infraestructura | ⚪ |

**Correcciones**
- El aviso de QA aparece **antes** de crear y desaparece al resolverlo: no a la vez que «creados ✓».
- Pasos numerados 1-2-3-4-5.
- No se muestran a la vez «68 %» y «Listo»: primero el progreso, después el estado de listo.
- La tarjeta del juego lleva los 4 logos de plataforma (no Unity).
- En la B, la terminal muestra `gms import` con los pasos **pendientes** hasta pulsar «Migrar por etapas».

---

## 9 · Equipo, permisos y ajustes

**Metáfora:** edificio del estudio isométrico.

**Imágenes:**
- `09-equipo-a-accesos`
- `09-equipo-b-simulacro`
- Solo de apoyo: `09-equipo-ref-concepto-pestanas`

**Backend hecho en la fase 5, bloque 2:** miembros, roles, invitaciones por enlace, pases de freelance con juegos y
caducidad en RLS, matriz única de permisos, y crónica encadenada con su verificación.

| Elemento | Qué hace | Backend |
| --- | --- | --- |
| Edificio 3D | Plantas = departamentos (Producción, LiveOps, Programación, Arte, QA). Personas en su sala según su disponibilidad. Puertas con candado | 🟡 Roles ✅. ⚪ departamentos (zonas = grupos de permisos de la matriz) |
| Ascensor | Selector de plantas, también con teclado | Solo interfaz |
| 4 pestañas | Personas · Accesos · Auditoría · Infraestructura | — |
| Miembros | Foto, nombre, rol, «En línea» y «Acceso hasta 31 dic» | ✅. ⚪ presencia voluntaria; fotos del añadido 1 |
| Invitar por email | «+ Invitar por email» | 🟡 Invitación por enlace ✅; el envío de correo se valora con un SMTP gratuito (si no, se copia el enlace, como ahora) |
| Pase de freelance | «Sara · Animaciones del jefe final · hasta 31 dic · solo Arte y Blender». Al caducar se revoca solo y sus entregas pasan al estudio | ✅ juegos y fecha. 🟡 falta el «encargo» (texto) y el traspaso de entregas |
| Kit de bienvenida | Plantilla por rol con accesos, conexiones y lista de pasos | ⚪ |
| Salida segura | Revoca todo y reasigna el trabajo pendiente sin borrar la autoría | 🟡 Quitar al miembro ✅ (la crónica primero); falta reasignar |
| Simulador de accesos | Elegir rol o persona → el edificio ilumina en cian lo que abre, y lo cerrado queda **en gris**. «Artista → Director/a: + aprobar assets» | ✅ la matriz (`GET /v1/permissions`) lo calcula. Solo interfaz |
| Guardián de producción | Reglas de aprobación por acción crítica: «Publicar en producción · 2 aprobaciones: Jorge ✓ · Noelia (pendiente)», con llaves de colores | 🟡 La doble llave de LiveOps ✅. ⚪ reglas configurables y aplicadas también a publicar builds |
| Limpieza de permisos | «2 accesos sin usar en 30 días · Revisar» | ⚪ último uso por miembro y permiso (sin vigilar a las personas: solo si usó el permiso) |
| Crónica del estudio | Acciones sobre recursos, encadenadas: «Registro verificado ✓ · sin manipulaciones» | ✅ `audit` y `audit/verify` |
| Recibos de aprobación | Cada aprobación ligada a la versión exacta; si cambia, hay que aprobar otra vez | 🟡 Las aprobaciones de config van por versión ✅; ⚪ assets (sha256) y regla general |
| Aviso de desviaciones | Permisos o reglas cambiados fuera de lo acordado | ⚪ |
| Almacenamiento | «18,4 de 25 GB», por tipo (Builds 12,6 · Assets 3,8 · Audio 1,2 · Logs 0,8), con reglas de conservación | 🟡 Los tamaños están en la base. ⚪ cuota por estudio y reglas de conservación (la limpieza automática de builds antiguas) |
| Simulador de limpieza | «Conservar 5 builds → liberas 4,2 GB» | ⚪ |
| Salud de las conexiones | Discord, GitHub, Blender, Godot, IA local (Ollama), con su estado **real** y qué deja de funcionar («Ollama apagado → detective de errores no disponible») | ⚪ Comprobación periódica. Sin la integración real no se pinta «Conectado» |
| **Simulacro (B)** | «Simulacro · no se cambia nada real». Elegir persona → «Simular cuenta comprometida» → candados **abiertos en coral** en lo alcanzable y cerrados en lo protegido. «Podría tocar: 3 zonas · 0 en producción (doble llave ✓)» | ✅ matriz y pases. Solo interfaz y un cálculo |
| Reglas de acceso | «Doble llave para publicar en producción» | 🟡 |
| Tecnología | Keycloak para las identidades; Open Policy Agent queda como mejora futura | ✅ |

**Correcciones**
- Plantas sin acceso: atenuadas, pero conservando su color de neón (Darío, 7 dic 2026; antes «en gris»).
- En el simulacro, candado abierto coral = alcanzable.
- La crónica registra acciones sobre recursos, **nunca «X accedió a…»**. Esto incluye «Javier accedió a Programación»
  en la B y también **«Sara se conectó al estudio»** en el registro de la A, que tampoco es una acción sobre un recurso.
- El cartel del edificio: «Estudio Cronos», no «Cronos Studio».
- El color de cada conexión coincide con su estado.

---

## 10 · Portada

**Metáfora:** elenco de personajes originales.

**Imágenes:**
- `10-portada-a-hero-elenco` (arriba)
- `10-portada-b-estudio-en-una-pantalla` (sección Producto)
- `10-portada-c-viaje-de-una-build` (sección Cómo funciona)

**Lo que ya hay:** la portada provisional (`Landing.tsx` + `landing.ts`), que no carga el panel ni Three.js.

| Sección | Contenido | Backend |
| --- | --- | --- |
| Menú superior | Logo GMS · Producto · Cómo funciona · Arquitectura · Sobre mí · «Iniciar sesión» · GitHub | — |
| Portada (A) | Elenco original (caballero, gólem de cristal, soldado sci-fi rediseñado, héroe de plataformas rediseñado, piloto, maga, mascota, hacker). Titular «Del primer commit al jugador.» con degradado en la última palabra. Nombre completo «GMS · Game Management System architected for Pipeline Integration of Upcoming Titles». «Probar demo · sin registro», «Ver el código» y logos de plataforma | La imagen del elenco es arte nuestro (generado) → `public/` en WebP con capas para el parallax |
| Producto (B) | «Todo el estudio en una pantalla.»: las 6 metáforas orbitando el logo, con una explicación corta de cada pantalla | — |
| Cómo funciona (C) | «El viaje de una build.»: commit → reactores → LiveOps → delta a Steam / PlayStation / Switch / Web → ciudad de jugadores | — |
| Arquitectura | Plano interactivo de GMS: al pasar el ratón, qué es cada pieza y por qué esa tecnología | Contenido en `landing.ts` (enlaza a los ADR) |
| Sobre mí | Tu foto, perfil, LinkedIn, GitHub y contacto, con una línea de tiempo de cómo se construyó el proyecto | Datos que pasa Darío antes del bloque 6.3 |
| Pie | «Steam, PlayStation y Nintendo Switch son marcas de sus respectivos propietarios. GMS no está afiliado a ellas.» | — |
| Modo reclutador | «Tengo 2 minutos»: recorrido guiado automático por lo mejor de GMS, con frases cortas | Se hace en el **último bloque**, porque recorre las pantallas ya terminadas |
| Parallax | Los personajes se mueven a distinta velocidad con el ratón (respetando la reducción de movimiento) | — |
| Insignias de calidad reales | Cobertura de tests, último resultado de carga («aguanta X jugadores»), rendimiento de la web: actualizadas solas | ⚪ La CI publica un `insignias.json` (en GitHub Pages o como artefacto) que la portada lee. **Nada de cifras escritas a mano** |

**Correcciones**
- «GAME MANAGEEMNT SYSTEM» → «Game Management System».
- Etiquetas de la imagen B sin sentido: «Mundo · Biomas», «Río Delta · Economía · Recursos · Nodes»,
  «Jugadores · Playtest». Irán los nombres reales de cada pantalla (Mapa del estudio, Pipeline de builds, LiveOps,
  Despliegues y versiones, Telemetría y jugadores, Equipo).
- Las afirmaciones de la imagen C («Escalabilidad real · Indie · AA · AAA») solo se ponen si hay pruebas que las
  respalden. Si no, se cambian por las insignias reales.
- Botón principal en #6a58f0, por contraste AA.

---

## Añadidos del 4 dic (`anadidos.md`)

### A1 · Fotos de perfil reales en toda la app

| Qué | Cómo | Backend |
| --- | --- | --- |
| Foto al iniciar sesión | Claim `picture` de OIDC. Keycloak lo pasa al token con un *mapper* de atributo por cada proveedor (Google lo da tal cual; GitHub, Microsoft, Discord y GitLab, con su campo propio) | ⚪ |
| Copia pequeña en RustFS | La API la descarga una vez, la reduce (256 px, WebP) y la sirve desde GMS. Así los navegadores del equipo no piden nada a Google | ⚪ `users.avatar_key` (migración) |
| Cambiar o subir otra | En «Mi perfil» | ⚪ endpoint de subida con límite de tamaño y tipo |
| Sin foto | Iniciales con un **color de persona** (paleta propia, nunca colores de estado) | Solo interfaz |
| Dónde aparece | Barra superior, equipo, edificio, cursores, sala de guerra, crónica, comentarios del museo, «Jorge está reproduciendo…» | Un único componente `Avatar` |
| Borrar | Al borrar la cuenta se borra la foto | ⚪ **«Borrar mi cuenta» no existe todavía**: entra aquí (último propietario → no se deja, como ahora) |

### A2 · Inicio de sesión con Google, GitHub, Microsoft, Discord y GitLab

| Qué | Cómo |
| --- | --- |
| Google, GitHub, Microsoft, GitLab | Proveedores de serie de Keycloak (identity brokering) |
| Discord | **Keycloak no lo trae de serie.** Hay que usar una extensión libre de la comunidad (proveedor Discord) o un proveedor OAuth2 configurado a mano; se decide en el bloque, con ADR |
| Email y contraseña | Se queda |
| Steam (extra) | OpenID 2.0: necesita un proveedor propio (extensión Java). Se hace al final si sobra tiempo |
| Apple y Epic | Fuera (Apple exige una cuenta de desarrollador de pago) |
| Vincular proveedores | Flujo «primer inicio con proveedor»: si el email coincide con una cuenta existente, se pide confirmar (verificando el email) antes de vincular. En «Mi perfil», la lista de cuentas vinculadas |
| Secretos | Los client secrets van en `infra/.env` (**nunca en git**). El realm de ejemplo trae los proveedores **desactivados**. Si faltan las variables, el botón no se enseña |
| Lo que tienes que hacer tú | Crear la app OAuth gratuita en cada proveedor (te dejaré los pasos y las URL de retorno exactas). Yo no puedo crear cuentas por ti |

### A3 · Avatares realistas de personas inventadas para la demo

- Personas: Noelia, Jorge, Marcos, Javier, Pablo, Sara, Lucía, Ana, Rafa, y el invitado de «Probar demo»
  (que elige uno de varios al entrar).
- **Personas ficticias generadas con IA**, nunca fotos de gente real ni de famosos. Mismo estilo: retrato, fondo
  oscuro, luz suave. Diversas.
- Yo no genero imágenes: te paso un prompt por persona para ChatGPT o Gemini, con estilo fijo. Tú las generas y
  yo las recorto y optimizo (512 px → WebP, menos de 40 KB).
- Van en `apps/web/public/avatars/`, con un `CREDITOS.md` que dice que son personas ficticias generadas.
- La demo siembra a esas personas con su avatar.

---

## Tema de Keycloak en estilo GMS y en español

| Qué | Detalle |
| --- | --- |
| Páginas | Iniciar sesión, registrarse, recuperar contraseña, verificar email, vincular cuenta (confirmación), errores y caducidad de sesión |
| Estilo | El sistema visual de GMS: fondo #0A0C11, paneles de cristal, Inter servida desde GMS, violeta accesible y logo de GMS. Botones de proveedor con **su logo oficial** |
| Idioma | `es` por defecto. Mensajes propios en `messages_es.properties`, revisados: nada de traducciones a medias |
| Técnica | Tema de login propio en FreeMarker + CSS, extendiendo el tema base de Keycloak (sin herramientas de compilación nuevas). Keycloakify queda como alternativa si hiciera falta React; ADR en el bloque |
| Comprobación | Captura de cada página, axe, y prueba de inicio de sesión de punta a punta con Playwright (email y contraseña; los sociales se prueban a mano con tus apps OAuth) |
| Correo | Las plantillas de email de Keycloak (verificar y recuperar), en español y con el estilo de GMS |

---

## Transversal (se construye dentro del primer bloque que lo necesite)

| Pieza | Para qué pantallas | Plan |
| --- | --- | --- |
| **Sistema visual y marco** | Todas | Tokens CSS (colores, tipografía, espacios, radios, brillos), Inter autoalojada, componentes (panel de cristal, chip, tecla, píldora, botón, dial, interruptor con tapa, línea de tiempo, avatar) y marco común. Bloque 6.0 |
| **Motor de escenas 3D** | 1-7, 9 | Base Three.js compartida, cargada en diferido por pantalla: cámara con vuelos, órbita y cubo de vista, posprocesado ligero (bloom), reducción de movimiento y Vista 2D, presupuesto de rendimiento (60 fps en tu RTX y degradación elegante en equipos lentos) |
| **Capa de IA** | 1-6, 8 | `app/ai.py`: Ollama local (si está encendido) → Gemini, capa gratuita, de respaldo → sin IA, con un texto determinista a partir de los datos. La IA **solo redacta** lo que devuelve la API (nunca cifras propias). Separa hechos de hipótesis y cita las fuentes. A Gemini solo le llegan agregados, nunca datos personales. ADR |
| **Motor de correlación** | 1, 2, 4, 5 | Busca qué despliegues y cambios de config ocurrieron justo antes de un incidente → «causa probable» con confianza (por cercanía temporal, coincidencia de plataforma y versión, y magnitud del cambio) y las fuentes. Tests con casos sembrados |
| **Incidentes** | 1, 4, 5 | Tabla `incidents`: se abren con las reversiones automáticas y con los picos de crashes, y se cierran al volver a lo normal |
| **Colaboración en directo** | 1, 3, 4 | WebSocket en la API + Redis pub/sub: presencia, cursores, láser y edición simultánea. Los cursores no se guardan; las notas, sí |
| **Datos de la demo** | Todas | Ampliar `demo.py` con ejecuciones de pipeline, incidentes, eventos, experimentos, certificaciones, niveles y sesiones, todo **determinista** y con la fecha relativa a «ahora» (lección de la fase 5: nada en el futuro). Restablecimiento nocturno como hoy |
| **SDK** | 3, 4, 6, 8 | `@gms/sdk`: variante de experimento, interruptores por plataforma, sesiones, niveles, `perf` (FPS y cargas), guardado en la nube, ping de conexión, modo espejo |

---

## Orden de construcción

Pequeños bloques, cada uno con **una pantalla, o un estado A/B de una pantalla, terminado y comprobable**. El orden
va de lo que ya tiene backend a lo que más backend nuevo necesita. El **Mapa del estudio** va al final, porque reúne
todo lo demás (incidentes, correlación, fantasmas, colaboración, IA).

**Cambio de orden (4 dic 2026, Darío):** la **portada (6.3) pasa a ser el último bloque, justo antes del cierre**.
Conserva su número para no reescribir referencias ni commits, pero va después del 6.23. Así enseña las pantallas ya
terminadas (capturas reales, no las provisionales) y el «Sobre mí» puede esperar a los datos de Darío sin frenar nada.
Orden real: 6.0 → 6.1 → 6.2 → 6.4 → 6.5 → … → 6.23 → **6.3** → 6.24.

**Cambio de calidad (4 dic 2026, Darío) — ADR 0017:** todas las pantallas deben quedar **casi idénticas** a sus imágenes
asentadas, sin perder la interacción.
- **Cámara fija (9 edificio, 7 fondo del museo, 10 portada):**
  - escena fotorrealista en Blender (Cycles, RTX 5070), con el mismo ángulo y encuadre que la imagen;
  - personas animadas de Mixamo;
  - vídeo en bucle, máscaras por planta o zona, anclas JSON y primeros planos por planta;
  - la web pone encima estados, candados, colores por rol, simulacro y clics.
- **Giran o reaccionan en directo (1, 2, 3, 5 y 6):**
  - modelos y escenas preparados en Blender, con la luz horneada en Cycles (lightmaps y PBR);
  - exportados a glTF para Three.js, con bloom, reflejos, luces emisivas y personas animadas encima.
- **Ascensor de la pantalla 9:**
  - de cristal y con neones, en el lateral del edificio, renderizado como capa aparte;
  - el panel «Departamentos» hace de botonera, y también funciona con el teclado;
  - la cabina sube o baja con aceleración realista, las puertas se abren con un brillo, la cámara se acerca y la planta
    se ilumina;
  - la pantallita de la cabina muestra el número y el nombre de la planta.

Primer bloque con la técnica nueva: **6.4b**, el edificio y el ascensor, rehechos con comparación lado a lado.
Los bloques ya cerrados (6.0–6.5) se revisan con la misma vara en el bloque de cada pantalla que los toque.

| Bloque | Qué queda terminado | Cómo se comprueba |
| --- | --- | --- |
| **6.0** ✅ · Cimientos visuales y marco | Tokens, Inter, componentes base, barra superior (con campana de avisos) y menú lateral como en las imágenes, cabecera de pantalla con cambio de pantalla, barra de comandos con grupos y atajos. Las pantallas provisionales ya viven dentro del marco nuevo | El marco al lado de las 9 imágenes de la app; axe; la portada sigue sin cargar el panel |
| **6.1** ✅ · Personas (A1 + A3) | Avatares de la demo, fotos de perfil (claim, copia, subida, iniciales con color de persona) y «Borrar mi cuenta» | Iniciar sesión → tu foto en la barra; subir otra; la demo con sus caras; borrar la cuenta borra la foto |
| **6.2** 🟡 · Acceso (A2 + tema de Keycloak) | Tema GMS en español y proveedores sociales (Discord con su ADR) | Capturas de cada página, axe, inicio de sesión de punta a punta; tú pruebas cada proveedor con tus apps OAuth |
| **6.4** ✅ · Pantalla 9 · A (Personas y Accesos) | Motor de escenas 3D y Vista 2D, edificio, ascensor, simulador de accesos, guardián, pase, kit de bienvenida, salida segura, limpieza de permisos y presencia voluntaria | Captura frente a `09-a`; el simulador coincide con la matriz (test); un freelance sigue sin ver Equipo |
| **6.4b** ✅ · Pantalla 9 · Edificio renderizado (ADR 0017) | Edificio de Blender igual a la imagen, con personas de Mixamo en bucle, máscara, anclas y primeros planos; ascensor de cristal que viaja con aceleración realista; la web pone encima el nombre del estudio, los letreros, el equipo real y los estados | Comparación lado a lado con `09-a` y su checklist; un estudio nuevo («Estudio Noelia») ve su nombre y su equipo. **Asentado (7 dic 2026)** |
| **6.5** ✅ · Pantalla 9 · B (Auditoría, Infraestructura y Simulacro) | Simulacro, crónica verificada, recibos, desviaciones, almacenamiento con cuotas y limpieza, y salud de las conexiones | Captura frente a `09-b`; romper un hash a propósito en la base de pruebas → «manipulada» |
| **6.6** · Pantalla 7 · A (Museo y revisión) | Museo 3D, tipos de asset, comparación medida, regla, iluminación, cadena de entrega, dependencias y prioridad, origen y recorrido | Captura frente a `07-a`; pedir «+20 %» y subir la v3 → «✓ cambio cumplido» |
| **6.7** · Pantalla 7 · B (Optimización) | Vista partida, matriz, generar versión optimizada con opciones, mapa de densidad, conjuntos, rayos X y WebXR | Captura frente a `07-b`; generar la variante de Switch y ver el ahorro real |
| **6.8** · Pantalla 3 · A (LiveOps, edición segura) | Arena de combate determinista, diales, dependencias, validación, interruptores por plataforma, doble llave, eventos con reloj, despliegue gradual de config con escudo, barrera de versiones, edición simultánea, lectura de impacto y rebobinado. **Aquí nace la capa de IA** | Captura frente a `03-a`; 40 → 65 → el combate dura menos de verdad; el escudo revierte solo |
| **6.9** · Pantalla 3 · B (Duelo A/B) | Experimentos con reparto determinista, grupo de control, ganadora con prueba estadística y director de orquesta | Captura frente a `03-b`; la demo llega a «Ganadora probable» con datos simulados etiquetados |
| **6.10** · Arena nivel 1 (pantallas 3 + 7) | Importador de personajes del museo, mapeo de animaciones y valores, y «Usar en la arena de LiveOps» | Subir un personaje CC0 cualquiera, asignar animaciones y verlo luchar en LiveOps en un minuto |
| **6.11** · Pantalla 5 · A (Delta) | Río, dique con certificación, semáforo, cuarentena, plan de recuperación, paridad, regresiones, checklist de envío, calendario con ventana de silencio y efecto dominó, regiones y autopsia. **Aquí nacen los incidentes y el motor de correlación** | Captura frente a `05-a`; una reversión automática de la demo deja la versión en cuarentena y genera su autopsia |
| **6.12** · Pantalla 5 · B (Sala de guerra) | Lanzamientos coordinados, responsables con foto, actividad en directo, espera sincronizada y simulacro de día de lanzamiento | Captura frente a `05-b`; lanzar el simulacro en la demo |
| **6.13** · Pantalla 4 · A (Investigación) | Escena congelada, barrido de colisión, cámaras, inspector temporal, caja negra con FPS y anclas, instantánea, estado compartido, hechos e hipótesis, pasos, bugs parecidos e historial del bug | Captura frente a `04-a`; con un bug real de la demo, la caja negra cuadra con la repetición (test) |
| **6.14** · Pantalla 4 · B (Realidad alternativa) | Volver a simular con otra config en pantalla dividida y veredicto, sala compartida (**aquí nace la colaboración en directo**), reporte con un botón con marcas, hipótesis verificables y trayectorias | Captura frente a `04-b`; dos navegadores ven sus cursores; v12 falla y v11 no, en la demo |
| **6.15** · Pantalla 2 · A (Fallo en directo) | Ejecuciones y pasos, informador de la CLI y de GitHub Actions, simulador de la demo, reactores con todas sus animaciones, temperatura, tuberías con peso, reintentos, cámara, detective, consola de reparación y ETA | Captura frente a `02-a`; una ejecución real desde la CLI y un fallo sembrado en la demo |
| **6.16** · Pantalla 2 · B (Comparar y promover) | Eco de la build anterior con deltas, panel de comparación, anillo del canary, checklist que bloquea, promover y rollback animados; sonido, recorrido y replay de la ejecución | Captura frente a `02-b`; la checklist bloquea con un tamaño fuera del límite |
| **6.17** · Pantalla 6 · A (Jugadores e Infraestructura) | Ciudad, ciudad fantasma, dificultad, sesiones, partidas en la nube, ingesta, sonda, seguir una petición, muestreo adaptativo, previsión de la cola, mínimo de grupo, perfiles y rutas | Captura frente a `06-a`; clic en una calle → traza real de Jaeger |
| **6.18** · Pantalla 6 · B (Simulación) | Laboratorio de carga escalonada con k6, control, apagón con el servicio de caos, separación de datos, registro en vivo y punto de quiebre **medido** | Captura frente a `06-b`; una prueba real en tu PC con su punto de quiebre; los datos sintéticos no aparecen en el modo Jugadores |
| **6.19** · Pantalla 8 · A (Juego nuevo) | Plano vivo pulsable, detección, comprobación previa, game.yaml sincronizado, terminal en directo, prueba de conexión con diagnóstico, bóveda, GitHub App y `gms dev` | Captura frente a `08-a`; `gms init` en la terminal y el plano dibujándose a la vez en la web |
| **6.20** · Pantalla 8 · B (Juego existente) | `gms import`, análisis del repositorio, plan de migración, migrar por etapas, modo espejo, informe con IA e historial de la infraestructura | Captura frente a `08-b`; importar un repositorio público de Godot |
| **6.21** · Pantalla 1 · A (Mapa del estudio) | Terreno, grietas, caminos, foco, rastreo de la causa, fantasma, fijados, colaboración, cubo y minimapa, línea de 24 h, alerta, leyenda, capas, radio de impacto, Modo TV, Vista 2D, cintas de abandono y sonido | Captura frente a `01-a`; un incidente de la demo traza su causa hasta el commit y el cambio de config |
| **6.22** · Pantalla 1 · B (Barra de comandos) | Ctrl+K con IA en toda la app: línea de la noche, miniatura en vivo, confianza, fuentes, acciones con atajos y «¿podemos publicar hoy?» | Captura frente a `01-b`; «¿qué ha pasado esta noche en Switch?» responde con datos reales de la demo |
| **6.23** · Arena niveles 2 y 3 | Build web del estudio dentro del holograma, y retransmisión WebRTC desde tu PC (la versión de PC del minijuego) | Una build web subida juega en LiveOps; una retransmisión desde tu PC se ve en otro navegador |
| **6.3** · Pantalla 10 · Portada (se hace la penúltima) | Hero A, Producto B (con capturas de las pantallas ya terminadas), Cómo funciona C, Arquitectura interactiva, Sobre mí, pie, parallax e insignias reales | Capturas frente a las 3 imágenes; Lighthouse; la portada no carga ni el panel ni Three.js |
| **6.24** · Cierre | Modo reclutador «Tengo 2 minutos», Steam como proveedor (extra), repaso de las 10 pantallas frente a las imágenes, rendimiento y accesibilidad de todo, `CLAUDE.md`, fase 6 cerrada | Recorrido completo de la demo y capturas de las 10 pantallas, una al lado de otra con las imágenes |

---

## Decisiones (4 dic 2026)

Respuestas de Darío a las preguntas del plan:

1. **Subtítulo del pipeline:** «Del commit al jugador» (no «De tu commit a la cancha»).
2. **IA de respaldo:** Gemini (capa gratuita) cuando Ollama está apagado, **solo con datos agregados**. Si no hay
   ninguna de las dos, texto determinista a partir de los datos.
3. **Apagón de servicio:** servicio de caos aparte, con una **lista cerrada** de contenedores de prueba. La API no
   toca Docker.
4. **Secretos del estudio:** cifrados con **age** en PostgreSQL (sin OpenBao ni Infisical).
5. **Avatares y elenco:** prompts en `docs/fase-6-prompts.md`; Darío genera las imágenes y yo las recorto y
   optimizo.
6. **Sobre mí:** Darío pasa sus datos antes del bloque 6.3 (que ahora va el penúltimo, antes del cierre).
7. **«Assets del juego»** (no «Activos del juego»).

Ajuste de orden: el **motor de escenas 3D** y la **Vista 2D** nacen en el bloque 6.4 (el edificio, la primera
pantalla 3D), no en el 6.0, para no dejar código sin usar ni sin probar con una pantalla de verdad.

### Bloque 6.1 hecho (4 dic 2026): lo que cambió respecto al plan

- **Retratos de la demo en `services/api/app/demo_avatars/`**, no en `apps/web/public/avatars/`: la siembra los guarda
  como cualquier foto de perfil (misma URL, misma caché, mismo recorte a 256 px) y, si falta un archivo, esa persona
  sale con sus iniciales sin pedir nada que dé 404. Retratos generados por Darío el 4 dic (originales en
  `docs/imagenes-generadas/`, fuera de git; WebP de 512 px y menos de 40 KB). **Elena pasa a llamarse Noelia** en la
  demo y en todos los textos de las pantallas (doble llave, crónica, sala de guerra, guardián de producción…).
- **Equipo de la demo ampliado**: Jorge (administración), Javier y Ana (desarrollo), Pablo (QA) y Rafa (arte), además
  de Lucía, Marcos, Noelia y Sara.
- **Elegir cara de invitado al entrar en la demo** pasa al bloque 6.3 (es parte de la portada). Hoy el visitante lleva
  `invitado-1` si existe. Es una cuenta compartida: no sube fotos ni se borra.
- **«Borrar mi cuenta»** deja la fila anónima («Cuenta borrada»), porque la crónica encadenada apunta a ella. Los
  estudios donde no queda nadie más se borran enteros; si eres el último propietario de un estudio con gente, no se
  deja. Después, Keycloak borra el inicio de sesión con su acción `delete_account`, que pide la contraseña otra vez.
  Los nombres que ya están dentro de la crónica no se pueden reescribir sin romper los hashes: se avisa antes.
- **El mapper del claim `picture` de cada proveedor** va con los inicios de sesión sociales (6.2). La API ya importa
  la foto: solo desde Google, GitHub, Discord, GitLab y Gravatar, por https y sin seguir redirecciones.
- De paso se corrigió una carrera antigua: en el primer inicio de sesión, `/v1/me` y `/v1/studios` llegaban a la vez,
  las dos creaban el usuario y una fallaba con un 500. Ahora se usa `INSERT … ON CONFLICT DO NOTHING`.

### Bloque 6.2 (4 dic 2026): lo que cambió respecto al plan

- **Discord y GitLab con el proveedor OIDC genérico** de Keycloak, no con la extensión comunitaria de Discord: Discord
  publica su configuración OIDC, la extensión no se publica desde 2024 y el GitLab de serie no deja importar la foto
  (ADR 0014).
- **Microsoft no trae foto**: Graph la da como binario, no como URL. Esas cuentas suben la suya o van con iniciales.
- **Correo en local con Mailpit** (`http://localhost:8025`): se activan «¿Has olvidado la contraseña?» y confirmar el
  email al registrarse. En producción, cualquier SMTP gratuito con `GMS_SMTP_*`.
- **Cuentas vinculadas en «Mi perfil»** con la API de cuenta de Keycloak y su enlace firmado de vinculación. No se deja
  quitar la última forma de entrar.
- Textos: las 460 claves de acceso y las 59 de correo, revisadas (de «tú»). La CI comprueba que no falte ninguna contra
  el JAR de Keycloak.
- Comprobado con Playwright (capturas en `capturas/6.2/`, axe sin fallos en todas):
  - registro → correo de verificación en Mailpit → dentro;
  - recuperar la contraseña → entrar con la nueva;
  - error de contraseña, error genérico, inglés, móvil y movimiento reducido;
  - «Vincular» llega al proveedor (firma aceptada por Keycloak).
- **Pendiente de Darío:**
  - crear las apps OAuth (`docs/operaciones/proveedores-de-acceso.md`) y probar cada proveedor;
  - comprobar la confirmación de vincular cuentas (`login-idp-link-confirm`), que sin un proveedor real no se puede
    provocar.


### Bloque 6.4 (4 dic 2026): lo que cambió respecto al plan

- **Motor de escenas 3D** (`apps/web/src/scene/engine.ts`) y **Vista 2D** nacen aquí, con el edificio. El edificio es
  procedural (sin modelos) y se descarga aparte (`Building3D`, 13 KB más Three.js): la portada sigue sin Three.js.
- **Edificio con vida** (revisión del 4 dic): neones de color por planta (Producción violeta, LiveOps rosa,
  Programación verde, Arte azul, QA morado), interiores iluminados con mesas, sillas, dos monitores por puesto con el
  trabajo de cada departamento, personas sentadas con su foto, plantas dentro, en los balcones y en la azotea, y
  azotea con cartel enmarcado en neón, torre de antenas en celosía con balizas, parabólica y máquinas. En el
  simulador, la planta que abres conserva su color; la que solo ves, en gris, y la cerrada, en gris oscuro. Piezas
  repetidas en mallas instanciadas (una llamada de dibujo por tipo).
- **Plantas = zonas de la matriz de permisos** (`ZONES` en `app/permissions.py`): Producción, LiveOps, Programación,
  Arte y QA. El simulador y el edificio usan el mismo cálculo que la API: un fixture compartido lo comprueba en pytest
  y en vitest. Los propietarios y los administradores trabajan en la planta de Producción. LiveOps no tiene residentes:
  es una planta de permisos.
- **Equipo de la demo:**
  - **Noelia pasa a administración** («Directora creativa»).
  - **Sara es la freelance** («Animaciones del jefe final», solo Cripta Cronos, 27 días).
  - Paula tiene un pase caducado.
  - **Iván sale de la demo.**
  - Ana y Pablo tienen Arte sin usar: son los «2 accesos sin usar en 30 días».
- **Guardián de producción** de verdad: con doble llave, un despliegue a prod espera la aprobación de otra persona
  (estado `awaiting`). La demo trae uno pendiente: Jorge con Cripta Cronos 0.4.0 en Steam.
- **Almacenamiento y conexiones se adelantan** con los servicios internos: Keycloak, RustFS, correo, IA local y Jaeger,
  comprobados de verdad. Discord, GitHub, Blender, Godot y Ollama aparecerán cuando exista su integración: nunca se
  pinta «Conectado» sin comprobarlo.
- La comprobación de conexiones destapó un fallo: el worker de IA devolvía 500 en todas sus rutas (la telemetría nativa
  de FastAPI). Arreglado.
- **Invitar por email** (opcional) además del enlace, con un **encargo** que la persona ve en su **kit de bienvenida**.
  Los pasos automáticos del kit se marcan solos al hacerlos.
- **Salida segura**: los assets cambian de responsable, no de autor. Los pases caducados entregan sus assets a quien
  invitó.
- Comprobado con Playwright a 1440×810 (`capturas/6.4/`):
  - axe sin fallos en 3D y en 2D;
  - movimiento reducido;
  - las cuatro pestañas;
  - dar la segunda llave como visitante, la limpieza («Se queda como está») y el plan de salida segura.
- Pendiente para el 6.5 (pantalla 9 · B): simulacro de brecha (la planta en coral = alcanzable ya está en el
  edificio), Auditoría e Infraestructura con su diseño propio (hoy son la crónica y los detalles en la columna
  izquierda).

### Bloque 6.5: lo que cambió

- **Simulacro** como modo de la pantalla:
  - botón rojo junto a las pestañas, o `?simulacro`;
  - elige una cuenta (por defecto alguien de desarrollo conectado: Javier en la demo);
  - enseña en coral las plantas que alcanzaría sola y en gris las protegidas;
  - dice «Podría tocar: N zonas · M en producción (doble llave ✓)»;
  - no cambia nada ni escribe en la crónica.
  - Añadido que no estaba en la imagen: avisa de la **escalada** (quien puede invitar podría darse la segunda llave con
    otra cuenta suya).
- **Pestaña Auditoría:** crónica completa a la izquierda; a la derecha, el sello de la crónica («Registro verificado ✓» o
  «manipulado en #N»), los **recibos de aprobación** atados a la huella sha256 y las **desviaciones** respecto a los
  accesos acordados («Darlos por buenos»).
- **Pestaña Infraestructura:**
  - almacenamiento por tipo y conexiones con qué deja de funcionar si caen;
  - **simulador de limpieza**: conservar 3, 5, 10 o 20 builds; guardarlo como regla o «Liberar ahora».
  - Lo publicado y lo que se está desplegando nunca se libera.
  - Una build liberada queda como `purged` (web: «Liberada»; CLI: «liberada») y no se puede desplegar.
- La demo trae accesos acordados hace 12 días por Lucía y una desviación: Jorge amplió el pase de Sara.
- La web ya entiende el estado `awaiting` en Despliegues: antes, un lanzamiento esperando la segunda llave rompía el
  panel.
- Comprobado con Playwright a 1440×810 (`capturas/6.5/`):
  - simulacro en 3D y 2D;
  - otra cuenta (Lucía, propietaria: 1 acción en producción, la escalada);
  - simulador de limpieza;
  - Auditoría e Infraestructura;
  - axe sin fallos y movimiento reducido.
- ADR 0016.

### Bloque 6.4b (6 dic 2026): lo que cambió

- **Edificio de Blender** (`render/edificio/escena.py`), cámara resuelta con esquinas medidas en `09-a` (ADR 0017):
  - escalonado como en la imagen: cada planta de abajo sobresale un poco;
  - el tercio izquierdo de cada fachada es macizo, con puertas y ventanas de luz;
  - neones violeta y azul en los forjados; el color del departamento va en la luz de dentro;
  - azotea con cartel, dos mástiles con balizas, parabólica, máquinas y plantas;
  - ciudad de noche con luces que el desenfoque convierte en bokeh.
- **Personas de Mixamo** (`render/comun/personas.py`, reutilizable para el museo y la portada): unas 40 figurantes,
  casi todas escribiendo en su puesto, algunas charlando o riéndose, de pie junto a la sala de reuniones y cruzando el
  pasillo. Claire se queda fuera (es de dibujos animados). Los FBX no salen del PC de Darío.
- **El render es genérico** (revisión del ADR): el cartel solo dice «GMS». El nombre del estudio, los letreros de las
  plantas y el equipo real (burbujas con foto y disponibilidad) los pone la web.
- **Capas** (`render/edificio/capas.py`): vídeo en bucle de 8 s, póster, máscara por planta, anclas, cabina del
  ascensor por parada con sus puertas, y un primer plano por planta (recorte exacto del general).
  `render/edificio/publicar.sh` las pasa a la web: AV1 y H.264. Los vídeos van a la Release `escenas-v1`
  (`sh scripts/escenas.sh`); en git, lo pequeño.
- **Web** (`components/team/BuildingScene.tsx`, `scene/edificio.ts`, `scene/edificioGl.ts`):
  - WebGL2 recolorea cada planta con la máscara: su color, gris, gris oscuro o coral del simulacro;
  - el ascensor viaja con aceleración y frenada limitadas, abre las puertas con un brillo, la cámara se acerca y funde
    al primer plano, y la planta se ilumina;
  - la pantallita de la cabina dice planta y nombre;
  - sin WebGL, el póster con polígonos SVG; con movimiento reducido, imágenes fijas y sin animar.
- **Se retira** el edificio de Three.js (`scene/building.ts`, `Building3D`).
- **Revisión de Darío (7 dic 2026):**
  - el edificio ocupa el centro, más grande (columnas laterales algo más estrechas y encuadre ajustado al cartel);
  - las plantas sin acceso se atenúan pero conservan su neón;
  - «Departamentos» va en su propia columna a la derecha de la escena;
  - como mucho 3 burbujas por planta y luego «+N»;
  - los caminantes miran hacia donde avanzan y recorren un circuito cerrado (`render/edificio/comprobar_paseo.py`).
- Diferencias que quedan con la imagen: la checklist del bloque las explica una a una.


### Bloques 6.6 y 6.7 (8 dic 2026): lo que cambió

- **Sala del museo de Blender** (`render/museo/escena.py`, ADR 0018): rotonda nocturna con columnas y velas, arcos,
  ventanas góticas azules, estandartes violeta con un emblema genérico, suelo pulido y haz de luz con polvo.
- **Pedestales laterales vacíos y aros neutros** (regla de Darío del 8 dic para toda la fase 6). La primera versión
  tenía dos problemas: horneaba estatuas (el Capitán y Thornwarden de la demo) y pintaba cada aro de un color de fase.
  Ahora la web pone en cada pedestal, en 3D y en tiempo real, los siguientes assets del estudio por prioridad, y tiñe
  su aro con su fase. Se comprueba con un estudio nuevo («Estudio Nébula») que sube sus propios modelos.
- **Un solo lienzo** (`scene/museoEscena.ts`): el vídeo como fondo, con la máscara que recolorea los aros, y los assets
  reales encima con la cámara de `anclas.json`.
- **«Assets del juego»** con cinco pestañas: Modelos, Texturas, Animaciones, Audio y UI.
  - Por eso hay tipos nuevos de asset: animación, textura, UI y audio.
  - El motor analiza imágenes y sonido (`services/worker-assets/src/media.ts`).
- **Fases:** En progreso, En revisión, Cambios pedidos, Aprobado y En el juego.
  - «En el juego» solo lo pone una build subida del mismo juego.
- **Revisión que se mide:**
  - «Pedir cambios» entiende «un 20 % más larga» y lo guarda como objetivo;
  - la API lo mide en la versión siguiente;
  - la etiqueta flota sobre la parte («Hoja +21 % ✓ cambio cumplido»).
- **Cadena de entrega por estudio** (migración 0015): cada etapa tiene su responsable. Aprobar adelanta la etapa,
  lo apunta en la crónica y avisa por correo y en directo (`asset.stage_advanced`).
- **Dependencias y prioridad:** «Desbloquea a N personas» cuenta personas distintas, no assets. Las dependencias no
  admiten ciclos.
- **Conjuntos por plataforma:** «Guerrero + escudo + espada». No hay un asset de armadura aparte, porque el Caballero
  la lleva puesta.
- **Optimizar con opciones:** texturas, LOD y compresión; para todas las plataformas o solo para Switch.
- **Espada rúnica de la demo** (`render/museo/espada.py`): procedural, con partes con nombre y una textura de runas 4K
  (la de Switch salta en rojo). Lleva puntos de agarre y colisión para los rayos X. Tiene tres versiones, y la v3 alarga
  la hoja un 21 %.
- **Origen:**
  - la CLI tiene `--origin`;
  - el complemento de Blender `tools/blender/gms_museo.py` sube la versión con un botón y sale «Subido desde Blender»
    con su logo.
- **El museo ocupa toda la altura**, sin cabecera de pantalla, como su imagen. Se cambia de pantalla con la barra de
  comandos o con «G + letra».
- **Se retira** `AssetsPanel`. La ficha técnica completa (`AssetDetailView`) se abre desde la barra de herramientas.

### ⏸ Dónde se queda la pantalla 7 (8 dic 2026, sesión cortada a petición de Darío)

**Hecho y probado** (commit «Fase 6: bloques 6.6 y 6.7 a medias…»):
- API: migración 0015 aplicada en local. Los 190 tests de pytest y ruff pasan.
- Motor de assets: 32 tests pasan.
- CLI: `--origin` añadido, con `go vet` y `go test` en verde.
- Complemento de Blender `tools/blender/gms_museo.py`.
- Web, nada de esto visto aún en el navegador (pantalla 7: `components/museo/MuseumScreen.tsx`, `MuseumStage.tsx`,
  `museoIcons.tsx`; `scene/museoEscena.ts`; `museo.ts` con `museo.test.ts`; estilos `.museo-*` al final de
  `styles.css`):
  - está montada en la pestaña «assets» de `StudioApp`;
  - `GameView` va sin cabecera para esta pestaña;
  - el SSE avisa de `asset.stage_advanced`;
  - se retiró `AssetsPanel`;
  - tsc, vitest (110 tests) y build pasan.
- Render genérico:
  - pedestales laterales vacíos y aros neutros;
  - sin estatua gótica en `polyhaven.py` ni en su lock;
  - `anclas.json` con `side[].world` y `side[].radius`.
- Capas re-renderizadas y publicadas (póster, máscara, anclas, `museo.webm`, `museo.mp4`, `luces/*.hdr`). El
  manifiesto `scripts/escenas.sha256` está al día.
- Servicios de Docker reconstruidos (api, worker-ai, worker-assets, web). La demo está re-sembrada y procesada (53
  versiones `ready`).

**Falta, en este orden:**
1. **Ver la pantalla en el navegador**:
   - Playwright a 1440×810 en `/demo/cripta-cronos/assets` y `?vista=optimizacion`;
   - script `pw/museo.mjs` del scratchpad, con `RUTA`;
   - capturas en `capturas/6.6/`;
   - arreglar lo que se vea mal: escala y posición del asset sobre el plato, marcas ① ②, etiqueta del objetivo, regla,
     tarjetas, desbordes.
   - Nada de la web nueva se ha visto aún funcionando.
2. **Estudio nuevo** («Estudio Nébula NNN», script `pw/nuevo.mjs` del scratchpad):
   - se registra, crea juego, sube 6 modelos propios y les da fases;
   - la subida funciona: el PUT firmado va desde Node, porque el navegador no puede subir a RustFS (sin CORS);
   - faltó esperar al procesado (`current_version >= 1`) antes de las revisiones: ya está corregido en el script, sin
     volver a pasar;
   - comprobar que en el centro y en los 4 pedestales laterales salen SUS assets, en 3D, con el aro de su fase, y nada
     de la demo.
   - En la base local hay estudios de prueba «Estudio Nébula 024/802» a medias: se pueden borrar.
3. axe sin fallos (A, B, vista 2D y movimiento reducido).
4. Flujos de la demo:
   - pedir cambios «un 20 % más larga» y ver el objetivo;
   - aprobar y ver cómo avanza la cadena y llega el aviso;
   - «Generar versión optimizada» con opciones;
   - deslizador 4K frente a Switch, con «−N MB»;
   - mapa de densidad, rayos X, LOD, recorrido y «Ver en contexto».
5. WebXR: hoy el botón solo comprueba `navigator.xr` y avisa. Falta la sesión inmersiva de verdad
   (`renderer.xr`, el asset delante a escala real).
6. «Ver desde este ángulo» hoy solo avisa. Debe llamar a `MuseoStage.lookFrom(review.anchor.camera)`.
7. Comparación lado a lado con `07-a` y `07-b`, con la checklist completa de la sección 7 marcada ✅ o explicada.
   Desviaciones ya conocidas:
   - la regla es honesta: la espada mide 1,27 m y la persona 1,75 m;
   - el conjunto es «Guerrero + escudo + espada»;
   - la lista tiene los assets reales de la demo.
8. Darío sube a la Release `escenas-v1` los archivos nuevos: `apps/web/public/escenas/museo/museo.webm`, `museo.mp4`
   y `luces/*.hdr` (en este PC no hay `gh`).
9. Marcar 6.6 y 6.7 en la tabla. Esperar el «ASENTADO».
