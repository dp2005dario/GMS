import { describe, expect, it } from "vitest";

import type { Asset, AssetStats, GoalResult } from "./assets";
import {
  budgetLines,
  count,
  cover,
  densityColor,
  displayScale,
  goalLabel,
  groupOf,
  memorySaving,
  normalizeDensity,
  parseGoal,
  platformMatrix,
  setLine,
  sidePedestals,
  textureLabel,
  toStage,
  tour,
  triangleLimits,
  unblocksLabel,
} from "./museo";

const stats = (over: Partial<AssetStats> = {}): AssetStats =>
  ({
    triangles: 12_486,
    vertices: 9000,
    meshes: 5,
    primitives: 5,
    draw_calls: 5,
    materials: 4,
    textures: [],
    texture_count: 1,
    texture_memory: 89 * 1024 * 1024,
    max_texture_size: 4096,
    bones: 0,
    skins: 0,
    morph_targets: 0,
    animations: [],
    bbox: { min: [0, 0, 0], max: [0.34, 1.27, 0.06], size: [0.34, 1.27, 0.06] },
    attributes: [],
    extensions: [],
    file_bytes: 1_100_000,
    ...over,
  }) as AssetStats;

const reason = (metric: string, value: number, limit: number, status: "red" | "amber" = "red") => ({
  metric,
  status,
  value,
  limit,
  percent: Math.round((value / limit) * 100),
  message: "",
});

const sword = {
  kind: "weapon",
  platform_status: {
    steam: { status: "green", original: "green", reasons: [] },
    playstation: { status: "green", original: "green", reasons: [] },
    switch: {
      status: "green",
      original: "red",
      optimized: "green",
      reasons: [],
      original_reasons: [reason("triangles", 12_486, 3000), reason("max_texture_size", 4096, 512), reason("texture_memory", 89, 4)],
    },
    web: { status: "green", original: "red", optimized: "green", reasons: [], original_reasons: [reason("triangles", 12_486, 5000)] },
  },
} as unknown as Asset;

describe("escena", () => {
  it("cubre el escenario sin deformar y deja el pedestal en su sitio", () => {
    const c = cover(620, 700, 1000, 1125);
    expect(c.scale).toBeCloseTo(0.6222, 3);
    expect(c.width).toBeCloseTo(622.2, 1);
    const [, y] = toStage([0.5, 0.612], c);
    expect(y).toBeCloseTo(0.612 * 700, 0);
    const wide = cover(1200, 700, 1000, 1125);
    expect(wide.width).toBe(1200);
    expect(wide.y).toBeLessThan(0);
  });

  it("escala el asset para llenar el pedestal y, con la regla, para que quepa la persona de 1,75 m", () => {
    expect(displayScale([0.34, 1.27, 0.06])).toBeCloseTo(4.6 / 1.27, 3);
    expect(displayScale([0.34, 1.27, 0.06], true)).toBeCloseTo(4.6 / 1.75, 3);
    expect(displayScale([4.5, 1.2, 2])).toBeCloseTo(3.2 / 4.5, 3); // un coche: manda el ancho
  });

  it("los pedestales laterales son los siguientes de la lista", () => {
    const items = ["a", "b", "c", "d", "e", "f"].map((slug) => ({ slug }));
    expect(sidePedestals(items, "b").map((a) => a.slug)).toEqual(["a", "c", "d", "e"]);
  });
});

describe("lista y recorrido", () => {
  it("agrupa por pestaña y explica la prioridad", () => {
    expect(groupOf("weapon")).toBe("models");
    expect(groupOf("animation")).toBe("animation");
    expect(unblocksLabel(3)).toBe("Desbloquea a 3 personas");
    expect(unblocksLabel(1)).toBe("Desbloquea a 1 persona");
    expect(unblocksLabel(0)).toBeNull();
  });

  it("el recorrido pasa por lo que necesita decisión, primero lo que más gente desbloquea", () => {
    const items = [
      { slug: "aprobado", review_status: "approved" as const, unblocks: 9 },
      { slug: "cambios", review_status: "changes_requested" as const, unblocks: 5 },
      { slug: "poco", review_status: "review" as const, unblocks: 1 },
      { slug: "mucho", review_status: "review" as const, unblocks: 3 },
    ];
    expect(tour(items).map((a) => a.slug)).toEqual(["mucho", "poco", "cambios"]);
  });
});

describe("objetivos medibles", () => {
  it("entiende lo que se escribe", () => {
    expect(parseGoal("La hoja tiene que ser un 20 % más larga", ["Hoja", "Guarda"])).toEqual({ part: "Hoja", metric: "length", change: 0.2 });
    expect(parseGoal("la guarda, un 15% más estrecha", ["Hoja", "Guarda"])).toEqual({ part: "Guarda", metric: "width", change: -0.15 });
    expect(parseGoal("Un 10 % menos alto")).toEqual({ part: null, metric: "height", change: -0.1 });
    expect(parseGoal("12,5 % más corta", ["Hoja"])).toEqual({ part: null, metric: "length", change: -0.125 });
    expect(parseGoal("El brillo es muy intenso en móviles")).toBeNull();
  });

  it("dice si se cumplió", () => {
    const base: GoalResult = {
      review_id: "r",
      part: "Hoja",
      metric: "length",
      requested: 0.2,
      measured: 0.21,
      met: true,
      from_version: 2,
      to_version: 3,
      before: 0.8,
      after: 0.968,
      body: null,
      author_name: null,
    };
    expect(goalLabel(base)).toEqual({ title: "Hoja +21 %", detail: "cambio cumplido", met: true });
    expect(goalLabel({ ...base, measured: 0.1, met: false }).detail).toBe("se pidió +20 % de largo");
    expect(goalLabel({ ...base, measured: null, met: null, to_version: null }).met).toBeNull();
  });
});

describe("presupuesto y optimización", () => {
  it("polígonos frente al límite de PC y la textura que no cabe en Switch", () => {
    const steam = { ...sword, platform_status: { ...sword.platform_status, steam: { status: "green", original: "green", reasons: [] } } } as Asset;
    const lines = budgetLines(steam, stats());
    expect(lines[0]).toMatchObject({ title: "Polígonos", value: "12.486", limit: "15.000", status: "green" });
    expect(lines[1]).toMatchObject({ title: "Textura", value: "4K · demasiado grande para Nintendo Switch", platform: "switch" });
  });

  it("matriz: los mismos polígonos en todas y el límite de cada una", () => {
    const version = { stats: stats(), variants: [{ platform: "switch", glb_bytes: 300_000, stats: stats({ max_texture_size: 512 }) }] } as never;
    const rows = platformMatrix(sword, version, triangleLimits(sword));
    expect(rows.map((r) => r.triangles)).toEqual([12_486, 12_486, 12_486, 12_486]);
    expect(rows.map((r) => r.limit)).toEqual([15_000, 15_000, 3000, 5000]);
    expect(rows.find((r) => r.platform === "switch")).toMatchObject({ trianglesOk: false, texture: "512 px", status: "red", optimized: true });
    expect(rows[0]).toMatchObject({ trianglesOk: true, texture: "4K" });
  });

  it("ahorro de memoria y si el detalle sigue legible", () => {
    const saved = memorySaving(stats(), stats({ texture_memory: 5.3 * 1024 * 1024, max_texture_size: 1024 }));
    expect(saved).toMatchObject({ text: "−84 MB", legible: true });
    expect(memorySaving(stats(), stats({ texture_memory: 1024, max_texture_size: 512 }))?.legible).toBe(false);
    expect(memorySaving(stats(), stats())).toBeNull();
  });

  it("conjunto y etiquetas", () => {
    const set = {
      id: "s",
      name: "Guerrero + escudo + espada",
      game_id: null,
      members: [],
      totals: { switch: { triangles: 41_200, limit: 45_000, status: "green" } },
    } as never;
    expect(setLine(set)).toEqual({ text: "41.200 / 45.000 polígonos en Nintendo Switch", ok: true });
    expect(textureLabel(4096)).toBe("4K");
    expect(textureLabel(512)).toBe("512 px");
    expect(count(1250)).toBe("1.250");
  });
});

describe("mapa de densidad", () => {
  it("rampa de azul a rojo y normalización robusta", () => {
    expect(densityColor(0)).toEqual([0.12, 0.35, 1]);
    densityColor(1).forEach((v, i) => expect(v).toBeCloseTo([1, 0.2, 0.15][i], 6));
    const d = normalizeDensity([1, 1, 0.5, 0.01, 0.0001]);
    expect(d[0]).toBe(0);
    expect(d[4]).toBe(1);
    expect(d[3]).toBeGreaterThan(d[2]);
  });
});
