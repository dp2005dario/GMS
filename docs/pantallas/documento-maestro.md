# GMS · Documento maestro

2026-12-01 · DARIO

## Visión y reglas del proyecto

GMS (Game Management System architected for Pipeline Integration of Upcoming Titles) es la plataforma que conecta la producción de un videojuego (builds, QA, assets) con el juego en vivo (configuración remota, datos, telemetría): un estudio conecta un juego nuevo y ya tiene resueltas versiones, despliegues, datos y servidores.

proyecto de portfolio de nivel senior para conseguir el primer empleo, con demo enseñable en entrevistas.

- Las 10 pantallas están asentadas: se replican al 100 % (diseño, botones, elementos y funcionalidades), con las correcciones anotadas en cada una.
- Todo gratis y sin riesgo de cobros: solo servicios que se paran al agotar lo gratuito, nunca que cobran. Oracle, Fly.io y Koyeb, descartados.
- Multi-tenant: cualquier estudio o persona puede registrarse.
- Modo demo de un clic (Estudio Cronos) con datos de ejemplo y tráfico simulado, siempre etiquetado y separado de los datos reales.
- Cada animación y visualización va sincronizada con datos reales; nada decorativo.
- La IA separa hechos de hipótesis y muestra sus evidencias.
- Privacidad: datos de jugadores agregados y anónimos, con tamaño mínimo de grupo; la presencia del equipo es solo disponibilidad voluntaria y la auditoría registra acciones sobre recursos, nunca actividad de personas.
- Honestidad técnica: consolas sin SDK real en la demo (builds reales solo para PC y Web); rollback de consola = interruptor o parche certificado; la realidad alternativa requiere juego determinista.
- Personajes y arte siempre originales; nunca personajes de otras compañías.
- Logos oficiales de Steam, PlayStation, Nintendo Switch (en su rojo) y globo para Web en todas partes, con aviso legal de marcas en el pie de la portada.

## Stack e infraestructura

El motor corre en el PC propio con Docker; Cloudflare sirve lo que debe estar siempre activo y Azure for Students hace de respaldo que no se duerme.

| Capa | Tecnología | Coste y condiciones |
| --- | --- | --- |
| Motor principal | PC propio con Docker: Python (FastAPI), Go, PostgreSQL, Redis, MinIO | 0 €, sin límites |
| Puerta de entrada | Dominio del GitHub Student Pack + Cloudflare Tunnel (sin abrir puertos) | 0 € el primer año; desactivar la renovación automática |
| Respaldo siempre encendido | Azure for Students (100 $ de crédito, sin tarjeta; al agotarse se desactiva, nunca cobra) | 0 €; renovable cada año como estudiante |
| Cara pública | Cloudflare Pages (web) y Workers (configuración remota) | 0 €; Workers: 100.000 peticiones/día |
| Respaldo alternativo | Render + Neon (se duermen; despiertan en ~1 min) | 0 €, sin tarjeta |
| Código y CI/CD | GitHub (repositorio público) + GitHub Actions | 0 € |
| IA | Ollama en local (principal) + API gratuita de Gemini (respaldo); Whisper y CLIP en local | 0 € |
| Pruebas y observabilidad | k6 (carga), OpenTelemetry + Jaeger (trazas), Uptime Kuma | 0 € |
| Seguridad | Keycloak (identidades), Infisical u OpenBao (secretos), Open Policy Agent (futuro) | 0 €, autoalojados |
| 3D y assets | Three.js, glTF-Transform; modelos CC0 (Quaternius, Kenney) y animaciones Mixamo | 0 € |

Python (backend), Go (CLI  y procesamiento de telemetría) y TypeScript (web y Workers).

Ryzen 5 7600, RTX 5070 12 GB, 32 GB DDR5 y NVMe de 1 TB. Uso previsto: 30–50 GB; reservar ~100 GB y limpiar builds antiguas.

empezar con Redis Streams + PostgreSQL; ClickHouse solo si las pruebas de carga lo piden.

## Sistema visual

Modo oscuro con paneles de cristal; el coral significa siempre "problema" y nunca se usa en acciones normales.

| Uso | Color |
| --- | --- |
| Fondo | #0A0C11 |
| Marca y acciones principales | Violeta #8B7BFF |
| Estable | Cian #5CC8FF |
| Creciendo | Lima #B7F36B, con flecha ↑ |
| Problema | Coral #FF7A59, con latido, icono ⚠ y textura de grieta |
| Versión anterior (fantasmas) | Blanco translúcido con borde discontinuo |
| Personas del equipo | Rosa, amarillo suave y blanco |

| Nivel tipográfico | Tamaño y peso | Color |
| --- | --- | --- |
| Título | 20 px, semibold | #ECEEF3 |
| Texto principal | 15 px, regular | #ECEEF3 |
| Texto secundario | 13 px, regular | #A7AFBF |
| Etiqueta de sección | 11 px, mayúsculas espaciadas, semibold | #8A93A6 |
| Código (versiones, commits, atajos) | 13 px, monoespaciada | #C3C9D6 |
| Botones | 14 px, semibold | Según botón |

- Una sola familia (Inter) más la monoespaciada para código; solo 3 colores de texto. Los colores de estado van en iconos y marcadores, nunca en frases enteras.
- Prohibidos los gráficos de barras, circulares y de donut; cada pantalla usa una metáfora visual propia.
- El color nunca es la única pista: los estados también se distinguen por forma y animación (daltonismo).
- Respetar la opción del sistema "reducir movimiento" y ofrecer vista 2D accesible donde haya 3D.
- Marco de la app: barra superior "GMS · Estudio Cronos", buscador con Ctrl K, selector dev / qa / prod, usuario; menú lateral con iconos de juegos; barra de comandos Ctrl K en todas las pantallas.
- Logos de plataforma: versiones oficiales de Simple Icons, sin modificar; Switch en su rojo oficial.

## Pantallas 1–3

### 1 · Mapa del estudio

Metáfora: terreno 3D vivo; cada pico es un juego (altura = jugadores activos, color = salud).

| Elemento | Funcionalidad |
| --- | --- |
| Terreno 3D | Girar 360°, zoom; grietas = errores (clic abre el incidente); caminos con bolitas = builds en despliegue |
| Tooltip y modo foco | Datos del juego al pasar el ratón; clic atenúa el resto del mapa |
| Rastreo de la causa | Líneas desde la grieta al commit y al cambio de configuración sospechosos, con explicación de la IA |
| Fantasma del rollback | Pico translúcido con los datos reales de la versión anterior |
| Juegos fijados | Hasta 3 juegos anclados a la derecha |
| Colaboración | Cursores del equipo, puntero láser y notas en el terreno |
| Controles | Cubo de vista, minimapa (la cámara vuela), dev/qa/prod, capas por plataforma, línea de tiempo de 24 h |
| Alerta de IA | Botones Rollback (con confirmación) y Ver detalles |
| Barra de comandos | Ctrl K: preguntas en lenguaje natural; la IA responde con línea de tiempo, miniatura, confianza, fuentes y acciones agrupadas |
| Radio de impacto | Al pasar sobre una build se ilumina el % de jugadores al que llegará |
| Modo TV y vista 2D | Recorrido automático por incidentes; versión plana accesible |
| Extras | Cintas de abandono por build y "sonido del estudio" (desactivado por defecto) |

Correcciones: textos legibles del menú y de la leyenda en español; nota pegada con texto real; resaltar en el menú el juego en foco; icono de commit genérico.

### 2 · Pipeline de builds

Metáfora: cadena de reactores de cristal conectados por tuberías de luz, un reactor por paso (commit → importar assets → compilar → tests → empaquetar → deploy a QA → canary 10 % → producción).

| Elemento | Funcionalidad |
| --- | --- |
| Estados del reactor | En espera, procesando (llenado = % real), lento, completado, fallo (sobrecalentamiento, chispas, grieta), reintentando |
| Animación propia por reactor | Lluvia de código, assets que vuelan, cubo que se ensambla, láser de tests, caja que se pliega, mando que se ilumina, 1 de 10 figuras, portal que se abre |
| Temperatura del reactor | Se calienta si el paso tarda más que su historial |
| Tuberías con peso | Se estrechan con assets pesados, con aviso del archivo |
| Marcas de reintento | Señalan tests inestables |
| Cámara inteligente | Sigue al reactor activo y encuadra fallos |
| Detective de errores | Clasifica código / asset / entorno, limpia el log y la IA explica la causa |
| Consola de reparación | Reintentar desde aquí, reimportar asset, limpiar caché |
| Comparar con build anterior | Eco holográfico que "corre" a la velocidad de la build anterior, con diferencias de tiempo |
| Panel de comparación | Tamaño, plataformas y regresiones |
| Anillo del canary y checklist | Frena producción si suben los crashes; bloquea "Promover" si falta un requisito |
| Tiempo estimado e historial | ETA por historial; builds recientes |
| Extras | Sonido, recorrido en primera persona por las tuberías, replay de la build |

Correcciones: en estado sano, el reactor de Tests sin alerta.

### 3 · LiveOps

Metáfora: holograma central con el juego real funcionando; los cambios se ven al instante.

| Elemento | Funcionalidad |
| --- | --- |
| Arena de previsualización | Nivel 1: personajes importados (FBX/glTF) con animaciones asignadas; Nivel 2: versión web del juego del estudio; Nivel 3: retransmisión WebRTC desde su máquina. Los tres niveles, obligatorios al final |
| Diales con corredor seguro | Rango seguro del historial; fuera de él piden motivo y aprobación |
| Historial del parámetro y dependencias | Quién cambió cada valor; efecto calculado en otros valores ("el jefe caerá en 18 s") |
| Validación | Error en el propio campo |
| Interruptor de emergencia | Físico, con tapa de seguridad, por plataforma |
| Doble llave | Cambios críticos con dos aprobaciones |
| Eventos en vivo | Botones grandes con cuenta atrás, apagado automático y grupo de control |
| Despliegue gradual | 10 → 50 → 100 %, anillos de propagación, escudo automático por crashes, barrera de versiones |
| Lectura de impacto con IA | Resumen en lenguaje normal; aviso si la muestra es pequeña |
| Duelo A/B | Holograma dividido en dos arenas con métricas y ganadora probable |
| Otros | Aviso de edición simultánea; rebobinado visual al deshacer |
| Extra | Director de orquesta: encadenar eventos en una línea temporal |

Correcciones: el botón se llama "Revertir configuración"; anillos de propagación visibles; textos de la cuenta atrás. Personajes estilizados low-poly, no idénticos a las imágenes.

## Pantallas 4–6

### 4 · Time-Travel QA

Metáfora: instante del fallo congelado en 3D + «caja negra» con 4 pistas alineadas. Base técnica: reproducción determinista (paso de física fijo, semilla aleatoria guardada, entradas grabadas).

| Elemento | Funcionalidad |
| --- | --- |
| Escena congelada | Se gira; etiquetas sobre los objetos; cámaras jugador / objeto / general y órbita al fallo |
| Barrido de colisión | Volúmenes de colisión; superficie que falló en coral; ±10 fotogramas |
| Inspector temporal | Propiedades del objeto a lo largo del tiempo, con el cambio anómalo resaltado |
| Caja negra | Pistas juego, mando (botones), telemetría (FPS) y configuración, con anclas |
| Instantánea | Build, configuración, partida y dispositivo con FPS |
| Reproducir | , botón «Reproducir en mi PC», modo depuración y captura de logs |
| Estado compartido | QA ve quién reproduce el bug y qué revisa |
| IA | Hechos e hipótesis separados, pasos para reproducir, correlación con commits y configuración, bugs parecidos |
| Realidad alternativa | Cambiar una condición y volver a simular en pantalla dividida para confirmar la causa |
| Sala compartida | Cursores y notas clavadas en la escena |
| Reporte con un botón | 60 s grabados desde el mando, marcas de inicio y fallo, comprobación de integridad, nota de voz transcrita con Whisper |
| Historial del bug | Reportado → reproducido → causa → arreglado |
| Extras | Hipótesis verificables; trayectorias de otros jugadores |

Correcciones: quitar el panel «Historial / Deshacer» copiado de LiveOps; recuperar «30 FPS» en la tarjeta de la consola; número real de bugs parecidos.

### 5 · Despliegues y versiones

Metáfora: delta de versiones; un canal por plataforma (ancho = % de jugadores), dique de certificación para consolas y canal coral de rollback.

| Elemento | Funcionalidad |
| --- | --- |
| Caudal en tiempo real | Partículas proporcionales a los jugadores en cada versión |
| Dique de certificación | Bloquea consolas hasta la aprobación; fecha estimada por historial |
| Ampliación escalonada | 25 → 30 → 40 → 50 %, semáforo por canal, espera si la muestra es pequeña |
| Cuarentena | Versiones revertidas bloqueadas en un canal lateral |
| Plan de recuperación | Por plataforma: PC/Web al instante; consolas con interruptor o parche corrector |
| Paridad | Avisa de versiones incompatibles para juego cruzado o partidas compartidas |
| Regresiones entre plataformas | Misma versión comparada en cada plataforma |
| Checklist de envío | Requisitos configurados por el estudio + comparación con el último paquete aprobado |
| Calendario | Lanzamientos, ventanas de silencio y efecto dominó al mover fechas |
| Oleadas por región | Vista opcional del río por regiones |
| Autopsia del rollback | Causa probable, jugadores afectados y métricas |
| Sala de guerra | Responsables por plataforma, actividad en directo, lanzamiento sincronizado, avisos de IA |
| Extra | Simulacro de día de lanzamiento |

Correcciones: el indicador de estado muestra avisos reales (no «Todo en orden»); PlayStation sin ✓ mientras espera certificación; avatares reales o iniciales.

### 6 · Telemetría y jugadores

Metáfora: ciudad viva de noche; barrios = plataformas, ventanas = jugadores, tráfico = eventos por segundo. Tres modos: Jugadores · Infraestructura · Simulación.

| Elemento | Funcionalidad |
| --- | --- |
| Ciudad fantasma (Jugadores) | Edificios = niveles; se apagan donde abandonan los jugadores |
| Dificultad, sesiones y regreso (Jugadores) | Dificultad real por nivel; duración de partidas; jugadores que vuelven |
| Partidas en la nube | Núcleo central con pulsos de sincronización y conflictos resueltos |
| Tráfico = ingesta (Infraestructura) | Calles atascadas por latencia o cola, comparado con lo normal para esa hora |
| Sonda por barrio y seguir una petición (Infraestructura) | Rendimiento por plataforma (carga vs. combate); traza de una petición con OpenTelemetry |
| Muestreo adaptativo y previsión de cola (Infraestructura) | Prioriza eventos críticos; «la cola se llenará en X min» |
| Prueba de carga (Simulación) | k6, 500 → 10.000 jugadores con comportamientos y punto de quiebre |
| Control de simulación (Simulación) | Patrón de tráfico, inyección de errores, retardo de red, apagón de un servicio real del entorno de pruebas |
| Separación de datos | El tráfico simulado se etiqueta y nunca se mezcla con el real |
| Registro en vivo, IA y línea de tiempo | Eventos de la simulación; respuestas con evidencias; rebobinar 24 h |
| Extras | Perfiles de jugadores; rutas por el mapa |

Correcciones: la ciudad fantasma visible en el modo Jugadores; sesiones en panel propio y sin barras; botón «Lanzar prueba»; workers reales (p. ej. 4/4); en Simulación, el panel de plataformas muestra datos simulados etiquetados.

## Pantallas 7–10

### 7 · Assets y revisiones

Metáfora: museo nocturno; los assets reales del estudio en pedestales cuyo color de luz es su fase; el asset en revisión en el centro, bajo el foco.

| Elemento | Funcionalidad |
| --- | --- |
| Lista de assets | Pestañas por tipo, logos de plataforma, prioridad por bloqueos («Desbloquea a 3 personas») |
| Comparación de versiones | Silueta superpuesta, deslizador y medición automática del cambio pedido («Hoja +21 % ✓») |
| Regla y escala | Silueta humana de 1,75 m y medición entre dos puntos |
| Marcas ancladas a la cámara | Cada comentario vuelve al ángulo y fotograma exactos |
| Iluminación del juego | Estudio, mazmorra, exterior de día, combate |
| Presupuesto por plataforma | Polígonos, texturas y tamaño frente al límite de cada plataforma |
| Optimización | Vista previa 4K/1K con ahorro de memoria; versión optimizada con glTF-Transform (texturas, LOD, compresión); mapa de densidad |
| Revisión automática | Pivote, escala, transformaciones y nombres al subir |
| Búsqueda por descripción | «Espada medieval azul» y assets parecidos, con CLIP en local |
| Cadena de entrega y conjuntos | Fases configurables con responsable y aviso; presupuesto combinado de piezas |
| Pasarela a LiveOps | El asset aparece en la arena de LiveOps |
| Recorrido del museo | La cámara recorre lo que necesita decisión hoy |
| Extras | Rayos X de agarres y colisiones; modo realidad virtual con WebXR |

Correcciones: siempre los 4 logos oficiales; polígonos iguales en todas las plataformas frente a límites distintos; silueta de la versión anterior visible.

### 8 · Conectar un juego

Metáfora: plano de arquitectura que cobra vida; cada pieza se dibuja e ilumina al crearse. Dos caminos: «Juego nuevo» y «Juego existente».

| Elemento | Funcionalidad |
| --- | --- |
| Detección automática | Motor y plataformas desde el repositorio |
| Comprobación previa | Listo / necesita atención / bloqueante, antes de crear nada |
| sincronizado | Pantalla ↔ archivo, con validación línea a línea |
| Terminal en directo | /  sincronizados con el plano |
| Prueba de conexión | Señal del juego, diagnóstico guiado y código para pegar si falla |
| Bóveda de secretos | Claves por entorno, revocables, nunca en archivos ni logs (Infisical u OpenBao) |
| Permisos mínimos | Qué pide la conexión con GitHub y por qué |
| Importar juego existente | Análisis del repositorio, historial de builds y configuración importados |
| Plan de migración y modo espejo | Qué se añade, cambia o elimina; migración por etapas; conectar sin afectar a jugadores |
| Siguientes pasos | Primer asset, primera build, invitar al equipo |
| Extras | ; informe del proyecto con IA; historial de la infraestructura; plano interactivo |

Correcciones: 28 s = infraestructura lista, la primera build depende del motor; progreso y estado «listo» en momentos distintos; pasos numerados 1–5; en «Juego existente»,  con pasos pendientes.

### 9 · Equipo, permisos y ajustes

Metáfora: edificio del estudio isométrico; plantas por departamento, personas en su sala según disponibilidad, puertas con candado. Pestañas: Personas · Accesos · Auditoría · Infraestructura, con ascensor entre plantas.

| Elemento | Funcionalidad |
| --- | --- |
| Pase de freelance | Acceso ligado al encargo, solo a zonas necesarias, con caducidad y transferencia de entregas |
| Kit de bienvenida y salida segura | Plantilla por rol; revocar todo y reasignar trabajo sin borrar la autoría |
| Simulador de accesos | El edificio ilumina lo que abre cada rol; comparación entre roles |
| Guardián de producción | Reglas de aprobación por acción crítica; centraliza la doble llave de toda la app |
| Limpieza de permisos y desviaciones | Accesos sin usar o a punto de caducar; cambios fuera de lo acordado |
| Crónica del estudio | Registro de acciones sobre recursos, encadenado con hashes y verificable |
| Recibos de aprobación | Aprobación ligada a la versión exacta; si cambia, se pide aprobar de nuevo |
| Almacenamiento | Por tipo, reglas de conservación y simulador de limpieza |
| Salud de conexiones | Estado real y qué deja de funcionar si una cae |
| Simulacro | Simular cuenta comprometida o incidentes sin cambiar nada real |

Correcciones: plantas sin acceso en gris; candado abierto en coral para lo alcanzable en el simulacro; la crónica registra acciones sobre recursos, nunca «X accedió a la planta».

### 10 · Portada

Web pública sin el marco de la app. Titular «Del primer commit al jugador.» con un elenco de personajes originales de distintos géneros.

| Sección | Contenido |
| --- | --- |
| Menú | Logo · Producto · Cómo funciona · Arquitectura · Sobre mí · Iniciar sesión · GitHub |
| Portada | Elenco, titular, nombre completo, «Probar demo · sin registro», «Ver el código», logos de plataforma; personajes con efecto parallax |
| Modo reclutador | «Tengo 2 minutos»: recorrido guiado automático por lo mejor de GMS |
| Producto | Imagen del estudio en una pantalla y explicación de cada pantalla |
| Cómo funciona | El viaje de una build |
| Arquitectura | Plano interactivo de todo GMS con el porqué de cada tecnología; insignias reales de tests, prueba de carga y velocidad |
| Sobre mí | Perfil, contacto y línea de tiempo de la construcción del proyecto |
| Pie | Aviso legal de marcas |

Correcciones: «GAME MANAGEMENT SYSTEM» bien escrito.

## Hoja de ruta

El diseño está cerrado; lo siguiente es la parte técnica, en este orden:

- Arquitectura del sistema: servicios, cómo se comunican y dónde corre cada uno (PC, Cloudflare, Azure).
- Modelo de datos: entidades (estudios, juegos, entornos, builds, assets, configuración, bugs, eventos) y sus relaciones.
- Plan de construcción por fases, con algo enseñable al final de cada una. Propuesta inicial, a validar:Núcleo: cuentas multi-estudio, juegos y entornos, builds con almacenamiento, CLI , GitHub Actions y configuración remota.Demo viva: minijuego determinista con SDK, LiveOps en tiempo real y modo demo de un clic.QA y telemetría: reporte con un botón, , ingesta de eventos y prueba de carga.Despliegues: canary, rollback automático y observabilidad.Assets, equipo y permisos, portada.Visualizaciones 3D completas y extras.
- Programar, fase por fase, con tests desde el primer día.

Nombre corto decidido:  (Game Management System). Subida de casa medida:  (Movistar), suficiente para servir la demo pública desde el PC. Pendiente: el dominio. Regla fija: .

## Arquitectura del sistema

Principio: tu PC es el núcleo; Cloudflare es la puerta y el escaparate; la nube gratuita solo cubre respaldo, pruebas y demo cuando el PC está apagado.

### Servicios

| Servicio | Lenguaje | Dónde corre | Qué hace |
| --- | --- | --- | --- |
|  | TypeScript (React + Three.js) | Cloudflare Pages | Las 9 pantallas de la app |
|  | TypeScript | Cloudflare Pages | Portada pública y modo reclutador |
|  | TypeScript (Workers) | Cloudflare Workers | Puerta de entrada: valida sesión, limita peticiones, sirve configuración de LiveOps desde caché (los juegos siguen funcionando aunque el PC caiga) |
|  | Python (FastAPI) | PC · Docker | Núcleo: estudios, juegos, entornos, builds, despliegues, LiveOps, bugs, permisos, crónica. REST + WebSocket |
|  | Go | PC · Docker | Recibe telemetría a alto ritmo, muestreo adaptativo, la mete en Redis Streams |
|  | Python | PC · Docker | Ollama (explicaciones), Whisper (notas de voz), CLIP (búsqueda de assets); Gemini API de respaldo |
|  | TypeScript (Node) | PC · Docker | glTF-Transform: revisión, texturas, LOD, compresión, miniaturas |
|  | Python | PC · Docker | Canary y rollback automático, replays, limpieza, previsiones |
| () | Go | PC del usuario | , , , |
|  | TypeScript (luego C#) | Dentro del juego | Telemetría, configuración remota, grabación de entradas para replay |

### Datos e infraestructura (PC · Docker)

| Pieza | Uso |
| --- | --- |
| PostgreSQL | Estado de todo + crónica encadenada con hashes. Multi-estudio con  y Row Level Security |
| Redis | Streams (cola de eventos), pub/sub (tiempo real, cursores), caché |
| MinIO | Builds, assets, replays y grabaciones (API compatible S3) |
| Keycloak | Registro abierto, inicio de sesión (OIDC), roles |
| Infisical | Bóveda de secretos por entorno |
| Caddy | Proxy interno: reparte el tráfico del túnel a cada servicio |
| OpenTelemetry + Jaeger, Uptime Kuma | Trazas de cada petición y estado de los servicios |

### Comunicación

- Sin puertos abiertos en tu router.
- REST/JSON documentado con OpenAPI; WebSocket para lo que se mueve en pantalla.
- eventos en Redis Streams (, , , …). La API los escribe con patrón  para no perder ninguno.
- personas con token de Keycloak; juegos con clave por entorno sacada de la bóveda.

### Fuera del PC (todo gratis, sin cobros posibles)

| Servicio | Papel |
| --- | --- |
| Cloudflare | DNS, túnel, Pages, Workers, caché de configuración |
| GitHub Actions | Tests de GMS y compilación de los juegos de ejemplo |
| Azure for Students | Generador de carga k6 desde fuera y copias de seguridad nocturnas |
| Render + Neon | Instancia «Estudio Cronos» de solo demo para cuando el PC esté apagado |

### Tres flujos clave

- push → GitHub Actions compila → sube a MinIO con URL firmada →  registra → evento →  lleva el canary → promoción o rollback.
- cambio en el dial → validación y doble llave en  → nueva versión de configuración →  actualiza caché → el juego la recibe en segundos.
- SDK →  →  → Redis Streams → agregados en PostgreSQL → la ciudad de Telemetría se actualiza por WebSocket.

### Repositorio (monorepo)

·  ·  ·  ·  ·  ·  ·  ·  ·  ·  (docker-compose, Caddy, Keycloak) ·

### Porqués para la entrevista

- es tu lenguaje y FastAPI da OpenAPI y validación gratis.
- mucho tráfico con poca memoria; la CLI es un único binario sin dependencias.
- mismo modelo de consumidores con una fracción del consumo.
- si el PC cae, los juegos no se rompen; solo se congela la configuración.

## Modelo de datos

### Reglas generales

- Todas las tablas llevan ; PostgreSQL aplica , así un estudio nunca ve datos de otro aunque el código falle.
- Identificadores UUID v7 (ordenables por tiempo); fechas en UTC; migraciones con Alembic.
- Los archivos (builds, assets, replays, logs) viven en MinIO; la base solo guarda la ruta, el tamaño y el hash SHA-256.
- en configuración, aprobaciones y crónica: cada cambio es una versión nueva. Por eso existen el rebobinado, el historial y la reversión.
- Telemetría bruta fuera de PostgreSQL: pasa por Redis Streams y solo se guardan agregados, con grupo mínimo de 10 jugadores.
- Presencia y cursores del equipo: solo en Redis, efímeros.

### Tablas por dominio

| Dominio | Tablas | Claves importantes |
| --- | --- | --- |
| Identidad y estudio | , , , , , | ; el pase de freelance limita zonas y caduca;  define cuántas llaves pide cada acción crítica |
| Juegos | , , , , | Plataformas: steam, playstation, switch, web.  guarda solo el hash;  apunta a Infisical, nunca el valor |
| Builds | , , , | alimenta reactores, temperatura y marcas de reintento |
| Despliegues | , , , | ; estado  para versiones revertidas;  para el dique |
| LiveOps | , , , , | validado con JSON Schema;  para el duelo A/B |
| Aprobaciones |  | : si el objeto cambia, el hash no cuadra y hay que aprobar de nuevo |
| QA | , , , | hace posible la reproducción determinista;  clava notas en la escena |
| Telemetría | , , , | Particionadas por fecha; columna  para que la prueba de carga nunca se mezcle con lo real |
| Assets | , , , , | con pgvector para la búsqueda con CLIP; |
| Sistema | , , | , solo inserciones;  garantiza que cada evento llegue a Redis |

### Relaciones principales

→  →  (dev, qa, prod) →  →  → . Cada  tiene su cadena de , sus  y sus . Un  apunta a la  y a la  activas en su momento, lo que permite rastrear la causa en el Mapa del estudio.

### Datos de demo

Un script crea «Estudio Cronos» con juegos, builds, bugs y telemetría de ejemplo y lo , así cualquiera puede probar la demo sin romperla.

## Plan de construcción por fases

Orden pensado para que empieces por Python (lo que ya dominas) y tengas algo enseñable al final de cada fase. Desde la fase 1 la interfaz usa ya el sistema visual definitivo (colores, tipografía, marco de la app); las escenas 3D grandes llegan en la fase 6, sobre funciones que ya funcionan de verdad. Duraciones orientativas a tiempo parcial.

tiene tests pasando en GitHub Actions, está desplegada, su parte del README y una decisión técnica escrita (ADR), y un clip corto para el portfolio.

| Fase | Duración | Qué se construye | Qué puedes enseñar al acabar |
| --- | --- | --- | --- |
| 0 · Cimientos | 1–2 semanas | Monorepo,  (PostgreSQL, Redis, MinIO, Keycloak, Caddy), Cloudflare Tunnel y dominio, CI con lint y tests | Tu dominio responde desde tu PC con  en verde |
| 1 · Núcleo | 3–4 semanas | API FastAPI por capas, Alembic, RLS, login con Keycloak, estudios, juegos, entornos, claves, subida de builds con URL firmada, crónica con hashes, outbox. Web: marco de la app y lista de juegos. CLI  mínima | Registrarse, crear estudio, conectar un juego, subir una build desde GitHub Actions y verla en la web; crónica verificable |
| 2 · Demo viva | 3–4 semanas | Minijuego web determinista con SDK, configuración remota con caché en Workers, LiveOps (diales, versiones, revertir, doble llave), modo demo «Estudio Cronos», instancia de respaldo Render + Neon | Mover un dial y ver el juego cambiar en segundos; enlace público que funciona con el PC apagado |
| 3 · QA y telemetría | 4 semanas | Servicio  en Go, Redis Streams, agregados, reporte con un botón, replays, , notas de voz con Whisper, prueba de carga k6 | Reproducir un bug exacto en tu PC con un comando; prueba de carga con 10.000 jugadores simulados |
| 4 · Despliegues | 3 semanas | Canary, rollback automático, cuarentena, calendario, OpenTelemetry + Jaeger, Uptime Kuma, copias en Azure | Una build mala se revierte sola y la traza muestra por qué |
| 5 · Assets, equipo y portada | 4 semanas | Worker de glTF-Transform, búsqueda con CLIP, revisiones, permisos y pases, simulacro, portada con modo reclutador | Subir un modelo, optimizarlo solo y aprobarlo; la portada pública terminada |
| 6 · 3D y extras | 6–8 semanas | Terreno, reactores, delta, ciudad, museo, edificio, plano; arena de LiveOps niveles 1–3; cursores compartidos, modo TV | Las 10 pantallas asentadas, replicadas al 100 % |

Las duraciones de la tabla son para alguien programando solo.  sin recortar alcance (semana 1: fases 0 + 1; semana 2: fases 2 + 3; semana 3: fases 4 + 5; semanas 4–6: fase 6). Lo que puede alargarse es el pulido 3D. Desde la semana 2 ya es enseñable en entrevistas.

### Fase 0, paso a paso

- Crear el repositorio  en GitHub con la estructura del monorepo y una licencia.
- Instalar Docker Desktop (con WSL2) y escribir  con PostgreSQL, Redis, MinIO, Keycloak y Caddy.
- Esqueleto de  en FastAPI con  que comprueba base de datos, Redis y MinIO.
- Reclamar el dominio gratuito del Student Pack, pasarlo a Cloudflare y .
- Crear el Cloudflare Tunnel y apuntar  a Caddy.
- GitHub Actions: lint (ruff) y tests (pytest) en cada push.
- Primer ADR: «Por qué un PC propio + Cloudflare en vez de un proveedor de nube».
