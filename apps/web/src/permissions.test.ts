import { expect, it } from "vitest";

import { can } from "./permissions";

it("can() solo dice que sí a lo que la API ha concedido", () => {
  const freelance = { permissions: ["games.view", "builds.upload"] };
  expect(can(freelance, "builds.upload")).toBe(true);
  expect(can(freelance, "team.view")).toBe(false);
  expect(can({}, "games.view")).toBe(false);
  expect(can(null, "games.view")).toBe(false);
});
