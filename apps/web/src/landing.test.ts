import { expect, it } from "vitest";

import { SCREENS } from "./landing";

it("la portada presenta las diez pantallas, cada una con qué hace y qué funciona hoy", () => {
  expect(SCREENS).toHaveLength(10);
  expect(new Set(SCREENS.map((s) => s.name)).size).toBe(10);
  for (const s of SCREENS) expect(s.what.length > 20 && s.today.length > 10).toBe(true);
});

it("solo el mapa queda para la fase 6 (lo que dice la portada tiene que ser verdad)", () =>
  expect(SCREENS.filter((s) => !s.ready).map((s) => s.name)).toEqual(["Mapa del estudio"]));
