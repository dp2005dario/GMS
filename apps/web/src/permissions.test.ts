import { expect, it } from "vitest";

import fixture from "./fixtures/permissions.json";
import { can, PERMISSIONS } from "./permissions";

it("can() solo dice que sí a lo que la API ha concedido", () => {
  const freelance = { permissions: ["games.view", "builds.upload"] };
  expect(can(freelance, "builds.upload")).toBe(true);
  expect(can(freelance, "team.view")).toBe(false);
  expect(can({}, "games.view")).toBe(false);
  expect(can(null, "games.view")).toBe(false);
});

it("la web conoce todas las claves de permiso de la API (y ninguna más)", () => {
  expect([...PERMISSIONS].sort()).toEqual(fixture.matrix.permissions.map((p) => p.key).sort());
});
