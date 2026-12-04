import { describe, expect, it } from "vitest";

import { avatarFileError, deletionSummary } from "./profile";

describe("foto de perfil", () => {
  it("acepta imágenes de hasta 5 MB y explica el resto", () => {
    expect(avatarFileError({ type: "image/png", size: 1000 })).toBeNull();
    expect(avatarFileError({ type: "image/svg+xml", size: 1000 })).toMatch(/PNG, JPEG/);
    expect(avatarFileError({ type: "image/jpeg", size: 6 * 1024 * 1024 })).toMatch(/5 MB/);
  });
});

describe("borrar la cuenta", () => {
  const ref = (name: string) => ({ id: name, name });
  it("el último propietario no puede", () => {
    const s = deletionSummary({ studios_deleted: [], studios_left: [], blockers: [ref("Cronos")] });
    expect(s.blocked).toBe(true);
    expect(s.lines[0]).toContain("«Cronos»");
  });
  it("dice qué estudios se borran y de cuáles sale", () => {
    const s = deletionSummary({ studios_deleted: [ref("A solas")], studios_left: [ref("Cronos")], blockers: [] });
    expect(s.blocked).toBe(false);
    expect(s.lines[0]).toContain("Se borran «A solas»");
    expect(s.lines[1]).toContain("Sales de «Cronos»");
  });
});
