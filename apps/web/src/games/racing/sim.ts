/**
 * Motor de la carrera. Determinista: paso fijo de 1/60 s y aleatoriedad con semilla.
 * Física arcade: agarre configurable (derrape), turbo que se carga derrapando, choques con muros.
 */
import * as dm from "../shared/detmath";
import { type Snapshot, fromSnapshot, takeSnapshot } from "../shared/replay";
import { rng } from "../shared/rng";
import { ROAD_HALF_WIDTH, SAMPLES, SPACING, at, curvature, nearestIndex, radiusAt } from "./track";

export const STEP = 1 / 60;
export const LAPS = 3;

export type RacingConfig = {
  top_speed: number; // km/h
  boost_power: number;
  rival_count: number;
  rival_skill: number;
  infinite_boost: boolean;
};

export const RACING_DEFAULTS: RacingConfig = {
  top_speed: 220,
  boost_power: 1,
  rival_count: 5,
  rival_skill: 0.92,
  infinite_boost: false,
};

export type Controls = { throttle: number; steer: number; drift: boolean; boost: boolean };

export type Car = {
  id: number;
  model: number;
  x: number;
  z: number;
  heading: number;
  vx: number;
  vz: number;
  speed: number;
  steer: number;
  boost: number;
  boosting: boolean;
  drifting: boolean;
  idx: number;
  lap: number;
  checkpoint: boolean;
  finishedAt: number | null;
  wallHit: number;
  lane: number;
  skillJitter: number;
  wheelSpin: number;
};

export type Phase = "countdown" | "racing" | "finished";

export class Race {
  /** Instantánea del estado completo (para grabar y reproducir partidas). */
  snapshot(): Snapshot {
    return takeSnapshot(this);
  }

  static restore(snapshot: Snapshot): Race {
    return fromSnapshot(Race.prototype, snapshot);
  }

  frame = 0;
  phase: Phase = "countdown";
  cars: Car[] = [];
  finishOrder: number[] = [];
  events: string[] = [];
  private random: () => number;

  constructor(
    public readonly seed: number,
    public config: RacingConfig = RACING_DEFAULTS,
  ) {
    this.random = rng(seed);
    this.cars.push(this.makeCar(0));
    this.syncRivals();
  }

  get player() {
    return this.cars[0];
  }

  get countdown() {
    return Math.max(0, 3 - this.frame * STEP);
  }

  /** Posición de carrera (1 = primero) de cada coche. */
  standings(): Car[] {
    return [...this.cars].sort((a, b) => {
      const fa = a.finishedAt ?? Infinity;
      const fb = b.finishedAt ?? Infinity;
      if (fa !== fb) return fa - fb;
      return b.lap * SAMPLES + b.idx - (a.lap * SAMPLES + a.idx);
    });
  }

  step(playerControls: Controls) {
    this.frame++;
    this.events = [];
    this.syncRivals();
    if (this.phase === "countdown" && this.countdown <= 0) {
      this.phase = "racing";
      this.events.push("go");
    }
    const frozen = this.phase === "countdown";
    for (const car of this.cars) {
      const controls = car.id === 0 ? playerControls : this.ai(car);
      this.drive(car, frozen ? { throttle: 0, steer: 0, drift: false, boost: false } : controls);
    }
    this.collide();
  }

  /** IA: sigue la trazada mirando adelante, frena antes de curvas cerradas y usa turbo en recta. */
  ai(car: Car, skill = this.config.rival_skill * car.skillJitter): Controls {
    const look = Math.round((10 + car.speed * 0.5) / SPACING);
    const t = at(car.idx + look);
    const lane = car.lane * (1 - Math.min(curvature(car.idx, 40) * 1.5, 0.8));
    const tx = t.x + t.nx * lane;
    const tz = t.z + t.nz * lane;
    const desired = dm.atan2(tx - car.x, tz - car.z);
    const diff = wrapAngle(desired - car.heading);
    // Planificación de velocidad: para cada curva de los próximos 160 m, la velocidad máxima que
    // permite su radio (v = √(a·R)) y si da tiempo a frenar hasta ella (v² = v₀² + 2·a·d).
    const grip = 15 * skill;
    let allowed = maxSpeed(this.config, skill);
    for (let d = 8; d <= 160; d += 8) {
      const r = radiusAt(car.idx + Math.round(d / SPACING));
      const corner = Math.sqrt(grip * r);
      allowed = Math.min(allowed, Math.sqrt(corner * corner + 2 * 26 * d));
    }
    const straight = curvature(car.idx, Math.round(80 / SPACING)) < 0.15;
    return {
      throttle: car.speed > allowed + 1 ? -1 : car.speed > allowed - 2 ? 0.3 : 1,
      steer: clamp(-diff * 2.4, -1, 1), // dirección +1 = derecha, que reduce el rumbo
      drift: false,
      boost: straight && car.boost > 0.3,
    };
  }

  private drive(car: Car, c: Controls) {
    const cfg = this.config;
    const skill = car.id === 0 ? 1 : cfg.rival_skill * car.skillJitter;
    let max = maxSpeed(cfg, skill);
    if (cfg.infinite_boost) car.boost = 1;
    car.boosting = c.boost && car.boost > 0.02 && c.throttle > 0;
    if (car.boosting) {
      max *= 1 + 0.35 * cfg.boost_power;
      if (!cfg.infinite_boost) car.boost = Math.max(0, car.boost - 0.55 * STEP);
    }
    // Velocidad longitudinal
    if (c.throttle > 0) car.speed += (car.boosting ? 30 : 20) * c.throttle * (1 - car.speed / max) * STEP;
    else if (c.throttle < 0) car.speed = Math.max(-12, car.speed + 38 * c.throttle * STEP);
    else car.speed *= 1 - 0.6 * STEP;
    if (car.speed > max) car.speed -= 18 * STEP;

    // Giro: más ágil a poca velocidad, más abierto en derrape
    car.drifting = c.drift && car.speed > 18;
    car.steer += (c.steer - car.steer) * Math.min(1, 10 * STEP);
    const grip = clamp(car.speed / 16, 0, 1) * (1 - 0.35 * clamp(car.speed / max, 0, 1));
    car.heading -= car.steer * 2.1 * grip * (car.drifting ? 1.5 : 1) * STEP * Math.sign(car.speed || 1);
    if (car.drifting) {
      car.speed *= 1 - 0.18 * STEP;
      if (Math.abs(car.steer) > 0.3) car.boost = Math.min(1, car.boost + 0.5 * STEP);
    }

    // La velocidad real persigue a la dirección del morro (poco agarre = derrape)
    const fx = dm.sin(car.heading);
    const fz = dm.cos(car.heading);
    const hold = Math.min(1, (car.drifting ? 2.2 : 11) * STEP);
    car.vx += (fx * car.speed - car.vx) * hold;
    car.vz += (fz * car.speed - car.vz) * hold;
    car.x += car.vx * STEP;
    car.z += car.vz * STEP;
    car.wheelSpin += car.speed * STEP * 1.6;

    // Muros: se empuja hacia la pista, se pierde velocidad y la cámara tiembla
    car.idx = nearestIndex(car.x, car.z, car.idx);
    const p = at(car.idx);
    const lateral = (car.x - p.x) * p.nx + (car.z - p.z) * p.nz;
    const limit = ROAD_HALF_WIDTH - 1.1;
    if (Math.abs(lateral) > limit) {
      const push = lateral - Math.sign(lateral) * limit;
      car.x -= p.nx * push;
      car.z -= p.nz * push;
      const vn = car.vx * p.nx + car.vz * p.nz;
      car.vx -= p.nx * vn * 1.3;
      car.vz -= p.nz * vn * 1.3;
      car.speed *= 0.985;
      if (car.wallHit <= 0 && car.id === 0) this.events.push("wall");
      car.wallHit = 0.25;
    }
    car.wallHit = Math.max(0, car.wallHit - STEP);

    // Vueltas: meta en el índice 0, punto de control a mitad de circuito
    if (car.idx > SAMPLES * 0.45 && car.idx < SAMPLES * 0.55) car.checkpoint = true;
    if (car.checkpoint && car.idx < SAMPLES * 0.05) {
      car.checkpoint = false;
      car.lap++;
      if (car.id === 0) this.events.push(car.lap > LAPS ? "finish" : "lap");
      if (car.lap > LAPS && car.finishedAt === null) {
        car.finishedAt = this.frame;
        this.finishOrder.push(car.id);
        if (car.id === 0) this.phase = "finished";
      }
    }
  }

  private collide() {
    for (let i = 0; i < this.cars.length; i++) {
      for (let j = i + 1; j < this.cars.length; j++) {
        const a = this.cars[i];
        const b = this.cars[j];
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = dm.hypot(dx, dz);
        if (d > 0 && d < 3.4) {
          const push = (3.4 - d) / 2;
          a.x -= (dx / d) * push;
          a.z -= (dz / d) * push;
          b.x += (dx / d) * push;
          b.z += (dz / d) * push;
          const avg = (a.speed + b.speed) / 2;
          a.speed = a.speed * 0.9 + avg * 0.1;
          b.speed = b.speed * 0.9 + avg * 0.1;
        }
      }
    }
  }

  /** LiveOps puede cambiar el número de rivales en plena carrera: entran por detrás o se retiran. */
  private syncRivals() {
    const wanted = Math.round(clamp(this.config.rival_count, 0, 9)) + 1;
    while (this.cars.length < wanted) this.cars.push(this.makeCar(this.cars.length));
    if (this.cars.length > wanted) this.cars.length = wanted;
  }

  private makeCar(id: number): Car {
    // Parrilla de salida justo después de la meta, en dos columnas
    const row = Math.floor(id / 2);
    const startIdx = Math.round((6 + row * 9) / SPACING);
    const idx = SAMPLES - startIdx;
    const p = at(idx);
    const side = id % 2 === 0 ? -3.2 : 3.2;
    const late = this.phase !== "countdown" && id > 0;
    const spawn = late ? this.lastCarIndex() - Math.round(30 / SPACING) : idx;
    const q = at(spawn);
    return {
      id,
      model: id === 0 ? 0 : 1 + ((id - 1) % 5),
      x: (late ? q.x : p.x) + (late ? q.nx : p.nx) * side,
      z: (late ? q.z : p.z) + (late ? q.nz : p.nz) * side,
      heading: dm.atan2(late ? q.tx : p.tx, late ? q.tz : p.tz),
      vx: 0,
      vz: 0,
      speed: 0,
      steer: 0,
      boost: 0.5,
      boosting: false,
      drifting: false,
      idx: ((late ? spawn : idx) + SAMPLES) % SAMPLES,
      lap: late ? (this.cars.at(-1)?.lap ?? 1) : 0,
      checkpoint: late ? (this.cars.at(-1)?.checkpoint ?? true) : true,
      finishedAt: null,
      wallHit: 0,
      lane: (this.random() - 0.5) * 9,
      skillJitter: 0.94 + this.random() * 0.1,
      wheelSpin: 0,
    };
  }

  private lastCarIndex() {
    const last = this.standings().at(-1);
    return last ? last.idx : 0;
  }

  fingerprint(): string {
    return this.cars.map((c) => `${c.x.toFixed(3)},${c.z.toFixed(3)},${c.lap}`).join("|") + `|${this.frame}`;
  }
}

export function maxSpeed(cfg: RacingConfig, skill: number) {
  return (cfg.top_speed / 3.6) * skill;
}

export function wrapAngle(a: number) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
