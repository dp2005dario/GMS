/** Imágenes, sonidos, animaciones, partes con nombre y opciones de «Generar versión optimizada». */

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { overBudget } from "../src/budget.js";
import { runChecks } from "../src/checks.js";
import { processAudio, processImage } from "../src/media.js";
import { optimizeFor } from "../src/optimize.js";
import { optionsFor, processAsset } from "../src/pipeline.js";
import { computeStats } from "../src/stats.js";
import { makeModel, MB, solidPng, SWITCH_CHARACTER, toGlb } from "./fixtures.js";

const TEXTURE_SWITCH = {
  max_triangles: 1,
  max_vertices: 1,
  max_materials: 1,
  max_texture_memory: 8 * MB,
  max_texture_size: 1024,
  max_bones: 0,
  max_file_bytes: 4 * MB,
};
const TEXTURE_STEAM = { ...TEXTURE_SWITCH, max_texture_memory: 96 * MB, max_texture_size: 4096, max_file_bytes: 32 * MB };

/** WAV PCM de 16 bits: `silence` segundos en silencio y luego un tono de 440 Hz con amplitud `amp`. */
function wav({ seconds = 0.5, silence = 0, amp = 0.5, rate = 48000 } = {}): Uint8Array {
  const frames = Math.round((seconds + silence) * rate);
  const buffer = Buffer.alloc(44 + frames * 2);
  buffer.write("RIFF", 0, "latin1");
  buffer.writeUInt32LE(36 + frames * 2, 4);
  buffer.write("WAVEfmt ", 8, "latin1");
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36, "latin1");
  buffer.writeUInt32LE(frames * 2, 40);
  const quiet = Math.round(silence * rate);
  for (let i = 0; i < frames; i++) {
    // Seno sin Math.sin: una onda triangular basta para el pico y la forma
    const phase = ((i * 440) / rate) % 1;
    const v = i < quiet ? 0 : amp * (4 * Math.abs(phase - 0.5) - 1);
    buffer.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), 44 + i * 2);
  }
  return new Uint8Array(buffer);
}

describe("imágenes", () => {
  it("ficha de una textura 2K: memoria en la GPU, potencia de dos y variante reducida para Switch", async () => {
    const png = await solidPng(2048, [120, 60, 200]);
    const result = await processImage(png, "png", "texture", { steam: TEXTURE_STEAM, switch: TEXTURE_SWITCH });
    expect(result.stats.image).toMatchObject({ width: 2048, height: 2048, power_of_two: true, format: "png" });
    expect(result.stats.max_texture_size).toBe(2048);
    expect(result.stats.texture_memory).toBeGreaterThan(20 * MB);
    expect(result.checks.find((c) => c.code === "power_of_two")?.ok).toBe(true);
    expect(Object.keys(result.variants)).toEqual(["switch"]);
    const variant = result.variants.switch!;
    expect(overBudget(variant.stats, TEXTURE_SWITCH)).toEqual([]);
    expect(variant.stats.max_texture_size).toBeLessThanOrEqual(1024);
    expect(variant.ext === "ktx2" || variant.ext === "webp").toBe(true);
    expect(result.thumbnail.byteLength).toBeGreaterThan(100);
  });

  it("avisa de un lado que no es potencia de dos y de un icono sin transparencia", async () => {
    const odd = new Uint8Array(await sharp({ create: { width: 300, height: 200, channels: 3, background: "#336" } }).png().toBuffer());
    const texture = await processImage(odd, "png", "texture", {});
    expect(texture.checks.find((c) => c.code === "power_of_two")).toMatchObject({ ok: false });
    const icon = await processImage(odd, "png", "ui", {});
    expect(icon.checks.find((c) => c.code === "alpha")).toMatchObject({ ok: false });
  });

  it("rechaza una imagen rota", async () => {
    await expect(processImage(new Uint8Array([1, 2, 3, 4]), "png", "texture", {})).rejects.toThrow(/No se puede leer/);
  });
});

describe("sonido", () => {
  it("WAV: duración, frecuencia, pico y silencio inicial", async () => {
    const result = await processAudio(wav({ seconds: 0.5, silence: 0.2, amp: 0.5 }), "wav", {});
    expect(result.stats.audio).toMatchObject({ format: "wav", sample_rate: 48000, channels: 1, bit_depth: 16 });
    expect(result.stats.audio!.duration).toBeCloseTo(0.7, 2);
    expect(result.stats.audio!.peak_db).toBeCloseTo(-6, 0);
    expect(result.stats.audio!.leading_silence).toBeCloseTo(0.2, 2);
    expect(result.checks.find((c) => c.code === "silence")).toMatchObject({ ok: false });
    expect(result.checks.find((c) => c.code === "clipping")).toMatchObject({ ok: true });
    expect(result.stats.triangles).toBe(0);
  });

  it("detecta la saturación", async () => {
    const result = await processAudio(wav({ amp: 1.2 }), "wav", {});
    expect(result.checks.find((c) => c.code === "clipping")).toMatchObject({ ok: false });
  });

  it("un WAV que no cabe propone pasarlo a OGG", async () => {
    const result = await processAudio(wav({ seconds: 1 }), "wav", { web: { ...TEXTURE_SWITCH, max_file_bytes: 10_000 } });
    expect(result.checks.find((c) => c.code === "format")?.message).toMatch(/OGG/);
  });

  it("rechaza lo que no es un WAV", async () => {
    await expect(processAudio(new Uint8Array(64), "wav", {})).rejects.toThrow(/no es un WAV/);
  });
});

describe("modelos: partes, animaciones y opciones", () => {
  it("mide cada parte con nombre en coordenadas del mundo", async () => {
    const doc = await makeModel({ instances: 2 });
    const second = doc.getRoot().listNodes().find((n) => n.getName() === "esfera 2")!;
    second.setScale([1, 1.2, 1]);
    const stats = computeStats(doc, 0);
    const parts = Object.fromEntries((stats.parts ?? []).map((p) => [p.name, p]));
    expect(parts["esfera 1"].size[1]).toBeCloseTo(1, 2);
    expect(parts["esfera 2"].size[1]).toBeCloseTo(1.2, 2);
    expect(parts["esfera 2"].center[0]).toBeCloseTo(1.2, 2);
  });

  it("una animación sin clips no pasa la revisión; con esqueleto y clip, sí", async () => {
    const still = await makeModel();
    expect(runChecks(still, computeStats(still, 0), "animation").find((c) => c.code === "animation")).toMatchObject({ ok: false });
    const animated = await makeModel({ joints: 4 });
    const check = runChecks(animated, computeStats(animated, 0), "animation").find((c) => c.code === "animation");
    expect(check).toMatchObject({ ok: true });
    expect(check!.message).toMatch(/Saltar/);
  });

  it("sin LOD ni texturas, la variante se queda con la geometría y lo dice", async () => {
    const glb = await toGlb(await makeModel({ segments: 160, rings: 120, textureSize: 2048 }));
    const variant = await optimizeFor(glb, SWITCH_CHARACTER, { textures: false, lods: false, compress: true });
    expect(variant.lods).toHaveLength(1);
    expect(variant.warnings.join(" ")).toMatch(/Sin optimizar mallas/);
    expect(variant.warnings.join(" ")).toMatch(/Sin reducir texturas/);
    expect(variant.stats.max_texture_size).toBe(2048);
  });

  it("las opciones solo cuentan para las plataformas elegidas", () => {
    const pick = optionsFor({ textures: false, lods: true, compress: true, platforms: ["switch"] });
    expect(pick("switch")).toEqual({ textures: false, lods: true, compress: true });
    expect(pick("web")).toEqual({ textures: true, lods: true, compress: true });
  });

  it("el pipeline despacha por tipo: una textura no pasa por glTF", async () => {
    const png = await solidPng(256, [10, 200, 10]);
    const result = await processAsset({ bytes: png, format: "png", kind: "texture", budgets: {} });
    expect(result.normalizedIsOriginal).toBe(true);
    expect(result.stats.image?.width).toBe(256);
    expect(result.validation.errors).toBe(0);
  });
});
