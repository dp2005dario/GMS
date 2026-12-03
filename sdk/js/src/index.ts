/**
 * SDK de GMS para juegos web.
 *
 *   const gms = new GMS({ key: "gms_prod_…" });
 *   gms.onChange((values, version) => aplicar(values));
 *   await gms.start();
 *   const daño = gms.number("boss_damage", 40);
 *
 * Pregunta a GMS cada pocos segundos con ETag: si nada cambió, el servidor responde 304 sin cuerpo.
 * Si GMS no responde, el juego sigue con los últimos valores buenos (nunca se queda sin config).
 *
 * Telemetría: `gms.track("death", 1, { wave: 3 })`. Los eventos se agrupan y se envían cada pocos
 * segundos en un solo lote; al cerrar la pestaña se envía lo pendiente con sendBeacon.
 */

export type ConfigValues = Record<string, number | boolean>;
export type ChangeListener = (values: ConfigValues, version: number, changed: string[]) => void;

export type GMSOptions = {
  key: string;
  /** Dirección de GMS. Por defecto, la del propio sitio (`/api`). */
  apiUrl?: string;
  /** Cada cuánto se consulta la configuración, en milisegundos. */
  intervalMs?: number;
  /** Dirección del servicio de telemetría. Por defecto, `/ingest` en el propio sitio. */
  ingestUrl?: string;
  /** Cada cuánto se envía el lote de telemetría, en milisegundos. */
  flushMs?: number;
  /** Desactiva la telemetría (por ejemplo, si el jugador no la acepta). */
  telemetry?: boolean;
  fetch?: typeof fetch;
};

export type ReleaseInfo = {
  platform: string;
  channel: "stable" | "canary";
  build_number: number;
  version: string | null;
  telemetry_version: string;
  download_url: string;
  sha256: string;
};

/** Identificador estable del jugador en este dispositivo (decide si le toca la versión nueva). */
export function playerId(): string {
  const key = "gms.player";
  try {
    const stored = globalThis.localStorage?.getItem(key);
    if (stored) return stored;
    const id = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    globalThis.localStorage?.setItem(key, id);
    return id;
  } catch {
    return "anonimo";
  }
}

export type TrackedEvent = { type: string; v?: number; data?: Record<string, unknown> };

const MAX_QUEUE = 2000;
const MAX_BATCH = 200;

/** Cola de eventos con envío por lotes, reintento y límite de memoria. */
export class Telemetry {
  readonly session: string;
  /** Versión del juego con la que se juega («0.3.2+7»): GMS compara versiones durante un lanzamiento. */
  version: string | null = null;
  private queue: TrackedEvent[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private sending = false;
  dropped = 0;

  constructor(
    private readonly key: string,
    private readonly url: string,
    private readonly fetcher: typeof fetch,
    private readonly flushMs = 5000,
  ) {
    this.session = globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  }

  track(type: string, v?: number, data?: Record<string, unknown>) {
    if (this.queue.length >= MAX_QUEUE) {
      this.queue.shift(); // si no hay conexión mucho rato, se pierden los más antiguos, no la memoria
      this.dropped++;
    }
    this.queue.push(v === undefined ? (data ? { type, data } : { type }) : data ? { type, v, data } : { type, v });
  }

  get pending() {
    return this.queue.length;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.flush(), this.flushMs);
    globalThis.addEventListener?.("pagehide", this.beacon);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    globalThis.removeEventListener?.("pagehide", this.beacon);
    this.beacon();
  }

  /** Envía lo pendiente. Si falla, los eventos vuelven a la cola para el siguiente intento. */
  async flush(): Promise<boolean> {
    if (this.sending || this.queue.length === 0) return true;
    this.sending = true;
    const batch = this.queue.splice(0, MAX_BATCH);
    try {
      const response = await this.fetcher(`${this.url}/v1/events`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-GMS-Key": this.key },
        body: JSON.stringify({ session: this.session, ...(this.version ? { version: this.version } : {}), events: batch }),
        keepalive: true,
      });
      if (response.status === 401 || response.status === 422) return false; // no tiene sentido reintentar
      if (!response.ok) throw new Error(String(response.status));
      return true;
    } catch {
      this.queue.unshift(...batch.slice(0, MAX_QUEUE - this.queue.length));
      return false;
    } finally {
      this.sending = false;
    }
  }

  private beacon = () => {
    if (this.queue.length === 0) return;
    const body = JSON.stringify({
      session: this.session,
      ...(this.version ? { version: this.version } : {}),
      events: this.queue.splice(0, MAX_BATCH),
    });
    const url = `${this.url}/v1/events?key=${encodeURIComponent(this.key)}`;
    if (typeof navigator !== "undefined" && navigator.sendBeacon?.(url, body)) return;
    void this.fetcher(url, { method: "POST", body, keepalive: true }).catch(() => undefined);
  };
}

export class GMS {
  private values: ConfigValues = {};
  private version = -1;
  private etag: string | null = null;
  private listeners: ChangeListener[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private readonly options: Required<Omit<GMSOptions, "fetch">> & { fetch: typeof fetch };
  readonly telemetry: Telemetry | null;

  constructor(options: GMSOptions) {
    if (!options.key?.startsWith("gms_")) throw new Error("Clave de GMS no válida");
    this.options = {
      apiUrl: options.apiUrl ?? "/api",
      intervalMs: options.intervalMs ?? 2000,
      ingestUrl: options.ingestUrl ?? "/ingest",
      flushMs: options.flushMs ?? 5000,
      telemetry: options.telemetry ?? true,
      ...options,
      fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
    };
    this.telemetry = this.options.telemetry
      ? new Telemetry(options.key, this.options.ingestUrl, this.options.fetch, this.options.flushMs)
      : null;
  }

  /**
   * Pregunta a GMS qué versión debe jugar este jugador (la estable o la de un lanzamiento gradual)
   * y etiqueta con ella la telemetría, para que GMS pueda comparar y revertir si va peor.
   */
  async release(platform: string, player = playerId()): Promise<ReleaseInfo | null> {
    const params = new URLSearchParams({ platform, player });
    try {
      const response = await this.options.fetch(`${this.options.apiUrl}/v1/runtime/release?${params}`, {
        headers: { "X-GMS-Key": this.options.key },
      });
      if (!response.ok) return null;
      const info = (await response.json()) as ReleaseInfo;
      if (this.telemetry) this.telemetry.version = info.telemetry_version;
      return info;
    } catch {
      return null;
    }
  }

  /** Registra un evento de telemetría (se envía en el siguiente lote). */
  track(type: string, v?: number, data?: Record<string, unknown>) {
    this.telemetry?.track(type, v, data);
  }

  /** Descarga la configuración y empieza a vigilar cambios. */
  async start(): Promise<ConfigValues> {
    if (this.telemetry) {
      this.telemetry.track("session_start");
      this.telemetry.start();
    }
    await this.poll();
    this.schedule();
    return this.values;
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.telemetry) {
      this.telemetry.track("session_end");
      this.telemetry.stop();
    }
  }

  onChange(listener: ChangeListener): () => void {
    this.listeners.push(listener);
    return () => (this.listeners = this.listeners.filter((l) => l !== listener));
  }

  number(key: string, fallback: number): number {
    const value = this.values[key];
    return typeof value === "number" ? value : fallback;
  }

  flag(key: string, fallback = false): boolean {
    const value = this.values[key];
    return typeof value === "boolean" ? value : fallback;
  }

  get currentVersion() {
    return this.version;
  }

  get online() {
    return this.failures === 0;
  }

  /** Una consulta. Devuelve true si la configuración ha cambiado. */
  async poll(): Promise<boolean> {
    try {
      const response = await this.options.fetch(`${this.options.apiUrl}/v1/runtime/config`, {
        headers: { "X-GMS-Key": this.options.key, ...(this.etag ? { "If-None-Match": this.etag } : {}) },
      });
      if (response.status === 304) {
        this.failures = 0;
        return false;
      }
      if (!response.ok) throw new Error(`GMS respondió ${response.status}`);
      const body = (await response.json()) as { version: number; values: ConfigValues };
      this.etag = response.headers.get("ETag");
      this.failures = 0;
      const changed = Object.keys(body.values).filter((k) => body.values[k] !== this.values[k]);
      this.values = body.values;
      this.version = body.version;
      if (changed.length > 0) this.listeners.forEach((l) => l(this.values, this.version, changed));
      return changed.length > 0;
    } catch {
      this.failures++;
      return false; // se mantienen los últimos valores buenos
    }
  }

  private schedule() {
    // Si GMS falla, se espera más entre intentos (hasta 30 s) para no saturarlo al volver.
    const backoff = Math.min(this.options.intervalMs * 2 ** this.failures, 30_000);
    this.timer = setTimeout(async () => {
      await this.poll();
      if (this.timer !== null) this.schedule();
    }, backoff);
  }
}
