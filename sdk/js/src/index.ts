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
 */

export type ConfigValues = Record<string, number | boolean>;
export type ChangeListener = (values: ConfigValues, version: number, changed: string[]) => void;

export type GMSOptions = {
  key: string;
  /** Dirección de GMS. Por defecto, la del propio sitio (`/api`). */
  apiUrl?: string;
  /** Cada cuánto se consulta la configuración, en milisegundos. */
  intervalMs?: number;
  fetch?: typeof fetch;
};

export class GMS {
  private values: ConfigValues = {};
  private version = -1;
  private etag: string | null = null;
  private listeners: ChangeListener[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private failures = 0;
  private readonly options: Required<Omit<GMSOptions, "fetch">> & { fetch: typeof fetch };

  constructor(options: GMSOptions) {
    if (!options.key?.startsWith("gms_")) throw new Error("Clave de GMS no válida");
    this.options = {
      apiUrl: options.apiUrl ?? "/api",
      intervalMs: options.intervalMs ?? 2000,
      ...options,
      fetch: options.fetch ?? globalThis.fetch.bind(globalThis),
    };
  }

  /** Descarga la configuración y empieza a vigilar cambios. */
  async start(): Promise<ConfigValues> {
    await this.poll();
    this.schedule();
    return this.values;
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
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
