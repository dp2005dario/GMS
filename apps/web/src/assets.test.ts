import { describe, expect, it } from "vitest";

import { type Asset, assetQuery, change, count, credits, fixedByOptimization, needsAttribution, nonCommercial, worstLight } from "./assets";

describe("museo de assets", () => {
  it("monta la consulta sin los filtros vacíos", () => {
    expect(assetQuery({ kind: "prop", red: "switch", q: "", studio_wide: false }, { limit: "48" })).toBe("?limit=48&kind=prop&red=switch");
    expect(assetQuery({})).toBe("");
  });

  it("dice qué plataformas arregló la optimización", () => {
    const asset: Pick<Asset, "platform_status"> = {
      platform_status: {
        steam: { status: "green", original: "green", reasons: [] },
        switch: { status: "green", original: "red", optimized: "green", reasons: [] },
        web: { status: "red", original: "red", optimized: "red", reasons: [] },
      },
    };
    expect(fixedByOptimization(asset)).toEqual(["switch"]);
    expect(worstLight(asset)).toBe("red");
    expect(worstLight({ platform_status: {} })).toBeNull();
  });

  it("formatea números y cambios como la API", () => {
    expect(count(979305)).toBe("979.305");
    expect(count(9755)).toBe("9755");
    expect(change(979305, 13117)).toBe("−99 %");
    expect(change(100, 112)).toBe("+12 %");
    expect(change(5, 5)).toBe("=");
  });

  it("agrupa los créditos por autor y licencia y sabe cuáles obligan a citar", () => {
    const list = credits([
      { author: "Kay Lousberg", license: "CC0", source_url: "https://kaylousberg.itch.io" },
      { author: "Kay Lousberg", license: "CC0", source_url: "https://kaylousberg.itch.io" },
      { author: "6 · Atahan Danaci", license: "CC BY 4.0", source_url: "https://sketchfab.com/x" },
      { author: null, license: null, source_url: null },
    ]);
    expect(list.map((c) => [c.author, c.count])).toEqual([
      ["Kay Lousberg", 2],
      ["6 · Atahan Danaci", 1],
    ]);
    expect(needsAttribution("CC BY 4.0")).toBe(true);
    expect(needsAttribution("CC0")).toBe(false);
    expect(nonCommercial("CC BY-NC 4.0")).toBe(true);
    expect(nonCommercial("CC BY 4.0")).toBe(false);
  });
});
