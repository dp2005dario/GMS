/**
 * Motor de «Cripta Cronos»: combate en una sala de mazmorra contra oleadas de esqueletos y un jefe.
 * Determinista (paso fijo 1/60 s, aleatoriedad con semilla). El dibujo y las animaciones solo leen el estado.
 */
import * as dm from "../shared/detmath";
import { type Snapshot, fromSnapshot, takeSnapshot } from "../shared/replay";
import { rng } from "../shared/rng";

export const STEP = 1 / 60;
export const ROOM = 13.2; // medio lado jugable (m)
export const PILLARS: [number, number][] = [[-6.5, -6.5], [6.5, -6.5], [-6.5, 6.5], [6.5, 6.5]];
const PILLAR_RADIUS = 1.5;

export type DungeonConfig = {
  wave_size: number;
  enemy_speed: number;
  hero_damage: number;
  boss_hp: number;
  god_mode: boolean;
};

export const DUNGEON_DEFAULTS: DungeonConfig = { wave_size: 6, enemy_speed: 1, hero_damage: 30, boss_hp: 1000, god_mode: false };

export type HeroInput = { x: number; z: number; attack: boolean; dodge: boolean };
export type EnemyKind = "minion" | "rogue" | "warrior" | "mage" | "boss";

type Stats = { hp: number; damage: number; speed: number; range: number; windup: number; recover: number; radius: number };
const KINDS: Record<EnemyKind, Stats> = {
  minion: { hp: 45, damage: 8, speed: 3.1, range: 1.7, windup: 0.5, recover: 0.6, radius: 0.55 },
  rogue: { hp: 32, damage: 6, speed: 4.4, range: 1.6, windup: 0.35, recover: 0.45, radius: 0.5 },
  warrior: { hp: 80, damage: 13, speed: 2.5, range: 1.9, windup: 0.6, recover: 0.7, radius: 0.65 },
  mage: { hp: 38, damage: 10, speed: 2.6, range: 8, windup: 0.8, recover: 1.8, radius: 0.5 },
  boss: { hp: 1000, damage: 26, speed: 2.1, range: 3.2, windup: 0.95, recover: 1.1, radius: 1.5 },
};

export type HeroState = "idle" | "run" | "attack" | "dodge" | "hit" | "dead";
export type EnemyState = "spawn" | "chase" | "windup" | "strike" | "recover" | "hit" | "dead";

export type Hero = {
  x: number; z: number; facing: number; hp: number; state: HeroState; t: number;
  combo: number; queued: boolean; hitDone: boolean; dodgeCd: number; respawn: number; invuln: number;
};

export type Enemy = {
  id: number; kind: EnemyKind; x: number; z: number; facing: number; hp: number; maxHp: number;
  state: EnemyState; t: number; attack: "slash" | "slam" | "spin" | "cast"; flash: number;
};

export type Orb = { id: number; x: number; z: number; vx: number; vz: number; life: number };
export type Shockwave = { id: number; x: number; z: number; r: number; hit: boolean };
export type Hit = { x: number; z: number; amount: number; crit: boolean; onHero: boolean };

const COMBO = [
  { time: 0.42, at: 0.42, arc: 1.9, range: 2.5, mult: 1 },
  { time: 0.42, at: 0.4, arc: 2.1, range: 2.6, mult: 1.1 },
  { time: 0.6, at: 0.45, arc: 2.6, range: 2.9, mult: 1.8 },
];

export class Dungeon {
  /** Instantánea del estado completo (para grabar y reproducir partidas). */
  snapshot(): Snapshot {
    return takeSnapshot(this);
  }

  static restore(snapshot: Snapshot): Dungeon {
    return fromSnapshot(Dungeon.prototype, snapshot);
  }

  frame = 0;
  wave = 0;
  waveBreak = 2.5;
  kills = 0;
  comboHits = 0;
  comboTimer = 0;
  hitStop = 0;
  hero: Hero = { x: 0, z: 6, facing: Math.PI, hp: 100, state: "idle", t: 0, combo: 0, queued: false, hitDone: false, dodgeCd: 0, respawn: 0, invuln: 0 };
  enemies: Enemy[] = [];
  orbs: Orb[] = [];
  waves: Shockwave[] = [];
  hits: Hit[] = [];
  events: string[] = [];
  private nextId = 1;
  private random: () => number;
  private attackWasDown = false;
  private dodgeWasDown = false;

  constructor(
    public readonly seed: number,
    public config: DungeonConfig = DUNGEON_DEFAULTS,
  ) {
    this.random = rng(seed);
  }

  get boss() {
    return this.enemies.find((e) => e.kind === "boss" && e.state !== "dead") ?? null;
  }

  get isBossWave() {
    return this.wave > 0 && this.wave % 3 === 0;
  }

  step(input: HeroInput) {
    this.frame++;
    this.events = [];
    this.hits = [];
    // «Hit-stop»: congela un instante el combate al golpear fuerte (sensación de impacto)
    if (this.hitStop > 0) {
      this.hitStop -= STEP;
      return;
    }
    this.stepWaves();
    this.stepHero(input);
    for (const e of this.enemies) this.stepEnemy(e);
    this.stepProjectiles();
    this.separate();
    this.enemies = this.enemies.filter((e) => !(e.state === "dead" && e.t > 2.4));
    this.comboTimer -= STEP;
    if (this.comboTimer <= 0) this.comboHits = 0;
  }

  // ---------- Oleadas ----------
  private stepWaves() {
    const alive = this.enemies.some((e) => e.state !== "dead");
    if (alive) return;
    this.waveBreak -= STEP;
    if (this.waveBreak > 0) return;
    this.wave++;
    this.waveBreak = 3;
    this.events.push(this.isBossWave ? "boss" : "wave");
    const size = Math.round(this.config.wave_size);
    if (this.isBossWave) {
      this.spawn("boss", 0, -8);
      for (let i = 0; i < Math.ceil(size / 2); i++) this.spawnAtEdge("minion");
    } else {
      for (let i = 0; i < size; i++) {
        const roll = this.random();
        const kind: EnemyKind =
          this.wave >= 2 && roll < 0.18 ? "mage" : this.wave >= 2 && roll < 0.42 ? "warrior" : roll < 0.68 ? "rogue" : "minion";
        this.spawnAtEdge(kind);
      }
    }
  }

  private spawnAtEdge(kind: EnemyKind) {
    const angle = this.random() * Math.PI * 2;
    const r = 9 + this.random() * 3;
    this.spawn(kind, dm.cos(angle) * r, dm.sin(angle) * r);
  }

  private spawn(kind: EnemyKind, x: number, z: number) {
    const stats = KINDS[kind];
    const hp = kind === "boss" ? this.config.boss_hp : stats.hp * (1 + (this.wave - 1) * 0.08);
    this.enemies.push({ id: this.nextId++, kind, x, z, facing: dm.atan2(this.hero.x - x, this.hero.z - z), hp, maxHp: hp, state: "spawn", t: 0, attack: "slash", flash: 0 });
  }

  // ---------- Héroe ----------
  private stepHero(input: HeroInput) {
    const h = this.hero;
    h.t += STEP;
    h.dodgeCd -= STEP;
    h.invuln -= STEP;
    const attackPressed = input.attack && !this.attackWasDown;
    const dodgePressed = input.dodge && !this.dodgeWasDown;
    this.attackWasDown = input.attack;
    this.dodgeWasDown = input.dodge;

    if (h.state === "dead") {
      h.respawn -= STEP;
      if (h.respawn <= 0) Object.assign(h, { state: "idle", hp: 100, t: 0, invuln: 2, x: 0, z: 6 });
      return;
    }
    const len = dm.hypot(input.x, input.z);
    const dirX = len > 0 ? input.x / len : dm.sin(h.facing);
    const dirZ = len > 0 ? input.z / len : dm.cos(h.facing);

    if (dodgePressed && h.dodgeCd <= 0 && h.state !== "dodge") {
      h.state = "dodge";
      h.t = 0;
      h.facing = dm.atan2(dirX, dirZ);
      h.invuln = 0.42;
      h.dodgeCd = 0.75;
      this.events.push("dodge");
    }

    switch (h.state) {
      case "dodge": {
        const speed = 15 * (1 - h.t / 0.45);
        this.moveHero(dm.sin(h.facing) * speed, dm.cos(h.facing) * speed);
        if (h.t > 0.45) h.state = "idle";
        break;
      }
      case "hit":
        if (h.t > 0.3) h.state = "idle";
        break;
      case "attack": {
        const move = COMBO[h.combo];
        if (attackPressed) h.queued = true;
        if (len > 0 && h.t < 0.12) h.facing = dm.atan2(dirX, dirZ); // se puede reorientar al empezar
        if (h.t < move.at) this.moveHero(dm.sin(h.facing) * 2.5, dm.cos(h.facing) * 2.5); // pequeño paso adelante
        if (!h.hitDone && h.t >= move.at * move.time) {
          h.hitDone = true;
          this.heroStrike(move);
        }
        if (h.t >= move.time) {
          if (h.queued && h.combo < COMBO.length - 1) this.startAttack(h.combo + 1);
          else h.state = "idle";
        }
        break;
      }
      default:
        if (attackPressed) {
          if (len > 0) h.facing = dm.atan2(dirX, dirZ);
          else this.faceNearest();
          this.startAttack(0);
          break;
        }
        if (len > 0) {
          h.state = "run";
          h.facing = turnTowards(h.facing, dm.atan2(dirX, dirZ), 14 * STEP);
          this.moveHero(dirX * 7, dirZ * 7);
        } else h.state = "idle";
    }
  }

  private startAttack(step: number) {
    const h = this.hero;
    h.state = "attack";
    h.combo = step;
    h.t = 0;
    h.queued = false;
    h.hitDone = false;
    this.events.push(`swing${step}`);
  }

  private faceNearest() {
    const target = this.nearestEnemy(6);
    if (target) this.hero.facing = dm.atan2(target.x - this.hero.x, target.z - this.hero.z);
  }

  private heroStrike(move: (typeof COMBO)[number]) {
    const h = this.hero;
    let landed = 0;
    for (const e of this.enemies) {
      if (e.state === "dead" || e.state === "spawn") continue;
      const dx = e.x - h.x;
      const dz = e.z - h.z;
      const d = dm.hypot(dx, dz) - KINDS[e.kind].radius;
      const angle = Math.abs(wrapAngle(dm.atan2(dx, dz) - h.facing));
      if (d > move.range || angle > move.arc / 2) continue;
      const crit = move.mult > 1.5;
      const amount = Math.round(this.config.hero_damage * move.mult);
      e.hp -= amount;
      e.flash = 0.15;
      landed++;
      this.hits.push({ x: e.x, z: e.z, amount, crit, onHero: false });
      // Retroceso; el jefe apenas se inmuta
      const push = e.kind === "boss" ? 0.15 : crit ? 2.4 : 0.9;
      const l = dm.hypot(dx, dz) || 1;
      e.x += (dx / l) * push;
      e.z += (dz / l) * push;
      if (e.hp <= 0) {
        e.state = "dead";
        e.t = 0;
        this.kills++;
        this.events.push(e.kind === "boss" ? "boss-dead" : "kill");
      } else if (e.kind !== "boss" || crit) {
        if (e.state !== "strike") {
          e.state = "hit";
          e.t = 0;
        }
      }
    }
    if (landed) {
      this.comboHits += landed;
      this.comboTimer = 2.2;
      this.hitStop = move.mult > 1.5 ? 0.09 : 0.045;
      this.events.push(move.mult > 1.5 ? "heavy-hit" : "hit");
    }
  }

  private moveHero(vx: number, vz: number) {
    const h = this.hero;
    h.x += vx * STEP;
    h.z += vz * STEP;
    const p = resolveCollision(h.x, h.z, 0.55);
    h.x = p.x;
    h.z = p.z;
  }

  damageHero(amount: number, fromX: number, fromZ: number) {
    const h = this.hero;
    if (h.state === "dead" || h.invuln > 0 || this.config.god_mode) return false;
    h.hp = Math.max(0, h.hp - amount);
    this.hits.push({ x: h.x, z: h.z, amount, crit: false, onHero: true });
    this.events.push("hurt");
    if (h.hp <= 0) {
      h.state = "dead";
      h.t = 0;
      h.respawn = 3.5;
      this.events.push("hero-dead");
    } else if (h.state !== "attack" || h.combo < 2) {
      h.state = "hit";
      h.t = 0;
      const l = dm.hypot(h.x - fromX, h.z - fromZ) || 1;
      h.x += ((h.x - fromX) / l) * 0.8;
      h.z += ((h.z - fromZ) / l) * 0.8;
    }
    h.invuln = 0.35;
    return true;
  }

  // ---------- Enemigos ----------
  private stepEnemy(e: Enemy) {
    const s = KINDS[e.kind];
    const h = this.hero;
    e.t += STEP;
    e.flash = Math.max(0, e.flash - STEP);
    const dx = h.x - e.x;
    const dz = h.z - e.z;
    const dist = dm.hypot(dx, dz);
    const speed = s.speed * this.config.enemy_speed;
    const windup = s.windup / Math.sqrt(this.config.enemy_speed);
    const heroDown = h.state === "dead";

    switch (e.state) {
      case "spawn":
        if (e.t > (e.kind === "boss" ? 2.2 : 1.2)) this.setState(e, "chase");
        break;
      case "hit":
        if (e.t > 0.32) this.setState(e, "chase");
        break;
      case "dead":
        break;
      case "chase": {
        e.facing = turnTowards(e.facing, dm.atan2(dx, dz), 8 * STEP);
        if (heroDown) break;
        if (e.kind === "mage") {
          // El mago mantiene la distancia y dispara orbes
          const want = dist < 5 ? -1 : dist > 8 ? 1 : 0;
          this.moveEnemy(e, (dx / (dist || 1)) * speed * want, (dz / (dist || 1)) * speed * want);
          if (e.t > s.recover && dist < 11) {
            e.attack = "cast";
            this.setState(e, "windup");
          }
          break;
        }
        if (dist > s.range) {
          this.moveEnemy(e, (dx / dist) * speed, (dz / dist) * speed);
        } else if (e.t > 0.25) {
          e.attack = e.kind === "boss" ? (this.random() < 0.45 ? "spin" : "slam") : "slash";
          this.setState(e, "windup");
        }
        break;
      }
      case "windup":
        if (e.attack !== "spin") e.facing = turnTowards(e.facing, dm.atan2(dx, dz), 3 * STEP);
        if (e.t >= windup) {
          this.setState(e, "strike");
          this.resolveEnemyAttack(e, dist);
        }
        break;
      case "strike": {
        if (e.attack === "spin") {
          // Giro: daña de forma continua alrededor y avanza hacia el héroe
          this.moveEnemy(e, (dx / (dist || 1)) * speed * 0.9, (dz / (dist || 1)) * speed * 0.9);
          if (dist < 3.6 && Math.floor(e.t / 0.4) !== Math.floor((e.t - STEP) / 0.4)) this.damageHero(s.damage * 0.45, e.x, e.z);
          if (e.t > 1.6) this.setState(e, "recover");
        } else if (e.t > 0.25) this.setState(e, "recover");
        break;
      }
      case "recover":
        if (e.t > s.recover) this.setState(e, "chase");
        break;
    }
  }

  private resolveEnemyAttack(e: Enemy, dist: number) {
    const s = KINDS[e.kind];
    const h = this.hero;
    if (e.attack === "cast") {
      const l = dist || 1;
      this.orbs.push({ id: this.nextId++, x: e.x, z: e.z, vx: ((h.x - e.x) / l) * 9, vz: ((h.z - e.z) / l) * 9, life: 3 });
      this.events.push("cast");
    } else if (e.attack === "slam") {
      this.waves.push({ id: this.nextId++, x: e.x + dm.sin(e.facing) * 2, z: e.z + dm.cos(e.facing) * 2, r: 0.5, hit: false });
      this.events.push("slam");
      if (dist < s.range + 0.8) this.damageHero(s.damage, e.x, e.z);
    } else if (e.attack === "slash") {
      const angle = Math.abs(wrapAngle(dm.atan2(h.x - e.x, h.z - e.z) - e.facing));
      if (dist < s.range + 0.5 && angle < 1.2) this.damageHero(s.damage, e.x, e.z);
    }
  }

  private setState(e: Enemy, state: EnemyState) {
    e.state = state;
    e.t = 0;
  }

  private moveEnemy(e: Enemy, vx: number, vz: number) {
    e.x += vx * STEP;
    e.z += vz * STEP;
    const p = resolveCollision(e.x, e.z, KINDS[e.kind].radius);
    e.x = p.x;
    e.z = p.z;
  }

  private stepProjectiles() {
    const h = this.hero;
    for (const o of this.orbs) {
      o.x += o.vx * STEP;
      o.z += o.vz * STEP;
      o.life -= STEP;
      if (dm.hypot(o.x - h.x, o.z - h.z) < 0.9 && this.damageHero(KINDS.mage.damage, o.x - o.vx, o.z - o.vz)) o.life = 0;
      if (Math.abs(o.x) > ROOM || Math.abs(o.z) > ROOM) o.life = 0;
    }
    this.orbs = this.orbs.filter((o) => o.life > 0);
    for (const w of this.waves) {
      w.r += 11 * STEP;
      const d = dm.hypot(h.x - w.x, h.z - w.z);
      if (!w.hit && Math.abs(d - w.r) < 0.7) {
        w.hit = this.damageHero(KINDS.boss.damage * 0.6, w.x, w.z) || w.hit;
      }
    }
    this.waves = this.waves.filter((w) => w.r < 9);
  }

  private separate() {
    const bodies = this.enemies.filter((e) => e.state !== "dead");
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i];
        const b = bodies[j];
        const min = KINDS[a.kind].radius + KINDS[b.kind].radius;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = dm.hypot(dx, dz);
        if (d > 0 && d < min) {
          const push = (min - d) / 2;
          a.x -= (dx / d) * push;
          a.z -= (dz / d) * push;
          b.x += (dx / d) * push;
          b.z += (dz / d) * push;
        }
      }
    }
  }

  nearestEnemy(range = Infinity): Enemy | null {
    let best: Enemy | null = null;
    let bestD = range;
    for (const e of this.enemies) {
      if (e.state === "dead") continue;
      const d = dm.hypot(e.x - this.hero.x, e.z - this.hero.z);
      if (d < bestD) [best, bestD] = [e, d];
    }
    return best;
  }

  /** Piloto automático para la vista previa: busca pelea, encadena combos y esquiva los golpes del jefe. */
  autopilot(): HeroInput {
    const h = this.hero;
    const boss = this.boss;
    if (boss) {
      const d = dm.hypot(boss.x - h.x, boss.z - h.z);
      const danger = boss.state === "windup" || (boss.state === "strike" && boss.attack === "spin");
      // Se aparta del golpe del jefe y vuelve a atacarle cuando se recupera
      if (danger && d < 6.5) return { x: h.x - boss.x, z: h.z - boss.z, attack: false, dodge: d < 4.5 && h.dodgeCd <= 0 };
      if (h.hp < 35 && boss.state !== "recover" && d < 7) return { x: h.x - boss.x, z: h.z - boss.z, attack: false, dodge: false };
    }
    const target = this.nearestEnemy();
    if (!target) return { x: -h.x * 0.3, z: (4 - h.z) * 0.3, attack: false, dodge: false };
    const dx = target.x - h.x;
    const dz = target.z - h.z;
    const d = dm.hypot(dx, dz);
    const reach = KINDS[target.kind].radius + 1.8;
    if (d > reach) return { x: dx, z: dz, attack: false, dodge: false };
    return { x: dx, z: dz, attack: this.frame % 14 < 7, dodge: false };
  }

  fingerprint() {
    return [this.frame, this.wave, this.kills, this.hero.x.toFixed(3), this.hero.z.toFixed(3), this.hero.hp.toFixed(1), ...this.enemies.map((e) => `${e.id}:${e.x.toFixed(3)},${e.z.toFixed(3)},${e.hp.toFixed(1)}`)].join("|");
  }
}

export function resolveCollision(x: number, z: number, radius: number) {
  const limit = ROOM - radius;
  x = Math.max(-limit, Math.min(limit, x));
  z = Math.max(-limit, Math.min(limit, z));
  for (const [px, pz] of PILLARS) {
    const dx = x - px;
    const dz = z - pz;
    const d = dm.hypot(dx, dz);
    const min = PILLAR_RADIUS + radius;
    if (d < min && d > 0) {
      x = px + (dx / d) * min;
      z = pz + (dz / d) * min;
    }
  }
  return { x, z };
}

export function wrapAngle(a: number) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function turnTowards(current: number, target: number, maxStep: number) {
  const diff = wrapAngle(target - current);
  return current + Math.max(-maxStep, Math.min(maxStep, diff));
}
