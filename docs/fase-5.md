# Fase 5 · Especificación

Tres bloques, en este orden: **1. Assets (el museo)**, **2. Equipo y permisos**, **3. Portada**.
Cada bloque termina con tests en verde, comprobación real en la web (también en la demo), ADR si hay
decisiones nuevas, `CLAUDE.md` actualizado y commit + push. La interfaz sigue siendo provisional (la
definitiva es la fase 6), pero la API y los datos deben dar ya TODO lo que la pantalla «Museo de assets»
necesitará: ficha técnica, presupuesto por plataforma, antes/después, versiones, revisión y búsqueda.

Reglas de siempre: todo gratis, en español, logos oficiales de plataformas, nada que se ejecute fuera del PC
salvo lo gratuito ya acordado.

---

## 1 · Assets

### Formatos
- **glTF/GLB** nativo.
- **FBX** → convertido a GLB automáticamente al subir (FBX2glTF, gratuito). Se guarda el original.
- Texturas sueltas PNG/JPG (opcional en esta fase si complica).

### Modelo de datos (migración nueva, con RLS como el resto)
- `assets`: estudio, juego (opcional: un asset puede ser de todo el estudio), nombre, `kind`
  (`character` · `prop` · `environment` · `vehicle` · `weapon`), etiquetas, estado de revisión
  (`wip` → `review` → `approved` / `changes_requested`), versión actual, creado por/fecha.
- `asset_versions`: número, objeto original + GLB normalizado, sha256 (dedupe por contenido), tamaño,
  **ficha técnica** (jsonb), miniatura, quién la subió, nota de cambios, diff respecto a la anterior
  («+12 % triángulos», «texturas 4K → 2K»…).
- `asset_budgets`: por estudio, `kind` × plataforma → límites de triángulos, vértices, materiales, memoria de
  texturas, tamaño máximo de textura, huesos, tamaño de archivo. Valores por defecto razonables y documentados
  (Switch la más estricta; web también estricta por descarga; PS/Steam holgadas).
- `asset_variants`: variante optimizada por plataforma (GLB + ficha + si cumple).
- `asset_reviews`: comentarios y decisiones de revisión (con autor).
- Embeddings para la búsqueda (ver CLIP) con **pgvector**.

### Pipeline al subir (nuevo `worker-assets`, Node + glTF-Transform; cola con `FOR UPDATE SKIP LOCKED`
como el worker de Whisper)
1. Validar (gltf-validator) y normalizar a GLB.
2. **Ficha técnica**: triángulos, vértices, mallas, materiales, texturas (nº, resoluciones, memoria estimada
   en GPU), huesos, animaciones (nombres y duración), caja envolvente, tamaño.
3. **Miniatura** (render a PNG; three.js en Node/headless o la opción gratuita más robusta).
4. **Presupuesto**: semáforo 🟢🟡🔴 por plataforma con el motivo concreto de cada 🔴.
5. **Optimización automática** por plataforma que no cumpla: `simplify` (meshoptimizer) para LODs
   (LOD0/1/2), `weld`/`dedup`/`prune`, compresión meshopt, texturas redimensionadas y a **KTX2** (o WebP si
   KTX2 da guerra en Windows/Docker; documentarlo). Guardar **antes/después** con cifras.
6. **CLIP** (modelo local, p. ej. `clip-vit-base-patch32` vía transformers/onnx en un worker Python, o el que
   mejor encaje): embedding de la miniatura (y del nombre/etiquetas). Búsqueda en lenguaje natural
   («espada dorada con gemas»), «parecidos a este» y **detección de duplicados** (similitud > umbral, avisar
   al subir).
7. Evento en tiempo real al terminar (outbox) → la web se actualiza sola.

### API
- Subida con URL firmada (como las builds) + `complete`; listado con filtros (tipo, estado, plataforma en
  rojo, etiquetas, juego), detalle con todas las versiones y variantes, descarga de original/variante,
  búsqueda semántica, cambiar estado de revisión y comentar (roles: `artist` sube, el responsable aprueba),
  CRUD de presupuestos (owner/admin).
- Todo a la crónica (auditoría encadenada).

### CLI
- `gms asset push <archivo> --kind character --tags caballero,mazmorra`
- `gms asset list [--red switch]` · `gms asset search "espada dorada"` · `gms asset pull <id> --platform switch`

### Web (provisional)
Pestaña **Assets** por estudio/juego: rejilla de miniaturas con semáforos por plataforma (logos oficiales),
buscador semántico, filtros, detalle con visor 3D (three.js, girar/zoom, ver LODs y wireframe), ficha
técnica, antes/después de la optimización, historial de versiones y revisión con comentarios.

### Demo («Estudio Cronos»)
- Decenas de assets CC0: los coches de Kenney y lo de KayKit que ya están en el repo, más **Quaternius**
  (personajes animados CC0). Licencias en `LICENSE-*`.
- **2–3 personajes realistas generados con Meshy** (plan gratuito, licencia CC BY 4.0 → crédito en el README).
  Darío los genera y los deja en `apps/web/public/assets/meshy/` (o donde indique Claude Code). Deben salir
  🔴 en Switch y quedar 🟢 tras la optimización: es la mejor demostración del museo.
- Algún asset en `review` y alguno con `changes_requested` y comentarios, para que la revisión se vea viva.
- Un duplicado a propósito para que la detección de duplicados tenga algo que enseñar.

### Escala y pruebas
- Pensado para miles de assets: paginación, índices, procesado en segundo plano.
- Tests: ficha técnica con modelos de prueba pequeños, semáforos, optimización (cumple tras optimizar),
  dedupe por sha256, búsqueda CLIP (al menos un test real con modelo pequeño o uno simulado + uno manual),
  permisos (un `artist` no aprueba; otro estudio no ve nada).

---

## 2 · Equipo y permisos ✅ (ADR 0013)

- **Invitaciones por enlace** (no hay servicio de email gratuito fiable): enlace firmado, de un solo uso, con
  rol, caducidad y quién lo creó. Revocables. Al aceptarlo, si no tiene cuenta, Keycloak con registro abierto.
- **Pases de freelance**: acceso limitado a ciertos juegos y **hasta una fecha**; al caducar, se pierde el
  acceso solo (comprobado en la API y en RLS si es posible).
- **Matriz de permisos** visible: qué puede hacer cada rol (owner, admin, developer, qa, artist…).
- Cambiar rol, quitar miembros (no se puede quitar al último owner), todo a la crónica.
- **Crónica del equipo**: quién hizo qué, filtrable, con la verificación de la cadena de hashes visible.
- Tests de permisos exhaustivos (incluida la caducidad de pases).

## 3 · Portada (landing) ✅ (provisional)

- Página pública en `/` para quien no ha iniciado sesión: qué es GMS, las 10 pantallas/capacidades,
  arquitectura resumida, botones **«Probar la demo · sin registro»**, «Crear cuenta» e «Iniciar sesión»,
  enlace a GitHub. Rápida (sin cargar Three.js de entrada) y accesible.
- La versión bonita y definitiva llega en la fase 6 con su imagen asentada.
