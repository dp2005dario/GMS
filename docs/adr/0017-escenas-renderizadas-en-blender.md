# ADR 0017 · Escenas renderizadas en Blender: vídeo fotorrealista con capa interactiva, e iluminación horneada para Three.js

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
Darío pide subir la calidad de toda la fase 6. Las pantallas tienen que quedar **casi idénticas** a las imágenes
asentadas (`docs/pantallas/imagenes/`), sin perder la interacción.

El edificio del 6.4 se dibuja en Three.js en directo con geometría procedural. Está bien de estructura, pero se queda
lejos de la imagen en:

- materiales;
- luz;
- gente;
- vegetación;
- el ascensor, que no tiene.

Un render en directo en el navegador no llega a esa calidad en un portátil normal. Un render de Cycles en la RTX 5070
de Darío sí llega.

## Decisión
Dos técnicas, según lo que tenga que hacer cada escena.

### A · Escenas de cámara fija (9 edificio, 7 fondo del museo, 10 portada): vídeo de Cycles más capa interactiva
1. **La escena se construye en Blender con un script** (`render/<escena>/escena.py`), no a mano. Es reproducible,
   revisable en git y se vuelve a renderizar al cambiar algo.
   - Fuentes:
     - modelos, texturas PBR y HDRI de **Poly Haven (CC0)**, que bajan con su sha256;
     - personas de **Mixamo**, que las baja Darío.
   - Mismo ángulo y encuadre que la imagen asentada: la cámara se ajusta superponiendo el render a la imagen.
2. **Render en Cycles con OptiX** (RTX 5070, Blender 5.3 portable en `C:\herramientas`, fuera del repo). Salidas:
   - **vídeo en bucle**:
     - paso fijo y todas las animaciones cíclicas en el periodo del bucle (personas, pantallas, neones, balizas,
       ciudad);
     - AV1 en WebM, H.264 en MP4 de respaldo, y póster WebP para movimiento reducido;
   - **máscaras por planta o zona** (pase de índice de objeto). La web recolorea cada planta encima del vídeo
     (gris = solo lectura, coral = alcanzable, color propio = la abre) con un shader WebGL2 pequeño, sin Three.js. Sin
     WebGL, la recolorea con polígonos SVG;
   - **anclas en JSON**, proyectadas con la cámara de Blender: contorno de cada planta, centro del cartel, paradas del
     ascensor, esquinas de la pantallita de la cabina. Clics, candados y etiquetas se colocan con ellas y casan al píxel;
   - **primeros planos por planta**: misma posición de cámara, más focal y desplazamiento de lente. Son un recorte
     exacto del plano general: la web hace el zoom sobre el general y funde al primer plano sin salto.
3. **Ascensor** de cristal con neones en el lateral, como **capa aparte con alfa**:
   - cabina con las puertas abriéndose fotograma a fotograma, en cada parada;
   - entre paradas, la web la desplaza con aceleración realista (curva de velocidad con aceleración y frenada
     limitadas);
   - al llegar: brillo, puertas, la cámara se acerca y la planta se ilumina;
   - la pantallita de la cabina (número y nombre de la planta) es HTML puesto encima con `matrix3d`, a partir de las
     esquinas exportadas: legible y traducible;
   - la botonera es el panel «Departamentos», y también funciona con el teclado.
4. **Lo que no cambia:**
   - la **Vista 2D** sigue igual, accesible y sin vídeo;
   - con movimiento reducido, póster fijo y sin zoom animado;
   - el estado (permisos, simulacro, presencia) lo sigue calculando la API: el vídeo es solo el decorado.

### B · Escenas que giran o reaccionan en directo (1, 2, 3, 5 y 6): Blender con luz horneada, exportado a glTF
1. Modelos y escenas preparados en Blender, con la **iluminación horneada en Cycles** (lightmaps y texturas PBR
   calculadas en la RTX 5070) y exportados a **glTF**:
   - meshopt y KTX2, como el museo;
   - el lightmap en el segundo canal UV.
2. Three.js pone encima lo que tiene que estar vivo: **bloom**, **reflejos** (entorno HDRI de Poly Haven, y reflejos de
   pantalla donde haya suelo brillante), **luces emisivas** que cambian con los datos y **personas animadas** (Mixamo,
   con `AnimationMixer`).
3. Presupuesto de rendimiento: 60 fps en la RTX y degradación elegante en equipos lentos, como el motor actual
   (`scene/engine.ts`).

### Archivos y licencias
- **Poly Haven:** CC0. Se pueden publicar y la caché no va en git.
- **Mixamo** (Adobe): uso gratuito, también comercial, en proyectos propios, pero **no se pueden redistribuir los
  personajes ni las animaciones sueltos**.
  - Los FBX originales se quedan en el PC de Darío (`render/.mixamo/`, ignorada por git). Nunca van al repo ni a una
    Release.
  - En el vídeo solo aparece el resultado renderizado.
  - En las escenas de Three.js van horneados dentro del glTF de la pantalla, como en cualquier juego.
- **Renders** (vídeos, máscaras y glTF grandes): van a una Release (`escenas-v1`) con sha256, igual que los GLB de la
  demo, y `scripts/escenas.sh` los baja. En git van los scripts, las anclas JSON y un póster pequeño.

## Alternativas descartadas
- **Mejorar más el Three.js en directo:**
  - le faltarían luz global, cáusticas del cristal, vegetación densa y gente creíble;
  - en un portátil se arrastraría.
- **Vídeo sin capa interactiva:** se perderían candados, simulacro, clics y accesibilidad.
- **Renderizar en la nube:** de pago. Darío tiene una RTX 5070.

## Consecuencias
- Cambiar el decorado obliga a volver a renderizar: horas en la RTX 5070, en segundo plano, y los scripts lo dejan
  en un comando. Cambiar un estado o un texto, no: va en la capa web.
- La web descarga más:
  - plano general de unos pocos MB en AV1;
  - cada primer plano solo cuando se elige su planta.
- El motor de Three.js del 6.4 se queda para las pantallas de la parte B. El edificio pasa a la técnica A, y su
  Three.js se retira cuando el vídeo esté listo.

## Revisión (6 dic 2026): el render es genérico; lo del estudio lo pone la web
Darío: el edificio lo verá **cualquier estudio**, no solo la demo. El vídeo es el mismo para todos, así que no puede
llevar nada propio de un estudio.

- **Cartel de la azotea:** el render solo pone «GMS» y deja el hueco del nombre vacío (una franja oscura). La web
  escribe encima el nombre real del estudio en neón, con la perspectiva del cartel (`matrix3d` desde las cuatro
  esquinas del hueco, que exportan las anclas: `sign.name`).
- **Letreros de las plantas:** los pone la web (nombre de la zona, candado y color de su estado), en `plaque`.
- **Personas del vídeo = figurantes.** El equipo real del estudio va encima: una burbuja por persona con su foto de
  perfil y su disponibilidad, en su planta (`spots`: la cabeza de los puestos de delante, proyectada). Si hay más
  gente que sitios, la última burbuja es «+N».
- **Plano general en la web:** encaja el edificio entero (plantas, cartel y ascensor) en el contenedor; el zoom al
  primer plano lo hace el propio shader (el lienzo tiene la resolución de la pantalla: no se ve borroso al acercarse).
- El edificio de Three.js (`scene/building.ts`, `Building3D`) se retira. El motor (`scene/engine.ts`) se queda para
  las pantallas de la parte B.

### Detalles de la técnica que salieron al hacerlo
- **Cámara resuelta, no a ojo:** mínimos cuadrados con cinco esquinas del edificio medidas en la imagen. La ilustración
  no tiene una perspectiva única: el ajuste libre pide 10° de elevación y entonces no se ven los suelos. Se fijan 18°
  y 8° de giro, y luego se abre el plano para que entre el ascensor del lateral izquierdo.
- **Mapeo de color Khronos PBR Neutral**, no AgX: AgX lleva los neones y las luces de color al pastel.
- **Mixamo:** cada FBX trae su prefijo de huesos (`mixamorig:`, `mixamorig7:`…) y se normalizan. Walking no venía
  «In Place»: se le quita la deriva de la cadera por código. Cada animación se cierra en el bucle con un fundido de
  NLA al final (el último fotograma enlaza con el primero). Las texturas de 4096 px se reducen a 1024 al cargar
  (`texture_limit_render` no bastó: la gente ocupaba 2,6 GB de la GPU).
- **Holdout:** en Blender 5.3 la marca de una colección no se hereda a sus hijas; se marca cada una.
- Con datos persistentes, un fotograma de 1200 × 1200 a 160 muestras tarda unos 7 s en la RTX 5070: el bucle entero
  y los cinco primeros planos salen en menos de una hora.

