import { describe as group, expect, it } from "vitest";

import { chainSeal, drillFloorStates, drillSummary, share, type Drill } from "./oversight";
import { describe } from "./team";

const drill: Drill = {
  person: { user_id: "u", name: "Javier Molina", avatar_url: null },
  title: null,
  role: "developer",
  role_label: "Desarrollo",
  limited: false,
  games: null,
  zones: [
    { key: "produccion", label: "Producción", state: "read", can: [], guarded: [], scope: null },
    { key: "liveops", label: "LiveOps", state: "reachable", can: ["Cambiar la configuración"], guarded: [], scope: null },
    { key: "programacion", label: "Programación", state: "reachable", can: ["Subir builds"], guarded: [], scope: null },
    { key: "arte", label: "Arte", state: "guarded", can: [], guarded: ["Aprobar assets"], scope: null },
    { key: "qa", label: "QA", state: "closed", can: [], guarded: [], scope: null },
  ],
  reachable: 2,
  production: { alone: [], bounded: [], guarded: ["Publicar builds en producción"], double_key: true },
  escalation: false,
};

group("simulacro", () => {
  it("pinta en coral solo lo alcanzable; lo protegido, en gris", () => {
    expect(drillFloorStates(drill)).toEqual({
      produccion: "read",
      liveops: "reachable",
      programacion: "reachable",
      arte: "read",
      qa: "closed",
    });
  });
  it("resume zonas y producción", () => {
    expect(drillSummary(drill)).toEqual({ zones: "2 zonas", production: "0 en producción", safe: true });
    const one = { ...drill, reachable: 1, production: { ...drill.production, alone: ["Publicar builds en producción"] } };
    expect(drillSummary(one)).toEqual({ zones: "1 zona", production: "1 en producción", safe: false });
  });
});

group("crónica", () => {
  it("dice dónde se rompió la cadena", () => {
    expect(chainSeal({ ok: true, entries: 40, broken_at: null, head: "x" }).title).toBe("Registro verificado");
    const broken = chainSeal({ ok: false, entries: 40, broken_at: 12, head: "x" });
    expect(broken.tone).toBe("broken");
    expect(broken.title).toContain("manipulado");
    expect(broken.detail).toContain("#12");
    expect(chainSeal(null).tone).toBe("unknown");
  });
  it("cuenta lo nuevo de la supervisión sin «accedió»", () => {
    const text = describe({ action: "storage.cleaned", data: { count: 3, keep: 5 } });
    expect(text).toBe("liberó 3 builds antiguas (se conservan 5 por plataforma)");
    expect(describe({ action: "access.agreed", data: { accepted: ["a"] } })).toContain("aceptó 1 cambio");
    expect(describe({ action: "retention.changed", data: { to: 5 } })).toContain("conservar 5");
  });
});

it("porcentajes de las barras", () => {
  expect(share(0, 10)).toBe("0");
  expect(share(1, 1000)).toBe("<1");
  expect(share(69, 100)).toBe("69");
});
