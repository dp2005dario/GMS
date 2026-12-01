import { describe, expect, it } from "vitest";

import { gameHue, humanBytes, initials, relativeTime } from "./format";

describe("formato", () => {
  it("tamaños legibles", () => {
    expect(humanBytes(25)).toBe("25 B");
    expect(humanBytes(1536)).toBe("1.5 KB");
    expect(humanBytes(5 * 1024 ** 3)).toBe("5.0 GB");
  });

  it("tiempo relativo en español", () => {
    const now = new Date("2026-12-01T22:00:00Z");
    expect(relativeTime("2026-12-01T21:59:30Z", now)).toBe("ahora mismo");
    expect(relativeTime("2026-12-01T21:45:00Z", now)).toBe("hace 15 min");
    expect(relativeTime("2026-11-30T22:00:00Z", now)).toBe("ayer");
  });

  it("iniciales de juegos", () => {
    expect(initials("Ecos del Vacío")).toBe("ED");
    expect(initials("Darío")).toBe("D");
  });

  it("el color de un juego es estable y nunca coral", () => {
    expect(gameHue("ecos-del-vacio")).toEqual(gameHue("ecos-del-vacio"));
    expect(gameHue("cualquier-juego")).not.toContain("#FF7A59");
  });
});
