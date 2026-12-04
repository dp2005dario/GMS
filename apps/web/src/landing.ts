// Contenido de la portada (datos puros, con tests en landing.test.ts).

export const REPO_URL = "https://github.com/dp2005dario/GMS";

type Screen = { icon: string; name: string; what: string; today: string; ready: boolean };

export const SCREENS: Screen[] = [
  {
    icon: "🗺️",
    name: "Mapa del estudio",
    what: "Todos los juegos de un vistazo, como un terreno vivo donde una grieta es un error.",
    today: "La vista 3D llega en la fase 6; hoy, la barra lateral y la paleta de comandos (Ctrl K).",
    ready: false,
  },
  {
    icon: "⚛️",
    name: "Pipeline de builds",
    what: "Cada build subida con la CLI, verificada por tamaño y huella, por plataforma.",
    today: "gms build push · historial por plataforma · descarga firmada.",
    ready: true,
  },
  {
    icon: "🎛️",
    name: "LiveOps",
    what: "Cambiar valores del juego en vivo, con pasillo seguro y doble llave para lo crítico.",
    today: "Configuración con ETag en el SDK · aprobación de una segunda persona · «Revertir configuración».",
    ready: true,
  },
  {
    icon: "⏪",
    name: "Time-Travel QA",
    what: "Un bug llega con la repetición exacta de la partida y una nota de voz transcrita.",
    today: "Simulación determinista · Whisper en local · gms reproduce lo revive en tu PC.",
    ready: true,
  },
  {
    icon: "🌊",
    name: "Despliegues",
    what: "Versiones que llegan poco a poco a los jugadores y se revierten solas si empeoran.",
    today: "Etapas 5 % → 100 % · pruebas estadísticas de fallos y rendimiento · reversión automática.",
    ready: true,
  },
  {
    icon: "🌃",
    name: "Telemetría",
    what: "Jugadores, sesiones, errores y rendimiento por minuto y por versión.",
    today: "Ingesta en Go sobre Redis Streams · prueba de carga con k6.",
    ready: true,
  },
  {
    icon: "🏛️",
    name: "Museo de assets",
    what: "Cada modelo 3D con su presupuesto por plataforma, optimizado solo si no cabe.",
    today: "glTF-Transform, KTX2 y meshopt · búsqueda con CLIP · revisión anclada a un punto del modelo.",
    ready: true,
  },
  {
    icon: "📐",
    name: "Conectar un juego",
    what: "Un juego nuevo nace con sus entornos, plataformas, claves y SDK listos.",
    today: "dev, qa y prod creados solos · gms init · SDK @gms/sdk.",
    ready: true,
  },
  {
    icon: "🏢",
    name: "Equipo",
    what: "Invitaciones por enlace, pases de freelance que caducan solos y una crónica a prueba de cambios.",
    today: "Permisos aplicados también en PostgreSQL (RLS) · cadena de hashes verificable.",
    ready: true,
  },
  {
    icon: "🚪",
    name: "Portada",
    what: "Esta página: qué es GMS y cómo probarlo sin registrarse.",
    today: "Provisional; la definitiva, con su elenco de personajes, llega en la fase 6.",
    ready: true,
  },
];

export const JOURNEY: { step: string; detail: string }[] = [
  { step: "gms build push", detail: "La CLI sube la build directa al almacenamiento con una URL firmada; GMS comprueba tamaño y huella." },
  { step: "Despliegue gradual", detail: "La versión llega primero al 5 % de los jugadores, luego al 25, al 50 y al 100 %." },
  { step: "Telemetría", detail: "Los juegos mandan sesiones, errores y rendimiento; se agregan por minuto y por versión." },
  { step: "Vigilancia", detail: "En cada etapa, una prueba estadística compara la versión nueva con la estable." },
  { step: "Reversión automática", detail: "Si empeora, GMS la retira sola y deja escrito por qué en la crónica." },
  { step: "Bug con repetición", detail: "Quien juega reporta con un botón; el bug trae la partida exacta y gms reproduce la revive." },
];

export const ARCHITECTURE: { name: string; tech: string; why: string }[] = [
  { name: "API", tech: "Python · FastAPI · SQLAlchemy", why: "Asíncrona, tipada y con la documentación OpenAPI gratis en /api/docs." },
  { name: "Datos", tech: "PostgreSQL 17 · Row Level Security · pgvector", why: "El aislamiento entre estudios y los pases los aplica la propia base, no solo el código." },
  { name: "Eventos", tech: "Outbox → Redis Streams → SSE", why: "Nada se pierde entre la base y la web, y todo llega en tiempo real." },
  { name: "Telemetría", tech: "Go", why: "Miles de eventos por segundo con muy poca memoria." },
  { name: "CLI y copias", tech: "Go", why: "Un solo binario sin dependencias; copias cifradas con age y comprobadas restaurándolas." },
  { name: "Assets", tech: "Node · glTF-Transform · KTX-Software", why: "La librería de referencia de glTF solo existe en JavaScript." },
  { name: "IA local", tech: "Whisper · CLIP", why: "Transcripción y búsqueda sin servicios de pago ni datos fuera del PC." },
  { name: "Identidad", tech: "Keycloak", why: "OIDC estándar, registro abierto y la CLI con device flow." },
  { name: "Observabilidad", tech: "OpenTelemetry · Jaeger", why: "Una petición se sigue de Caddy a cada consulta, también a través de la cola de eventos." },
  { name: "Web", tech: "React 19 · Vite · Three.js", why: "Three.js solo se descarga cuando hace falta (juegos y visor 3D)." },
];
