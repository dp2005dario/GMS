# ADR 0006 · QA: repeticiones deterministas en vez de vídeo

**Estado:** aceptada · **Fecha:** 2026-12-02

## Contexto
«No lo puedo reproducir» es la respuesta más cara de QA. Un vídeo enseña el síntoma, pero no deja inspeccionar el estado, pesa mucho y no sirve para comprobar si un arreglo funciona.

## Decisión
- Las simulaciones son **deterministas**: paso fijo de 1/60 s y aleatoriedad con semilla (mulberry32, cuyo estado es un solo entero).
- El juego graba sin parar, con coste casi nulo: la **entrada del jugador** y la **configuración de LiveOps** solo cuando cambian, y un **fotograma clave** (instantánea completa del estado) cada 10 s. Se conservan los últimos ~60 s.
- La entrada se **cuantiza a milésimas** antes de llegar a la simulación, así lo grabado y lo simulado son exactamente lo mismo.
- Al reportar, se guarda la repetición desde el fotograma clave más antiguo y un **hash FNV-1a de 64 bits** del estado final. El visor reproduce y compara el hash: coincidencia = reproducción idéntica bit a bit.
- El juego envía el reporte con su clave de entorno (límite de 30 por hora y entorno). La repetición pasa por la API al visor para no depender de CORS en el almacenamiento.

## Consecuencias
- Un minuto de partida ocupa decenas de KB (unos pocos KB comprimido) frente a decenas de MB de vídeo.
- Se puede pausar, ir fotograma a fotograma y saltar a cualquier punto (resimulando desde el fotograma clave).
- El hash detecta cuándo una repetición ya no corresponde al código actual (por ejemplo, tras cambiar la física). Para reproducir builds antiguas habrá que guardar la versión de la simulación junto a la repetición.
- **Matemáticas deterministas.** Al probarlo en un navegador real se vio que `Math.sin`, `Math.cos`, `Math.atan2` y `Math.exp` no dan los mismos decimales en Chrome 156 que en Node 22: el estándar deja que cada motor las aproxime a su manera. Las simulaciones usan `shared/detmath.ts` (algoritmos de fdlibm con solo `+ − × ÷` y `√`, que IEEE 754 fija bit a bit y JavaScript no puede fusionar). Un test guarda la huella de referencia de esas funciones; se comprobó idéntica en Chrome 156 y Node 22.
- La versión del formato (`REPLAY_VERSION`) sube cuando cambia la física: el visor avisa de que una repetición antigua puede no coincidir.
