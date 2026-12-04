import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import { overBudget } from "../src/budget.js";
import { runChecks } from "../src/checks.js";
import { InputError, normalize, sniffFormat } from "../src/convert.js";
import { getIO } from "../src/io.js";
import { hasKtx, optimizeFor } from "../src/optimize.js";
import { processAsset } from "../src/pipeline.js";
import { handleProcess, parseRequest, Storage } from "../src/server.js";
import { computeStats, textureGpuBytes } from "../src/stats.js";
import { renderRGBA } from "../src/thumbnail.js";
import { validate } from "../src/validate.js";
import { addFlatSphere, makeModel, MB, STEAM_CHARACTER, SWITCH_CHARACTER, toGlb } from "./fixtures.js";

describe("ficha técnica", () => {
  it("cuenta triángulos, vértices y materiales por instancia dibujada", async () => {
    const doc = await makeModel({ segments: 8, rings: 4, instances: 3 });
    const stats = computeStats(doc, 1234);
    // 8 × 4 cuadriláteros = 64 triángulos por esfera; (8+1) × (4+1) = 45 vértices
    expect(stats.triangles).toBe(64 * 3);
    expect(stats.vertices).toBe(45 * 3);
    expect(stats.meshes).toBe(1);
    expect(stats.draw_calls).toBe(3);
    expect(stats.materials).toBe(1);
    expect(stats.file_bytes).toBe(1234);
    expect(stats.bbox?.size[1]).toBeCloseTo(1, 3);
  });

  it("estima la memoria de texturas en la GPU con mipmaps", async () => {
    const doc = await makeModel({ textureSize: 256 });
    const stats = computeStats(doc, 0);
    expect(stats.textures).toHaveLength(1);
    expect(stats.textures[0]).toMatchObject({ width: 256, height: 256, mime: "image/png", slots: ["baseColorTexture"] });
    expect(stats.texture_memory).toBe(Math.round(256 * 256 * 4 * (4 / 3)));
    expect(stats.max_texture_size).toBe(256);
    // KTX2 se transcodifica a BC7/ASTC: 1 byte por píxel
    expect(textureGpuBytes(256, 256, "image/ktx2")).toBe(Math.round(256 * 256 * (4 / 3)));
  });

  it("lee huesos y animaciones con su duración", async () => {
    const stats = computeStats(await makeModel({ joints: 5 }), 0);
    expect(stats.bones).toBe(5);
    expect(stats.skins).toBe(1);
    expect(stats.animations).toEqual([{ name: "Saltar", duration: 1.5, channels: 1 }]);
    expect(stats.attributes).toContain("JOINTS_0");
  });
});

describe("presupuestos", () => {
  it("dice qué métricas se pasan del límite", () => {
    const stats = { triangles: 30_000, vertices: 10_000, materials: 2, texture_memory: 20 * MB, max_texture_size: 2048, bones: 10, file_bytes: MB };
    expect(overBudget(stats, SWITCH_CHARACTER)).toEqual(["triangles", "texture_memory", "max_texture_size"]);
    expect(overBudget(stats, STEAM_CHARACTER)).toEqual([]);
  });
});

describe("revisión automática", () => {
  it("avisa del pivote fuera de la base y de la escala en centímetros", async () => {
    const doc = await makeModel({ onFloor: false, scale: 100 });
    const checks = runChecks(doc, computeStats(doc, 0), "character");
    const byCode = Object.fromEntries(checks.map((c) => [c.code, c]));
    expect(byCode.pivot.ok).toBe(false);
    expect(byCode.pivot.message).toContain("pivote no está en la base");
    expect(byCode.scale.ok).toBe(false);
    expect(byCode.scale.message).toContain("centímetros");
    expect(byCode.transforms.ok).toBe(false);
    expect(byCode.names.ok).toBe(true);
  });

  it("da por bueno un personaje bien exportado", async () => {
    const doc = await makeModel({});
    // Esfera de 1 m apoyada en el suelo: tamaño de personaje pequeño pero razonable
    expect(runChecks(doc, computeStats(doc, 0), "prop").every((c) => c.ok)).toBe(true);
  });
});

describe("normalización", () => {
  it("reconoce el formato por su contenido", () => {
    expect(sniffFormat(new TextEncoder().encode("glTF\u0002\u0000\u0000\u0000"))).toBe("glb");
    expect(sniffFormat(new TextEncoder().encode('  {"asset":{}}'))).toBe("gltf");
    expect(sniffFormat(new TextEncoder().encode("; FBX 7.3.0 project file"))).toBe("fbx");
    expect(sniffFormat(new TextEncoder().encode("PK\u0003\u0004"))).toBeNull();
  });

  it("rechaza lo que no es un modelo y los .gltf con archivos externos", async () => {
    await expect(normalize(new TextEncoder().encode("hola"), "glb")).rejects.toThrow(InputError);
    const external = JSON.stringify({ asset: { version: "2.0" }, buffers: [{ uri: "modelo.bin", byteLength: 4 }] });
    await expect(normalize(new TextEncoder().encode(external), "gltf")).rejects.toThrow(/archivos externos/);
    const glb = await toGlb(await makeModel({}));
    await expect(normalize(glb, "fbx")).rejects.toThrow(/parece GLB/);
  });

  it("explica en español que un .glb con texturas en archivos aparte no se puede procesar", async () => {
    // Como los coches del Car Kit de Kenney: la imagen apunta a Textures/colormap.png
    const json = new TextEncoder().encode(
      JSON.stringify({ asset: { version: "2.0" }, images: [{ uri: "Textures/colormap.png" }] }).padEnd(80, " "),
    );
    const glb = new Uint8Array(20 + json.length);
    const view = new DataView(glb.buffer);
    view.setUint32(0, 0x46546c67, true); // «glTF»
    view.setUint32(4, 2, true);
    view.setUint32(8, glb.length, true);
    view.setUint32(12, json.length, true);
    view.setUint32(16, 0x4e4f534a, true); // «JSON»
    glb.set(json, 20);
    await expect(normalize(glb, "glb")).rejects.toThrow(/archivos aparte \(Textures\/colormap.png\)/);
  });

  it("acepta un .gltf con los buffers incrustados", async () => {
    const io = await getIO();
    const { json, resources } = await io.writeJSON(await makeModel({ segments: 6, rings: 3 }), { format: 0 as never });
    // Incrusta el buffer como data URI
    for (const buffer of json.buffers ?? []) {
      buffer.uri = `data:application/octet-stream;base64,${Buffer.from(resources[buffer.uri!]).toString("base64")}`;
    }
    const { document } = await normalize(new TextEncoder().encode(JSON.stringify(json)), "gltf");
    expect(computeStats(document, 0).triangles).toBe(36);
  });

  it.runIf(process.platform === "linux")("convierte un FBX a GLB con FBX2glTF", async () => {
    const fbx = new Uint8Array(await readFile(new URL("./data/cubo.fbx", import.meta.url)));
    const { document, glb } = await normalize(fbx, "fbx");
    const stats = computeStats(document, glb.byteLength);
    expect(stats.triangles).toBe(12);
    expect(stats.bbox?.size).toEqual([1, 1, 1]);
    expect(document.getRoot().listMaterials()[0].getName()).toBe("Piedra");
  });

  it("valida con el validador de Khronos", async () => {
    const report = await validate(await toGlb(await makeModel({ textureSize: 64 })));
    expect(report.errors).toBe(0);
  });
});

describe("miniatura", () => {
  it("dibuja el modelo centrado con el color de su textura", async () => {
    const { data, width } = await renderRGBA(await makeModel({ textureSize: 64, color: [220, 30, 30] }), { size: 96 });
    const at = (x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)];
    const [r, g, b] = at(48, 48);
    // El centro es la esfera roja iluminada; la esquina es el fondo oscuro
    expect(r).toBeGreaterThan(g + 60);
    expect(r).toBeGreaterThan(b + 60);
    expect(Math.max(...at(2, 2))).toBeLessThan(60);
  });

  it("pinta los personajes con esqueleto en su pose de reposo", async () => {
    const { data } = await renderRGBA(await makeModel({ joints: 3 }), { size: 64 });
    const center = (32 * 64 + 32) * 4;
    expect(data[center + 2]).toBeGreaterThan(80); // azul del material
  });
});

describe("optimización", () => {
  it("deja en verde para Switch un personaje que se pasa, con LODs y el detalle de cada paso", async () => {
    // ~46 000 triángulos y una textura de 2048 px (21 MB en la GPU): rojo en Switch
    const glb = await toGlb(await makeModel({ segments: 160, rings: 145, textureSize: 2048 }));
    const before = computeStats(await (await getIO()).readBinary(glb), glb.byteLength);
    expect(overBudget(before, SWITCH_CHARACTER)).toEqual(expect.arrayContaining(["triangles", "texture_memory", "max_texture_size"]));

    const variant = await optimizeFor(glb, SWITCH_CHARACTER);
    expect(overBudget(variant.stats, SWITCH_CHARACTER)).toEqual([]);
    // Al 75 % del límite como mucho (verde, no ámbar)
    expect(variant.stats.triangles).toBeLessThanOrEqual(SWITCH_CHARACTER.max_triangles * 0.75);
    expect(variant.stats.max_texture_size).toBeLessThanOrEqual(1024);
    expect(variant.steps.map((s) => s.step)).toEqual(expect.arrayContaining(["simplify", "textures", "compress", "lods"]));
    expect(variant.stats.extensions).toContain("EXT_meshopt_compression");
    expect(variant.stats.extensions).toContain((await hasKtx()) ? "KHR_texture_basisu" : "EXT_texture_webp");
    expect(variant.lods.map((l) => l.level)).toEqual([0, 1, 2]);
    expect(variant.lods[1].triangles).toBeLessThan(variant.lods[0].triangles);
    expect(variant.lods[2].triangles).toBeLessThan(variant.lods[1].triangles);
    expect(variant.thumbnail.byteLength).toBeGreaterThan(1000);
    expect(variant.warnings).toEqual([]);
  }, 120_000);

  it("simplifica también las piezas de triángulos sueltos sin aplastar el resto del modelo", async () => {
    // Cuerpo liso (~46 000 triángulos) + una pieza de ~24 000 triángulos sueltos con sombreado plano
    const doc = await makeModel({ segments: 160, rings: 145 });
    const mesh = doc.getRoot().listMeshes()[0];
    mesh.addPrimitive(addFlatSphere(doc, 110, 110, 0.8).setMaterial(mesh.listPrimitives()[0].getMaterial()));
    const glb = await toGlb(doc);
    const variant = await optimizeFor(glb, SWITCH_CHARACTER);

    expect(overBudget(variant.stats, SWITCH_CHARACTER)).toEqual([]);
    expect(variant.steps.map((s) => s.detail).join(" ")).toContain("aristas duras");
    expect(variant.warnings.join(" ")).not.toContain("no baja más");
    // Las dos piezas bajan en la misma proporción: el cuerpo no se sacrifica para compensar la otra
    const prims = (await (await getIO()).readBinary(variant.glb)).getRoot().listMeshes()[0].listPrimitives();
    const tris = prims.map((p) => (p.getIndices() ?? p.getAttribute("POSITION")!).getCount() / 3);
    expect(Math.min(...tris) / Math.max(...tris)).toBeGreaterThan(0.25);
  }, 120_000);

  it("avisa de lo que no puede arreglar solo (huesos)", async () => {
    const glb = await toGlb(await makeModel({ joints: 70 }));
    const variant = await optimizeFor(glb, SWITCH_CHARACTER);
    expect(variant.warnings.join(" ")).toContain("70 huesos");
  }, 60_000);
});

describe("pipeline", () => {
  it("solo crea variantes para las plataformas en rojo y reutiliza las de igual presupuesto", async () => {
    const glb = await toGlb(await makeModel({ segments: 160, rings: 100 }));
    const result = await processAsset({
      bytes: glb,
      format: "glb",
      kind: "character",
      budgets: { steam: STEAM_CHARACTER, playstation: STEAM_CHARACTER, switch: SWITCH_CHARACTER, web: SWITCH_CHARACTER },
    });
    expect(result.normalizedIsOriginal).toBe(true);
    expect(Object.keys(result.variants).sort()).toEqual(["switch", "web"]);
    expect(result.variants.switch).toBe(result.variants.web);
    expect(result.validation.errors).toBe(0);
  }, 120_000);
});

class MemoryStorage implements Storage {
  objects = new Map<string, { body: Uint8Array; type: string }>();
  async get(key: string) {
    const object = this.objects.get(key);
    if (!object) throw new Error(`no existe ${key}`);
    return object.body;
  }
  async put(key: string, body: Uint8Array, type: string) {
    this.objects.set(key, { body, type });
  }
}

describe("servidor", () => {
  it("valida la petición", () => {
    expect(() => parseRequest({})).toThrow(/original_key/);
    expect(() => parseRequest({ original_key: "a", output_prefix: "b", source_format: "obj", kind: "prop" })).toThrow(/source_format/);
    expect(() =>
      parseRequest({ original_key: "a", output_prefix: "b", source_format: "glb", kind: "prop", budgets: { xbox: {} } }),
    ).toThrow(/desconocida/);
    const ok = parseRequest({ original_key: "a", output_prefix: "b/", source_format: "glb", kind: "prop", budgets: { switch: SWITCH_CHARACTER } });
    expect(ok.output_prefix).toBe("b");
  });

  it("lee el original del almacenamiento y deja ahí miniaturas, variantes y LODs", async () => {
    const storage = new MemoryStorage();
    await storage.put("studios/s/assets/a/v1/original.glb", await toGlb(await makeModel({ segments: 160, rings: 100 })), "model/gltf-binary");
    const out = await handleProcess(
      parseRequest({
        original_key: "studios/s/assets/a/v1/original.glb",
        output_prefix: "studios/s/assets/a/v1",
        source_format: "glb",
        kind: "character",
        budgets: { switch: SWITCH_CHARACTER, web: SWITCH_CHARACTER, steam: STEAM_CHARACTER },
      }),
      storage,
    );
    expect(out.glb_key).toBe("studios/s/assets/a/v1/original.glb");
    expect(out.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(out.normalized_is_original).toBe(true);
    expect(storage.objects.get(out.thumbnail_key)?.type).toBe("image/webp");
    expect(out.variants.map((v) => v.platform)).toEqual(["switch", "web"]);
    // La variante compartida se sube una sola vez
    expect(out.variants[0].glb_key).toBe(out.variants[1].glb_key);
    expect(out.variants[0].lods.map((l) => l.key)).toEqual([0, 1, 2].map((n) => `studios/s/assets/a/v1/variants/switch/lod${n}.glb`));
    for (const lod of out.variants[0].lods) expect(storage.objects.has(lod.key)).toBe(true);
  }, 120_000);
});
