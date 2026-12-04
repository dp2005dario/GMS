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
# Vista previa del edificio
$B -b --factory-startup -P render/edificio/escena.py -- --vista render/salida/prueba.png --muestras 32 --ancho 1016 --alto 800
# Comparación lado a lado y superpuesta con la imagen asentada (recorte x0,y0,x1,y1 de la imagen)
$B -b --factory-startup -P render/comun/comparar.py -- docs/pantallas/imagenes/09-equipo-a-accesos.png 360,40,1110,630 render/salida/prueba.png render/salida/comparacion.png
```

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
  pasadas (póster, máscara, ascensor) cambian las marcas de la única capa (`capas.py:capa`).
- `use_persistent_data` con varias pasadas agotó la memoria de la GPU: en `capas.py` va apagado.

## Estado (5 dic 2026, en pausa)
- `edificio/escena.py`: hecho y comparado con `09-equipo-a-accesos.png`.
  - Ya tiene: encuadre, plantas abiertas con su neón y su ambiente, azotea con cartel, antena y parabólica, torre del
    ascensor, plaza y ciudad.
  - Falta: personas (Mixamo), más detalle en los interiores y el bucle de vídeo.
- `edificio/capas.py`: póster y anclas comprobados.
  - Máscara: aún salen valores en el fondo.
  - Fotogramas de la cabina: salían vacíos. La corrección (una sola capa de vista) está escrita pero sin probar.
- Pendiente:
  - el vídeo en bucle;
  - los primeros planos;
  - la capa web (vídeo, máscara con WebGL2, carteles, ascensor con su pantallita);
  - la comparación final con su checklist.
