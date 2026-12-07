# ADR 0018 · Museo de assets: sala de Cycles genérica, assets reales en 3D y revisión que se mide

**Estado:** aceptada · **Fecha:** 2026-12-08

## Contexto
La pantalla 7 (bloques 6.6 y 6.7) tiene que ser casi idéntica a `07-assets-a-revision.png` y
`07-assets-b-optimizacion.png`. Las imágenes enseñan una rotonda con estandartes y pedestales iluminados. En el
centro hay un asset que se gira y se compara con su versión anterior. La tabla de ideas pide además:

- una revisión que se pueda comprobar («Hoja +21 % ✓ cambio cumplido»);
- la cadena de entrega con su responsable;
- dependencias («Desbloquea a 3 personas»);
- conjuntos que se suman por plataforma;
- optimización con opciones.

## Decisión

### 1 · La sala es un vídeo de Cycles (ADR 0017, técnica A) y no lleva nada del estudio
- `render/museo/escena.py` construye la sala con un script: rotonda, columnas con velas, estandartes con un emblema
  genérico, suelo pulido, haz de luz y cinco pedestales.
- Los **pedestales laterales salen vacíos**, y **todos los aros salen en un violeta neutro**. Regla de toda la fase 6
  (8 dic 2026): en un render no va nada que dependa del estudio, ni assets, ni nombres, ni colores de estado.
- `render/museo/capas.py` saca cuatro capas:
  - el póster;
  - el vídeo de 8 s en bucle;
  - la máscara: R es el aro, G y B el halo del suelo;
  - `anclas.json`: la cámara exacta en coordenadas de Three.js, el plato central, el sitio de la regla y cada pedestal
    lateral, con su punto 3D `world` y su caja en la imagen.

### 2 · Lo del estudio, en un solo lienzo de Three.js encima (`scene/museoEscena.ts`)
- El lienzo pinta primero el vídeo como fondo, con un shader que recolorea cada aro (y su halo) con la fase de su
  asset. Después pinta los assets reales con **la misma cámara del render**, recortada igual que el fondo
  (`setViewOffset`), así que se apoyan en los pedestales con su perspectiva.
- **Centro.** El asset elegido, en 3D:
  - se gira arrastrando y se acerca con la rueda, o con las flechas y +/−;
  - la cámara no se mueve: tiene que seguir coincidiendo con el vídeo;
  - la otra versión se ve como silueta translúcida, con la parte del objetivo en violeta, o con un deslizador;
  - tiene mapa de densidad, rayos X (`gms_tipo` en los extras del glTF: agarre, punta y colisión) y cuatro HDRI de luz.
- **Laterales.** Los siguientes assets de la lista por prioridad, también en 3D y girando despacio:
  - para no gastar memoria se carga la variante web LOD 1 si la hay;
  - las texturas, iconos y sonidos van en un cuadro;
  - un clic los pasa al centro.
- **Vista 2D** (sin WebGL o elegida): el póster con las miniaturas encajadas con las mismas cuentas.

### 3 · Revisión que se mide
- **Objetivos.** Un «pedir cambios» con un porcentaje («la hoja un 20 % más larga») guarda un objetivo
  `{part, metric, change}`.
  - El motor de assets publica las partes del modelo: nodos con nombre, con su caja.
  - La API mide el objetivo en la primera versión procesada después de la revisión (`goals_for`).
  - Tolera un 0,5 %.
  - Si no hay parte, se mide el modelo entero.
- **Cadena de entrega.** Sus etapas son configurables por estudio (`asset_pipelines`), cada una con su responsable.
  - Aprobar adelanta la etapa, apunta `asset.stage_advanced` en la crónica y avisa por correo al responsable siguiente.
  - «En el juego» no se puede pedir en una revisión: solo lo pone una build subida del mismo juego.
- **Prioridad.** `unblocks` cuenta las **personas distintas** que esperan a un asset: el responsable de la etapa
  actual de cada asset bloqueado, sin contar los terminados.
  - Las dependencias rechazan ciclos con un 409.
- **Conjuntos.** Suman los polígonos por plataforma con la variante optimizada de cada pieza. El límite es el del
  conjunto o, si no tiene, la suma de los presupuestos.
- **Optimizar con opciones.** `reprocess` acepta qué pasos aplicar (texturas, LOD, compresión) y para qué
  plataformas. El motor avisa cuando se salta un paso.
- **Más tipos.** Animaciones, texturas, UI y audio:
  - cada tipo solo juzga las métricas que le aplican (`KIND_METRICS`);
  - el audio se analiza sin dependencias: WAV completo, cabeceras de OGG y MP3.
- **Origen.** Se guarda desde dónde se subió cada versión (`--origin` de la CLI y el complemento
  `tools/blender/gms_museo.py`).

## Alternativas descartadas
- **Escena entera en Three.js en directo.** No llega a la calidad de la imagen en un portátil (ADR 0017).
- **Hornear los assets de la demo en los laterales**, como en la primera versión. Un estudio nuevo vería modelos que
  no son suyos. Se cambió a petición de Darío.
- **Mover la cámara para orbitar el asset.** Rompería la coincidencia con el vídeo. Por eso gira el objeto.
- **Comparar versiones solo con números.** La silueta y el deslizador enseñan *dónde* cambió. El objetivo medido dice
  *si* se cumplió.

## Consecuencias
- El vídeo (AV1 y H.264) y los HDRI van en la Release `escenas-v1` y los baja `scripts/escenas.sh`. En git solo van
  las anclas, la máscara y el póster.
- La regla de la persona de 1,75 m es honesta: con ella a escala real, la espada (1,27 m) sale más baja que en la
  imagen.
- Un estudio sin assets ve la sala con los pedestales vacíos y los aros apagados.
