/**
 * Grabación y reproducción exacta de partidas.
 *
 * Las simulaciones son deterministas (paso fijo de 1/60 s y aleatoriedad con semilla), así que una
 * partida queda descrita por completo con: el estado inicial, la entrada del jugador en cada fotograma
 * y la configuración de LiveOps en cada momento. No hace falta grabar vídeo.
 *
 * Para que el archivo no crezca sin límite, la grabadora guarda un «fotograma clave» (instantánea del
 * estado) cada 10 s y conserva solo los últimos ~60 s. Al reportar un bug, la repetición empieza en el
 * fotograma clave más antiguo. Al final se guarda un hash del estado: si al reproducirla el hash
 * coincide, la reproducción es idéntica bit a bit a lo que vio el jugador.
 */
import { rng, type Rng } from "./rng";

/** Sube cuando cambia la física o el formato: una repetición de otra versión no se puede verificar. */
export const REPLAY_VERSION = 2;

/** Lo mínimo que una simulación necesita para poder grabarse y reproducirse. */
export interface Simulation<I, C> {
  frame: number;
  config: C;
  step(input: I): void;
  snapshot(): Snapshot;
}

export type Snapshot = { state: Record<string, unknown>; rng: number };

export type Replay<I = unknown, C = unknown> = {
  v: number;
  game: "racing" | "dungeon";
  seed: number;
  /** Instantánea del estado justo antes del primer fotograma reproducido. */
  start: Snapshot;
  startFrame: number;
  endFrame: number;
  /** Entrada del jugador: [fotograma, entrada], solo cuando cambia. */
  inputs: [number, I][];
  /** Configuración de LiveOps: [fotograma, valores], solo cuando cambia. */
  configs: [number, C][];
  finalHash: string;
};

/** Copia los campos de datos de la simulación (sin funciones) y el estado de su generador aleatorio. */
export function takeSnapshot(sim: object): Snapshot {
  const state: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(sim)) {
    if (typeof value !== "function") state[key] = value;
  }
  return { state: JSON.parse(JSON.stringify(state)), rng: (sim as { random: Rng }).random.state };
}

/** Reconstruye una simulación a partir de una instantánea, sin pasar por su constructor. */
export function fromSnapshot<T extends object>(proto: T, snapshot: Snapshot): T {
  const sim = Object.create(proto) as T;
  Object.assign(sim, JSON.parse(JSON.stringify(snapshot.state)));
  const random = rng(0);
  random.state = snapshot.rng;
  (sim as unknown as { random: Rng }).random = random;
  return sim;
}

/** Hash FNV-1a de 64 bits (en hexadecimal) de la instantánea: huella del estado completo. */
export function hashSnapshot(snapshot: Snapshot): string {
  const text = JSON.stringify(snapshot);
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0; // multiplicador impar: no pierde bits
  }
  return h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
}

/** Redondea a milésimas: la entrada grabada y la que recibe la simulación son exactamente la misma. */
export const q = (n: number) => Math.round(n * 1000) / 1000;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export class Recorder<I, C> {
  private keyframes: { frame: number; snapshot: Snapshot }[] = [];
  private inputs: [number, I][] = [];
  private configs: [number, C][] = [];

  constructor(
    private readonly game: Replay["game"],
    private readonly seed: number,
    private readonly every = 600,
    private readonly keep = 7,
  ) {}

  /** Llamar justo antes de cada `sim.step(input)`, con la configuración ya aplicada. */
  beforeStep(sim: Simulation<I, C>, input: I) {
    if (sim.frame % this.every === 0 || this.keyframes.length === 0) {
      this.keyframes.push({ frame: sim.frame, snapshot: sim.snapshot() });
      if (this.keyframes.length > this.keep) {
        this.keyframes.shift();
        const from = this.keyframes[0].frame;
        // Conserva la última entrada y configuración anteriores al nuevo inicio: siguen vigentes
        this.inputs = trim(this.inputs, from);
        this.configs = trim(this.configs, from);
      }
    }
    const frame = sim.frame + 1;
    const lastInput = this.inputs[this.inputs.length - 1];
    if (!lastInput || !same(lastInput[1], input)) this.inputs.push([frame, structuredClone(input)]);
    const lastConfig = this.configs[this.configs.length - 1];
    if (!lastConfig || !same(lastConfig[1], sim.config)) this.configs.push([frame, structuredClone(sim.config)]);
  }

  /** La repetición desde el fotograma clave más antiguo hasta el estado actual. */
  export(sim: Simulation<I, C>): Replay<I, C> | null {
    const first = this.keyframes[0];
    if (!first) return null;
    return {
      v: REPLAY_VERSION,
      game: this.game,
      seed: this.seed,
      start: first.snapshot,
      startFrame: first.frame,
      endFrame: sim.frame,
      inputs: trim(this.inputs, first.frame).filter(([f]) => f <= sim.frame),
      configs: trim(this.configs, first.frame).filter(([f]) => f <= sim.frame),
      finalHash: hashSnapshot(sim.snapshot()),
    };
  }
}

/** Quita lo anterior a `from` salvo la última entrada vigente en ese momento. */
function trim<T>(list: [number, T][], from: number): [number, T][] {
  let keepFrom = 0;
  for (let i = 0; i < list.length; i++) if (list[i][0] <= from + 1) keepFrom = i;
  return list.slice(keepFrom);
}

/** Valor vigente en un fotograma: la última entrada con fotograma ≤ `frame`. */
function valueAt<T>(list: [number, T][], frame: number, from: number): { value: T; index: number } {
  let i = from;
  while (i + 1 < list.length && list[i + 1][0] <= frame) i++;
  return { value: list[i][1], index: i };
}

/** Reproduce una repetición fotograma a fotograma, con pausa, velocidad y salto a cualquier punto. */
export class ReplayPlayer<I, C, S extends Simulation<I, C>> {
  sim: S;
  playing = true;
  speed = 1;
  /** null mientras no ha llegado al final; true/false según coincida el hash final. */
  verified: boolean | null = null;
  private accumulator = 0;
  private inputIndex = 0;
  private configIndex = 0;

  constructor(
    readonly replay: Replay<I, C>,
    private readonly restore: (snapshot: Snapshot) => S,
    private readonly stepSeconds: number,
  ) {
    this.sim = restore(replay.start);
  }

  /** La repetición se grabó con otra versión de la simulación: se puede ver, pero no garantizar. */
  get incompatible() {
    return this.replay.v !== REPLAY_VERSION;
  }

  get total() {
    return this.replay.endFrame - this.replay.startFrame;
  }

  get position() {
    return this.sim.frame - this.replay.startFrame;
  }

  get ended() {
    return this.sim.frame >= this.replay.endFrame;
  }

  /** Avanza un fotograma exacto con la entrada y la configuración grabadas. */
  stepOnce() {
    if (this.ended) return;
    const frame = this.sim.frame + 1;
    const config = valueAt(this.replay.configs, frame, this.configIndex);
    const input = valueAt(this.replay.inputs, frame, this.inputIndex);
    this.configIndex = config.index;
    this.inputIndex = input.index;
    this.sim.config = structuredClone(config.value);
    this.sim.step(structuredClone(input.value));
    if (this.ended) this.verified = hashSnapshot(this.sim.snapshot()) === this.replay.finalHash;
  }

  /** Avanza según el tiempo real transcurrido, la velocidad elegida y si está en pausa. */
  advance(dt: number) {
    if (!this.playing || this.ended) return;
    this.accumulator += dt * this.speed;
    while (this.accumulator >= this.stepSeconds && !this.ended) {
      this.stepOnce();
      this.accumulator -= this.stepSeconds;
    }
    if (this.ended) this.playing = false;
  }

  /** Salta a una posición: vuelve al inicio y simula hasta ella (es muy rápido sin dibujar). */
  seek(position: number) {
    const target = this.replay.startFrame + Math.max(0, Math.min(position, this.total));
    if (target < this.sim.frame) {
      this.sim = this.restore(this.replay.start);
      this.inputIndex = 0;
      this.configIndex = 0;
      this.verified = null;
    }
    while (this.sim.frame < target) this.stepOnce();
    this.accumulator = 0;
  }

  /** Comprueba toda la repetición de golpe, sin dibujar: ¿se llega exactamente al mismo estado? */
  static verify<I, C, S extends Simulation<I, C>>(replay: Replay<I, C>, restore: (s: Snapshot) => S, step: number) {
    const player = new ReplayPlayer(replay, restore, step);
    player.seek(player.total);
    return player.verified === true;
  }
}
