import { describe, expect, it } from "vitest";

import { DUNGEON_DEFAULTS, Dungeon } from "./sim";

function play(seed: number, seconds: number, config = DUNGEON_DEFAULTS) {
  const game = new Dungeon(seed, { ...config });
  for (let i = 0; i < seconds * 60; i++) game.step(game.autopilot());
  return game;
}

describe("motor de la cripta", () => {
  it("es determinista: misma semilla → misma partida", () => {
    expect(play(11, 60).fingerprint()).toBe(play(11, 60).fingerprint());
  });

  it("el piloto automático combate y supera oleadas", () => {
    const game = play(5, 90);
    expect(game.kills).toBeGreaterThan(5);
    expect(game.wave).toBeGreaterThanOrEqual(2);
  });

  it("la tercera oleada trae al jefe con la vida configurada en LiveOps", () => {
    const game = new Dungeon(3, { ...DUNGEON_DEFAULTS, boss_hp: 777, god_mode: true });
    for (let i = 0; i < 60 * 240 && !game.boss; i++) game.step(game.autopilot());
    expect(game.boss?.maxHp).toBe(777);
  });

  it("el modo dios evita todo el daño", () => {
    const game = play(8, 120, { ...DUNGEON_DEFAULTS, god_mode: true, enemy_speed: 1.8 });
    expect(game.hero.hp).toBe(100);
  });

  it("más daño del héroe → más bajas en el mismo tiempo", () => {
    const weak = play(2, 60, { ...DUNGEON_DEFAULTS, hero_damage: 12, god_mode: true });
    const strong = play(2, 60, { ...DUNGEON_DEFAULTS, hero_damage: 80, god_mode: true });
    expect(strong.kills).toBeGreaterThan(weak.kills);
  });
});

describe("vista previa", () => {
  it("el piloto automático derrota al jefe con la configuración por defecto", () => {
    const game = new Dungeon(21, { ...DUNGEON_DEFAULTS });
    let bossSeen = false;
    for (let i = 0; i < 60 * 300; i++) {
      game.step(game.autopilot());
      if (game.boss) bossSeen = true;
      if (bossSeen && !game.boss && game.wave >= 3) break;
    }
    expect(bossSeen).toBe(true);
    expect(game.boss).toBeNull();
  });
});
