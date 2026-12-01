import { describe, expect, it } from "vitest";

import type { Parameter } from "./api";
import { ARENA_TEMPLATE, approvalReasons } from "./liveops";

const params = ARENA_TEMPLATE.map((p) => ({ ...p, unit: null, description: null })) as Parameter[];
const current = { top_speed: 220, boost_power: 1, rival_count: 5, rival_skill: 0.92, infinite_boost: false };

describe("reglas de LiveOps en la web", () => {
  it("dentro del corredor no pide aprobación", () => {
    expect(approvalReasons(params, current, { ...current, top_speed: 240 })).toEqual([]);
  });
  it("fuera del corredor o en críticos, sí", () => {
    expect(approvalReasons(params, current, { ...current, top_speed: 330 })).toEqual([
      "«Velocidad máxima» sale del corredor seguro",
    ]);
    expect(approvalReasons(params, current, { ...current, infinite_boost: true })).toEqual(["«Turbo infinito» es crítico"]);
  });
});
