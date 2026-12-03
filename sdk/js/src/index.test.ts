import { describe, expect, it } from "vitest";

import { GMS, Telemetry } from "./index";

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

describe("telemetría", () => {
  const ok = () => new Response("{}", { status: 202 });

  it("envía los eventos en un solo lote con la sesión", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const t = new Telemetry("gms_prod_x", "/ingest", (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return ok();
    }) as typeof fetch);
    t.track("session_start");
    t.track("perf", 58.4);
    t.track("death", 1, { wave: 3 });
    expect(await t.flush()).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/ingest/v1/events");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.session).toBe(t.session);
    expect(body.events).toEqual([{ type: "session_start" }, { type: "perf", v: 58.4 }, { type: "death", v: 1, data: { wave: 3 } }]);
    expect(t.pending).toBe(0);
  });

  it("si falla la red, conserva los eventos para el siguiente intento", async () => {
    let fail = true;
    const t = new Telemetry("gms_prod_x", "/ingest", (async () => {
      if (fail) throw new Error("sin red");
      return ok();
    }) as typeof fetch);
    t.track("a");
    t.track("b");
    expect(await t.flush()).toBe(false);
    expect(t.pending).toBe(2);
    fail = false;
    expect(await t.flush()).toBe(true);
    expect(t.pending).toBe(0);
  });

  it("no crece sin límite si no hay conexión", () => {
    const t = new Telemetry("gms_prod_x", "/ingest", (async () => ok()) as typeof fetch);
    for (let i = 0; i < 2100; i++) t.track("x");
    expect(t.pending).toBe(2000);
    expect(t.dropped).toBe(100);
  });

  it("se puede desactivar", () => {
    const gms = new GMS({ key: "gms_prod_x", telemetry: false, fetch: (async () => ok()) as typeof fetch });
    expect(gms.telemetry).toBeNull();
    gms.track("x"); // no hace nada ni falla
  });
});

describe("versiones", () => {
  it("pregunta su versión y etiqueta la telemetría con ella", async () => {
    const sent: string[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      if (url.includes("/runtime/release")) {
        expect(url).toContain("platform=web");
        expect(url).toContain("player=ana");
        return new Response(JSON.stringify({ channel: "canary", telemetry_version: "0.3.2+7", build_number: 7 }));
      }
      sent.push(String(init?.body));
      return new Response("{}", { status: 202 });
    }) as typeof fetch;
    const gms = new GMS({ key: "gms_prod_x", fetch: fetcher });
    const info = await gms.release("web", "ana");
    expect(info?.channel).toBe("canary");
    gms.track("lap", 1);
    await gms.telemetry!.flush();
    expect(JSON.parse(sent[0]).version).toBe("0.3.2+7");
  });
});
