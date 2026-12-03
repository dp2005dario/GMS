/**
 * Genera las repeticiones de los bugs de ejemplo del estudio de demo (no es un test normal).
 * Uso: GMS_GEN_REPLAYS=1 npx vitest run src/games/shared/demo-replays.gen.test.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { it } from "vitest";

import { DUNGEON_DEFAULTS, Dungeon, STEP as DSTEP, type DungeonConfig, type HeroInput } from "../dungeon/sim";
import { RACING_DEFAULTS, Race, STEP as RSTEP, type Controls, type RacingConfig } from "../racing/sim";
import { Recorder, ReplayPlayer, q, type Replay } from "./replay";

const OUT = new URL("../../../../../services/api/app/demo_replays/", import.meta.url);

function save(name: string, replay: Replay, ok: boolean) {
  if (!ok) throw new Error(`La repetición ${name} no se verifica`);
  mkdirSync(OUT, { recursive: true });
  writeFileSync(new URL(`${name}.json.gz`, OUT), gzipSync(JSON.stringify(replay), { level: 9 }));
  console.log(name, replay.endFrame - replay.startFrame, "fotogramas", JSON.stringify(replay).length, "bytes");
}

function racing(seed: number, frames: number, change: (f: number, c: RacingConfig) => RacingConfig, boost: boolean) {
  const race = new Race(seed, { ...RACING_DEFAULTS, top_speed: 237.6, rival_count: 6 });
  const recorder = new Recorder<Controls, RacingConfig>("racing", seed);
  for (let f = 0; f < frames; f++) {
    race.config = change(f, race.config);
    const a = race.ai(race.player, 1);
    const input = { throttle: q(a.throttle), steer: q(a.steer), drift: false, boost: boost || a.boost };
    recorder.beforeStep(race, input);
    race.step(input);
  }
  const replay = recorder.export(race)!;
  return { replay, ok: ReplayPlayer.verify(JSON.parse(JSON.stringify(replay)), Race.restore, RSTEP) };
}

it.skipIf(!process.env.GMS_GEN_REPLAYS)("genera las repeticiones de la demo", () => {
  const a = racing(20261201, 1500, (_, c) => c, false);
  save("racing-rival", a.replay, a.ok);
  const b = racing(20261202, 1900, (f, c) => (f === 700 ? { ...c, infinite_boost: true, top_speed: 300 } : c), true);
  save("racing-turbo", b.replay, b.ok);

  const game = new Dungeon(20261201, { ...DUNGEON_DEFAULTS });
  const recorder = new Recorder<HeroInput, DungeonConfig>("dungeon", 20261201);
  let bossSeen = -1;
  for (let f = 0; f < 30000 && (bossSeen < 0 || f < bossSeen + 900); f++) {
    const a = game.autopilot();
    const input = { ...a, x: q(a.x), z: q(a.z) };
    recorder.beforeStep(game, input);
    game.step(input);
    if (bossSeen < 0 && game.boss) bossSeen = f;
  }
  const replay = recorder.export(game)!;
  save("dungeon-boss", replay, ReplayPlayer.verify(JSON.parse(JSON.stringify(replay)), Dungeon.restore, DSTEP));
});
