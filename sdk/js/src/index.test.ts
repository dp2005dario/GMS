import { describe, expect, it } from "vitest";

import { GMS } from "./index";

function fakeServer(responses: Array<{ status: number; body?: unknown; etag?: string }>) {
  const calls: Array<Record<string, string>> = [];
  const fetch = (async (_url: string, init: RequestInit) => {
    calls.push(init.headers as Record<string, string>);
    const next = responses.shift()!;
    return new Response(next.body ? JSON.stringify(next.body) : null, {
      status: next.status,
      headers: next.etag ? { ETag: next.etag } : {},
    });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}

describe("SDK de GMS", () => {
  it("avisa solo de los valores que cambian y reutiliza el ETag", async () => {
    const { fetch, calls } = fakeServer([
      { status: 200, body: { version: 1, values: { boss_damage: 40, double_xp: false } }, etag: '"a"' },
      { status: 304 },
      { status: 200, body: { version: 2, values: { boss_damage: 55, double_xp: false } }, etag: '"b"' },
    ]);
    const gms = new GMS({ key: "gms_prod_x", fetch });
    const changes: string[][] = [];
    gms.onChange((_values, _version, changed) => changes.push(changed));
    await gms.poll();
    expect(await gms.poll()).toBe(false);
    await gms.poll();
    expect(changes).toEqual([["boss_damage", "double_xp"], ["boss_damage"]]);
    expect(gms.number("boss_damage", 0)).toBe(55);
    expect(gms.currentVersion).toBe(2);
    expect(calls[1]["If-None-Match"]).toBe('"a"');
  });

  it("si GMS cae, el juego sigue con los últimos valores buenos", async () => {
    const { fetch } = fakeServer([
      { status: 200, body: { version: 3, values: { enemy_speed: 1.2 } }, etag: '"c"' },
      { status: 503 },
    ]);
    const gms = new GMS({ key: "gms_prod_x", fetch });
    await gms.poll();
    await gms.poll();
    expect(gms.number("enemy_speed", 1)).toBe(1.2);
    expect(gms.online).toBe(false);
  });

  it("rechaza claves que no son de GMS", () => {
    expect(() => new GMS({ key: "otra-cosa" })).toThrow();
  });
});
