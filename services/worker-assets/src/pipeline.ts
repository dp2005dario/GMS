/**
 * El pipeline completo de una versión de un asset, sin red ni almacenamiento (eso lo pone server.ts):
 * normalizar → validar → ficha técnica → revisión automática → miniatura → variantes por plataforma.
 */

import { Budget, overBudget, Platform, PLATFORMS } from "./budget.js";
import { Check, Kind, ModelKind, runChecks } from "./checks.js";
import { normalize, SourceFormat } from "./convert.js";
import { getIO } from "./io.js";
import { AudioFormat, ImageFormat, processAudio, processImage } from "./media.js";
import { ALL_STEPS, optimizeFor, OptimizeOptions, Variant } from "./optimize.js";
import { computeStats, Stats } from "./stats.js";
import { renderThumbnail } from "./thumbnail.js";
import { validate, Validation } from "./validate.js";

export type AnyFormat = SourceFormat | ImageFormat | AudioFormat;

/** «Generar versión optimizada»: qué pasos y para qué plataformas (las demás, con todos los pasos). */
export interface ProcessOptions extends OptimizeOptions {
  platforms?: Platform[] | null;
}

export interface ProcessInput {
  bytes: Uint8Array;
  format: AnyFormat;
  kind: Kind;
  budgets: Partial<Record<Platform, Budget>>;
  options?: ProcessOptions;
  /** Avisa de cada paso (para las trazas y los registros). */
  onStep?: (name: string) => void;
}

export interface ProcessResult {
  /** GLB normalizado. Si el original ya era un GLB, es el mismo archivo (no se guarda dos veces). */
  glb: Uint8Array;
  normalizedIsOriginal: boolean;
  thumbnail: Uint8Array;
  stats: Stats;
  validation: Validation;
  checks: Check[];
  variants: Partial<Record<Platform, Variant>>;
}

export function optionsFor(options: ProcessOptions | undefined): (platform: Platform) => OptimizeOptions {
  return (platform) => {
    if (!options || (options.platforms?.length && !options.platforms.includes(platform))) return ALL_STEPS;
    return { textures: options.textures, lods: options.lods, compress: options.compress };
  };
}

const NO_VALIDATION: Validation = { errors: 0, warnings: 0, infos: 0, messages: [] };

export async function processAsset(input: ProcessInput): Promise<ProcessResult> {
  const step = input.onStep ?? (() => {});
  const pick = optionsFor(input.options);
  if (input.kind === "texture" || input.kind === "ui" || input.kind === "audio") {
    step(input.kind === "audio" ? "leer sonido" : "leer imagen");
    const media =
      input.kind === "audio"
        ? await processAudio(input.bytes, input.format as AudioFormat, input.budgets)
        : await processImage(input.bytes, input.format as ImageFormat, input.kind, input.budgets, pick);
    // El archivo «normalizado» de una imagen o un sonido es el propio original
    return { glb: input.bytes, normalizedIsOriginal: true, ...media, validation: NO_VALIDATION };
  }
  step("normalizar");
  const { document, glb: sourceGlb } = await normalize(input.bytes, input.format as SourceFormat);
  const normalizedIsOriginal = input.format === "glb" && sourceGlb === input.bytes;
  const glb = normalizedIsOriginal ? input.bytes : await (await getIO()).writeBinary(document);

  step("validar");
  const validation = await validate(sourceGlb);
  step("ficha técnica");
  const stats = computeStats(document, glb.byteLength);
  const checks = runChecks(document, stats, input.kind as ModelKind);
  if (validation.errors > 0) {
    checks.push({ code: "validation", ok: false, message: `El validador de Khronos encontró ${validation.errors} errores` });
  }
  step("miniatura");
  const thumbnail = await renderThumbnail(document);

  // Una variante por cada plataforma que el original no cumple. Si dos plataformas tienen el mismo
  // presupuesto (Steam y PlayStation suelen tenerlo), se optimiza una vez y se reutiliza.
  const variants: Partial<Record<Platform, Variant>> = {};
  const done = new Map<string, Variant>();
  for (const platform of PLATFORMS) {
    const budget = input.budgets[platform];
    if (!budget || overBudget(stats, budget).length === 0) continue;
    const options = pick(platform);
    const key = JSON.stringify([budget, options]);
    if (!done.has(key)) {
      step(`optimizar para ${platform}`);
      done.set(key, await optimizeFor(glb, budget, options));
    }
    variants[platform] = done.get(key)!;
  }
  return { glb, normalizedIsOriginal, thumbnail, stats, validation, checks, variants };
}
