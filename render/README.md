# Escenas renderizadas en Blender (ADR 0017)

Las escenas de cámara fija de la fase 6 (9 edificio, 7 fondo del museo, 10 portada) se construyen con scripts de
Blender y se renderizan con Cycles. La web pone encima la parte interactiva.

## Requisitos
- Blender 5.3 portable en `C:\herramientas\blender-5.3.0-windows-x64` (comprobado con su sha256 oficial). Cycles con
  OptiX en la RTX 5070.
- Recursos CC0 de Poly Haven: `python render/comun/polyhaven.py`. Bajan a `render/.cache/` (fuera de git) y se comprueban
  con `render/comun/polyhaven.lock.json`.
- Personas de Mixamo: los FBX van en `render/.mixamo/`, fuera de git. No se pueden redistribuir: solo se publica el
  render.

## Comandos
```sh
B=/c/herramientas/blender-5.3.0-windows-x64/blender.exe
# Vista previa del edificio (--rapido: sin muebles, árboles ni gente; para encuadrar en 30 s)
$B -b --factory-startup -P render/edificio/escena.py -- --vista render/salida/prueba.png --muestras 32 --ancho 1000 --alto 1000 [--rapido] [--fotograma 60]
# Comparación lado a lado y superpuesta con la imagen asentada (recorte x0,y0,x1,y1 de la imagen)
$B -b --factory-startup -P render/comun/comparar.py -- docs/pantallas/imagenes/09-equipo-a-accesos.png 430,30,1040,640 render/salida/prueba.png render/salida/comparacion.png
# Todas las capas (unos 50 min en la RTX 5070); se puede cortar y seguir: salta los fotogramas que ya existen
$B -b --factory-startup -P render/edificio/capas.py -- --salida render/salida/edificio --que poster,mascara,anclas,ascensor,video,planos --muestras 160
# A la web (ffmpeg en Docker): AV1 + H.264, WebP y el manifiesto de la Release
bash render/edificio/publicar.sh
gh release create escenas-v1 apps/web/public/escenas/edificio/*.webm apps/web/public/escenas/edificio/*.mp4   # (o upload --clobber)
```

## Personas (Mixamo)
`render/comun/personas.py` (`Elenco`). Los FBX van en `render/.mixamo/personajes` (With Skin, T-pose) y
`render/.mixamo/animaciones` (también With Skin: solo se usa la acción). Normaliza el prefijo de los huesos, escala
cada personaje a una altura real y la cadera de cada animación a su esqueleto, quita la deriva de Walking (no venía «In
Place»), simplifica cada personaje a 7000 polígonos, reduce sus texturas a 1024 px y cierra cada animación en el bucle
con un fundido de NLA.

## Lecciones
- Los árboles de Poly Haven traen entre 1,6 y 2 millones de triángulos: repetidos no caben en 12 GB. `Biblioteca` los
  simplifica al importarlos (150 000 triángulos por modelo como máximo). `island_tree_01` ni así cabía y se quitó.
- `ShaderNodeMix` tiene entradas repetidas con el mismo nombre (float, vector y color). Por nombre se coge la float y
  la ciudad sale blanca: para multiplicar colores se usa `ShaderNodeVectorMath`.
- La textura de ladrillo trabaja en XY. En una fachada vertical salen rayas: hay que darle `(x + y, z)`.
- Una pared «maciza» del contorno se hace como banda (curva con extrusión y Solidify), no como prisma: el prisma
  entierra la planta.
- Rutas en los scripts: Blender no resuelve las relativas igual que la shell; usar siempre `Path(...).resolve()`.
- Con varias capas de vista, el compositor y el guardado escriben la primera, no la que se acaba de preparar: las
  pasadas cambian las marcas de la única capa (`capas.py:capa`).
- **Holdout:** en Blender 5.3 la marca de una colección no se hereda a sus hijas (`capas.py:recortar` marca todas).
  Por eso la máscara tenía valores en el fondo y la cabina salía opaca.
- **AgX** lleva los neones y las luces de color al pastel: se usa **Khronos PBR Neutral**.
- La **cámara** no se ajusta a ojo: mínimos cuadrados con esquinas medidas en la imagen (el método está en el ADR 0017).
- EEVEE en `-b` (sin ventana) se cae en Windows con `EXCEPTION_ACCESS_VIOLATION`: las pruebas, con Cycles.
- `texture_limit_render` no evitó que las texturas de Mixamo (4096 px) ocuparan 2,6 GB de la GPU: se reducen al
  cargarlas. Mira la memoria con `bpy.app.handlers.render_stats` («Mem:»).
- Con `use_persistent_data` y una sola capa, un fotograma de 1200 × 1200 a 160 muestras tarda unos 7 s (la primera
  vez, unos 2 min en construir la escena).
- Un primer plano es un recorte exacto del general si la cámara no se mueve: más focal, desplazamiento de lente y el
  número f multiplicado por lo mismo (mismo diámetro de apertura, mismo desenfoque).
- `use_persistent_data` con varias pasadas de capas agotó la memoria de la GPU: en `capas.py` va apagado salvo en el
  vídeo y los primeros planos.

- **Caminantes de espaldas** (7 dic 2026): un personaje de Mixamo con giro 0 mira a **-Y**; para mirar hacia una
  dirección `d` el giro es `atan2(d.x, -d.y)` (hacia +X es **+π/2**, no -π/2). Walking no viene «In Place»: se le
  quita el avance de la cadera (`personas.Elenco`) y el recorrido lo pone la escena, un circuito cerrado (estadio)
  que se completa justo en un periodo, a la velocidad de la animación (1,6 m/s) para que los pies no patinen.
  Antes de renderizar: `blender -b --factory-startup -P render/edificio/comprobar_paseo.py` (mirada, saltos,
  pies que resbalan y choques con los muebles, fotograma a fotograma y al cerrar el bucle).
- Sin un render antes, la matriz de la cámara no está evaluada: `view_layer.update()` antes de proyectar anclas.

- **Nada del estudio en un render** (regla de Darío, 8 dic 2026): ni assets, ni nombres, ni personajes, ni colores de
  estado. Huecos vacíos y luces neutras; la web pone encima lo de cada estudio. En el museo, los pedestales laterales
  salen vacíos con el aro neutro y `anclas.json` da su punto 3D (`side[].world`) para que la web apoye ahí el asset.

## Estado (8 dic 2026)
- `edificio/`: asentado (pantalla 9).
- `museo/`: sala, capas (póster, vídeo, máscara de aros y halos, anclas) y publicación (`publicar.sh`, con los HDRI de
  «Ajustes de iluminación»). `espada.py` y `sonidos.py` generan contenido de la DEMO (se sube por la API como
  cualquier estudio), no el fondo. Pendiente del «ASENTADO» (pantalla 7).
- Siguiente escena con esta técnica: portada (10).
