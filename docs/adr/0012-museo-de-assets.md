# ADR 0012 · Museo de assets: motor propio en Node, CLIP local y presupuestos por plataforma

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
Un estudio sube cientos de modelos 3D: personajes, objetos, escenarios, vehículos, armas. Hay tres preguntas que hoy se responden a ojo:

1. **¿Cabe en cada plataforma?** Un personaje de 979.000 triángulos va bien en PC y hunde una Switch.
2. **¿Qué hacemos si no cabe?** Rehacerlo a mano cuesta días a un artista.
3. **¿Ya lo teníamos?** Nadie recuerda si «barril grande» y «tonel de roble» son el mismo modelo.

El museo tiene que contestar las tres solo, al subir. Las condiciones son las de siempre: **gratis**, todo en el PC (nada de servicios de pago de optimización o de IA) y pensado para miles de assets.

## Decisión
1. **Motor de assets propio en Node (`services/worker-assets`)** con glTF-Transform, meshoptimizer y sharp. glTF-Transform es la librería de referencia para editar glTF, y solo existe en JavaScript. El motor es un servicio HTTP interno sin estado: recibe la clave del original en el almacenamiento y devuelve la ficha técnica, la miniatura, las comprobaciones y las variantes. **No toca la base de datos.**
2. **La cola sigue en PostgreSQL** (`asset_versions.status = 'pending'` con `FOR UPDATE SKIP LOCKED`), igual que las notas de voz (ADR 0008). La recorre el worker de IA (Python), que llama al motor, calcula el embedding CLIP y guarda el resultado. Un solo patrón de cola en todo GMS, y el modelo CLIP se carga una vez para la cola y la búsqueda.
3. **Formatos:** GLB y glTF con todo incrustado tal cual, y FBX convertido con FBX2glTF (BSD, dentro del paquete npm `fbx2gltf`). Se guarda siempre el original. Un GLB que apunta a texturas aparte se rechaza con un mensaje que explica cómo exportarlo bien.
4. **Ficha técnica + validador oficial de Khronos.** De cada versión: triángulos, vértices, llamadas de dibujo, materiales, texturas con su memoria estimada en GPU, huesos, animaciones con su duración, caja envolvente y tamaño. Además, comprobaciones con sentido para un artista: pivote en la base, tamaño razonable para su tipo, escalas sin aplicar y mallas o materiales sin nombre.
5. **Presupuestos por tipo × plataforma**, con valores de serie y editables por estudio (owner/admin). Switch es la más estricta, la web también por la descarga, y PlayStation y Steam son holgadas. El semáforo es verde, **ámbar desde el 80 %** o rojo, con el motivo concreto de cada métrica («Triángulos: 979.305 de 20.000»). El lado máximo de textura es un **tope**, no un gasto: o verde o rojo, nunca ámbar.
6. **Optimización automática solo para las plataformas en rojo.** Las variantes se guardan aparte y el original no se toca. Los pasos:
   - limpieza sin pérdida (dedup, prune, weld);
   - unir materiales si sobran;
   - simplificar la geometría **por pieza**, con el reparto proporcional a lo que pesa cada una;
   - texturas a potencia de dos y a **KTX2** (ETC1S para color, UASTC para normales; 4 veces menos memoria de GPU que PNG). Si no hay KTX-Software, WebP;
   - LOD1 y LOD2;
   - compresión meshopt.

   Cada paso queda anotado: es el «antes y después» que se enseña.
7. **Miniaturas con un rasterizador por software propio** (z-buffer, texturas, skinning en pose de reposo). Así no hacen falta GPU ni navegador headless, que en un contenedor en Windows fallan o pesan cientos de MB.
8. **Búsqueda con CLIP local** (`clip-ViT-B-32` para la imagen y `clip-ViT-B-32-multilingual-v1` para el texto en español), con **pgvector** (`vector(512)`) en la misma base y con Row Level Security. La puntuación es **híbrida**: similitud imagen↔texto + 0,15 × fracción de palabras de la consulta que aparecen en el nombre, la descripción o las etiquetas (sin acentos, plurales ni palabras vacías).
9. **Duplicados:** igual sha256 = mismo archivo (409 al subir). Similitud de imagen ≥ **0,98** = sospecha de duplicado: se avisa en la ficha y con un evento.
10. **Revisión con comentarios anclados** a la posición de cámara y, si había animación, al fotograma. Estados `wip → review → approved / changes_requested`: suben owner/admin/developer/artist, aprueban owner/admin y QA comenta. Todo va a la crónica.
11. **Licencias como dato**: autor, licencia y fuente en cada asset. La web los muestra en la ficha y en el pie del museo, avisa de las CC BY (hay que citar) y de las no comerciales.

## Alternativas descartadas
- **gltfpack (CLI de meshoptimizer) en vez de glTF-Transform:** optimiza muy bien, pero es una caja negra. No deja contar los pasos ni optimizar solo lo que se pasa del presupuesto.
- **Blender en modo headless:** convierte casi todo, pero son ~1 GB de imagen y un proceso lento por cada subida.
- **Servicios de optimización (Simplygon, InstaLOD) o de búsqueda (APIs de embeddings):** de pago o con límites que cobran. Rompen la regla de «todo gratis».
- **Un almacén vectorial aparte (Qdrant, Milvus):** un servicio más que copiar y respaldar. pgvector entra en las copias cifradas de siempre (ADR 0010) y respeta Row Level Security sin código extra.
- **Comparar texto con texto (embedding de la consulta frente al del nombre):** medido con los modelos reales, da 0,86–0,97 para todo y no separa nada. Por eso la parte de texto es léxica.
- **Umbral de duplicado de 0,95:** con los packs de KayKit marcaba como «duplicadas» piezas distintas del mismo pack (0,95–0,97). Un duplicado de verdad, aunque esté retocado, da 0,98–1,0.
- **`simplify` de glTF-Transform sobre el modelo entero:** con mallas con aristas duras (Kenney, Sketchfab) no bajaba: el MAD A14 se quedaba en 67.000 triángulos. Al pasar a simplificar por pieza, las piezas que no bajan pierden las costuras de normales (se sueldan por posición y se recalculan las normales). Las que tampoco bajan así pasan por `simplifySloppy`, y el motor lo avisa para que alguien las revise de cerca.

## Consecuencias
- **El caso estrella, comprobado en vivo en la demo.** Thornwarden (Sketchfab, CC BY 4.0) llega con 979.305 triángulos y 66,9 MB: rojo en las cuatro plataformas. La variante de Switch baja a **13.117 triángulos y 1,7 MB**, con LOD1 y LOD2, y queda en verde. Además, la comprobación del pivote encontró un fallo real del modelo: está centrado, no apoyado en el suelo.
- **Lo que no se arregla solo se dice.** El MAD A14 sigue en rojo en Switch y web por materiales (11 de 6): unirlos sin un atlas a mano rompería el coche. El motor lo deja escrito en vez de esconderlo.
- **Las versiones se comparan.** El capitán de los tercios v1 (sin esqueleto) → v2 sale como «+33 huesos, animaciones nuevas: Attack, Casual_Walk, Idle, Running, Walking».
- **Límite conocido del CLIP multilingüe:** algunas palabras españolas («cofre», «tonel») no las capta bien. La parte léxica lo compensa si el asset está bien nombrado o etiquetado. Un modelo más grande (SigLIP multilingüe) queda para cuando haga falta.
- **La imagen de PostgreSQL pasa a `pgvector/pgvector:pg17-trixie`.** La variante bookworm tiene otra glibc y descuadra la colación de una base existente. Al cambiar de imagen hay que hacer `REINDEX` de las bases.
- **Las copias siguen funcionando con pgvector.** La migración 0010 crea la extensión también en `template1`, y la comprobación restaura con `--no-comments`, porque el rol `gms_backup` no puede crear extensiones.
- **Los modelos grandes de la demo no van en git.** Los originales de Meshy y Sketchfab (de 17 a 70 MB) viven en la Release `assets-demo-v1` de GitHub. `scripts/assets-demo.sh` los baja y los comprueba con `scripts/assets-demo.sha256`. Si faltan, la demo se siembra sin ellos y lo dice en el log.
- **El visor web carga el GLB tal como lo deja el motor:** meshopt y KTX2. Necesita el transcodificador de Basis, que la web sirve en `/basis/`. El GLB pasa por la API con el token, así que el almacenamiento no necesita CORS.
- **Escala:** listados paginados por cursor, índices por estudio (fecha, tipo, revisión), GIN para etiquetas y semáforos, e índices HNSW para la búsqueda. El proceso va en segundo plano, y los modelos pesados (minutos) no bloquean a los ligeros, que la demo sube primero.
