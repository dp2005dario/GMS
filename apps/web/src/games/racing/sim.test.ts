import { describe, expect, it } from "vitest";

import { LAPS, RACING_DEFAULTS, Race } from "./sim";
import { SAMPLES } from "./track";

function simulate(seed: number, seconds: number, config = RACING_DEFAULTS) {
  const race = new Race(seed, { ...config });
  for (let i = 0; i < seconds * 60; i++) race.step(race.ai(race.player, 1));
  return race;
}

describe("motor de carreras", () => {
  it("es determinista: misma semilla → misma carrera", () => {
    expect(simulate(7, 40).fingerprint()).toBe(simulate(7, 40).fingerprint());
  });

  it("los coches se quedan en la parrilla durante la cuenta atrás", () => {
    const race = simulate(1, 2.5);
    expect(race.phase).toBe("countdown");
    expect(race.player.speed).toBe(0);
  });

  it("el piloto automático completa la carrera", () => {
    const race = simulate(3, 240);
    expect(race.player.lap).toBeGreaterThan(LAPS);
    expect(race.phase).toBe("finished");
  });

  it("LiveOps cambia el número de rivales en plena carrera", () => {
    const race = simulate(2, 10);
    expect(race.cars.length).toBe(RACING_DEFAULTS.rival_count + 1);
    race.config = { ...race.config, rival_count: 2 };
    race.step({ throttle: 1, steer: 0, drift: false, boost: false });
    expect(race.cars.length).toBe(3);
  });

  it("más velocidad máxima → vuelta más rápida", () => {
    const slow = simulate(4, 45, { ...RACING_DEFAULTS, top_speed: 160 });
    const fast = simulate(4, 45, { ...RACING_DEFAULTS, top_speed: 280 });
    const progress = (r: Race) => r.player.lap * SAMPLES + r.player.idx;
    expect(progress(fast)).toBeGreaterThan(progress(slow));
  });
});
