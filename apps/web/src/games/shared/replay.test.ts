import { describe, expect, it } from "vitest";

import { DUNGEON_DEFAULTS, Dungeon, STEP as DSTEP, type HeroInput } from "../dungeon/sim";
import { RACING_DEFAULTS, Race, STEP as RSTEP, type Controls } from "../racing/sim";
import { Recorder, ReplayPlayer, hashSnapshot, q, type Replay } from "./replay";
import { rng } from "./rng";

function recordRace(frames: number) {
  const race = new Race(77, { ...RACING_DEFAULTS });
  const recorder = new Recorder<Controls, typeof race.config>("racing", 77, 300, 3);
  const noise = rng(5);
  for (let i = 0; i < frames; i++) {
    if (i === 900) race.config = { ...race.config, top_speed: 300, infinite_boost: true }; // cambio de LiveOps en plena partida
    const auto = race.ai(race.player, 1);
    const c: Controls = noise() < 0.2
      ? { throttle: 1, steer: q(noise() * 2 - 1), drift: noise() < 0.3, boost: noise() < 0.5 }
      : { throttle: q(auto.throttle), steer: q(auto.steer), drift: false, boost: auto.boost };
    recorder.beforeStep(race, c);
    race.step(c);
  }
  return { race, replay: recorder.export(race)! };
}

describe("repeticiones", () => {
  it("una carrera se reproduce idéntica bit a bit, con cambios de LiveOps en medio", () => {
    const { race, replay } = recordRace(1500);
    const restored = JSON.parse(JSON.stringify(replay)) as Replay<Controls, typeof race.config>; // como si viniera del servidor
    expect(restored.startFrame).toBe(600); // solo guarda los 3 últimos fotogramas clave
    expect(restored.configs.some(([, c]) => c.infinite_boost)).toBe(true);
    expect(ReplayPlayer.verify(restored, Race.restore, RSTEP)).toBe(true);
  });

  it("detecta una repetición que no coincide", () => {
    const { replay } = recordRace(1200);
    const [frame, input] = replay.inputs[10];
    replay.inputs[10] = [frame, { ...input, steer: -input.steer || 0.5 }];
    expect(ReplayPlayer.verify(replay, Race.restore, RSTEP)).toBe(false);
  });

  it("se puede saltar atrás y adelante y llegar al mismo estado", () => {
    const { race, replay } = recordRace(1300);
    const player = new ReplayPlayer(replay, Race.restore, RSTEP);
    player.seek(400);
    player.seek(100);
    expect(player.position).toBe(100);
    player.seek(player.total);
    expect(hashSnapshot(player.sim.snapshot())).toBe(hashSnapshot(race.snapshot()));
    expect(player.verified).toBe(true);
  });

  it("la mazmorra (con jefe y piloto automático) también es reproducible", () => {
    const game = new Dungeon(9, { ...DUNGEON_DEFAULTS, boss_hp: 300 });
    const recorder = new Recorder<HeroInput, typeof game.config>("dungeon", 9, 600, 4);
    for (let i = 0; i < 3000; i++) {
      if (i === 1000) game.config = { ...game.config, enemy_speed: 1.6 };
      const a = game.autopilot();
      const input = { ...a, x: q(a.x), z: q(a.z) };
      recorder.beforeStep(game, input);
      game.step(input);
    }
    const replay = JSON.parse(JSON.stringify(recorder.export(game)));
    expect(ReplayPlayer.verify(replay, Dungeon.restore, DSTEP)).toBe(true);
    expect(JSON.stringify(replay).length).toBeLessThan(1_500_000);
  });
});
