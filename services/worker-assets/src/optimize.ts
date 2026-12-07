/**
 * Variante optimizada para una plataforma cuyo presupuesto no cumple el original.
 *
 * Pasos (cada uno solo si hace falta, y todos quedan anotados para enseñar el antes y el después):
 * 1. Limpieza sin pérdida: dedup, prune (incluidos los atributos que ningún material usa) y weld.
 * 2. Materiales: palette + join si hay más materiales de los permitidos.
 * 3. Geometría: simplify de meshoptimizer hasta el 75 % del límite de triángulos y vértices (LOD0).
 * 4. Texturas: a potencia de dos, del tamaño que quepa en la memoria y el lado máximo, y a KTX2
 *    (ETC1S para color, UASTC para normales), que en la GPU ocupa 4 veces menos que PNG/JPEG.
 *    Si no hay `ktx` (KTX-Software) instalado, WebP: ahorra descarga, pero no memoria de GPU.
 * 5. LOD1 y LOD2 (50 % y 25 % de LOD0) para la distancia.
 * 6. Compresión meshopt de la geometría y las animaciones (EXT_meshopt_compression).
 *
 * Desde la web («Generar versión optimizada») se puede apagar cada grupo de pasos: reducir texturas, mallas y LOD,
 * y comprimir (KTX2 y meshopt). Lo apagado se anota también: así se ve por qué una plataforma sigue en rojo.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { Document, Primitive, Texture } from "@gltf-transform/core";
import { KHRTextureBasisu, EXTTextureWebP } from "@gltf-transform/extensions";
import {
  cloneDocument,
  compactPrimitive,
  dedup,
  join as joinPrimitives,
  meshopt,
  normals,
  palette,
  prune,
  simplifyPrimitive,
  weld,
  weldPrimitive,
} from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import sharp from "sharp";

import { Budget, BudgetStats, overBudget, TARGET_FRACTION } from "./budget.js";
import { getIO } from "./io.js";
import { computeStats, Stats, textureGpuBytes } from "./stats.js";
import { renderThumbnail } from "./thumbnail.js";

const run = promisify(execFile);

export interface Step {
  /** Identificador estable (para la web y los tests). */
  step: "clean" | "materials" | "simplify" | "textures" | "compress" | "lods";
  /** Explicación para personas, en español. */
  detail: string;
}

export interface Lod {
  level: number;
  glb: Uint8Array;
  triangles: number;
  vertices: number;
}

export interface Variant {
  glb: Uint8Array;
  thumbnail: Uint8Array;
  stats: Stats;
  lods: Lod[];
  steps: Step[];
  /** Lo que no se puede arreglar solo (p. ej. demasiados huesos). */
  warnings: string[];
  /** Extensión y tipo del archivo (por defecto GLB; las imágenes salen en KTX2 o WebP). */
  ext?: string;
  contentType?: string;
}

const fmt = (n: number) => n.toLocaleString("es-ES");

/** Qué pasos aplicar («Configuración de optimización» en la web). Por defecto, todos. */
export interface OptimizeOptions {
  textures: boolean;
  lods: boolean;
  compress: boolean;
}

export const ALL_STEPS: OptimizeOptions = { textures: true, lods: true, compress: true };

// ---------- KTX2 ----------

let ktxAvailable: Promise<boolean> | null = null;

export function hasKtx(): Promise<boolean> {
  ktxAvailable ??= run("ktx", ["--version"]).then(
    () => true,
    () => false,
  );
  return ktxAvailable;
}

/** Ranuras que guardan datos (no color): van en espacio lineal. */
const LINEAR_SLOTS = new Set(["normalTexture", "metallicRoughnessTexture", "occlusionTexture"]);

function slotsOf(document: Document, texture: Texture): string[] {
  return document
    .getGraph()
    .listParentEdges(texture)
    .map((e) => e.getName())
    .filter((n) => n !== "textures");
}

export async function encodeKtx2(png: Uint8Array, slots: string[]): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), "gms-ktx-"));
  try {
    const input = join(dir, "in.png");
    const output = join(dir, "out.ktx2");
    await writeFile(input, png);
    const linear = slots.some((s) => LINEAR_SLOTS.has(s)) && !slots.some((s) => !LINEAR_SLOTS.has(s));
    const normal = slots.includes("normalTexture");
    const args = [
      "create",
      "--format",
      linear ? "R8G8B8A8_UNORM" : "R8G8B8A8_SRGB",
      "--assign-tf",
      linear ? "linear" : "srgb",
      "--generate-mipmap",
      // Normales: UASTC (alta calidad, los artefactos de ETC1S se notan en la luz). Color: ETC1S (muy pequeño).
      ...(normal ? ["--encode", "uastc", "--uastc-quality", "1", "--zstd", "18"] : ["--encode", "basis-lz", "--clevel", "1", "--qlevel", "160"]),
      input,
      output,
    ];
    await run("ktx", args, { timeout: 180_000, maxBuffer: 16 * 1024 * 1024 });
    return new Uint8Array(await readFile(output));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// ---------- Pasos ----------

function counts(document: Document): BudgetStats {
  return computeStats(document, 0);
}

async function clean(document: Document, steps: Step[]): Promise<void> {
  const before = computeStats(document, 0);
  await document.transform(dedup(), prune({ keepAttributes: false, keepLeaves: false }), weld());
  const after = computeStats(document, 0);
  const removed = before.attributes.filter((a) => !after.attributes.includes(a));
  const parts = [];
  if (removed.length) parts.push(`atributos sin usar eliminados (${removed.join(", ")})`);
  if (after.vertices < before.vertices) parts.push(`vértices repetidos soldados: ${fmt(before.vertices)} → ${fmt(after.vertices)}`);
  if (after.materials < before.materials || after.texture_count < before.texture_count) parts.push("materiales y texturas duplicados unidos");
  if (parts.length) steps.push({ step: "clean", detail: `Limpieza sin pérdida: ${parts.join("; ")}` });
}

async function reduceMaterials(document: Document, budget: Budget, steps: Step[]): Promise<void> {
  const before = counts(document).materials;
  if (before <= budget.max_materials) return;
  await document.transform(palette({ min: 2 }), joinPrimitives(), prune({ keepAttributes: false }));
  const after = counts(document).materials;
  if (after < before) steps.push({ step: "materials", detail: `Materiales sencillos unidos en una paleta: ${before} → ${after}` });
  // Si siguen sobrando, el aviso se da al final, con el recuento del modelo ya simplificado
}

type SimplifyResult = "ok" | "seams" | "sloppy" | "failed";

function triangleCount(primitive: Primitive): number {
  if (primitive.isDisposed() || !primitive.getAttribute("POSITION")) return 0;
  const indices = primitive.getIndices();
  return (indices ? indices.getCount() : primitive.getAttribute("POSITION")!.getCount()) / 3;
}

function isTextured(primitive: Primitive): boolean {
  const m = primitive.getMaterial();
  return Boolean(
    m &&
      (m.getBaseColorTexture() ||
        m.getNormalTexture() ||
        m.getMetallicRoughnessTexture() ||
        m.getOcclusionTexture() ||
        m.getEmissiveTexture()),
  );
}

/**
 * Quita las costuras de una pieza: las normales (aristas duras: con sombreado plano cada triángulo va suelto) y
 * las UV si su material no tiene texturas, y suelda por posición. Las normales se recalculan después.
 */
function dropSeams(primitive: Primitive): void {
  const textured = isTextured(primitive);
  for (const semantic of primitive.listSemantics()) {
    if (semantic === "NORMAL" || semantic === "TANGENT" || (!textured && semantic.startsWith("TEXCOORD_"))) {
      primitive.setAttribute(semantic, null);
    }
  }
  weldPrimitive(primitive);
}

/** `simplifySloppy` de meshoptimizer: agrupa por posición e ignora la topología (para sopas de triángulos). */
async function sloppy(document: Document, primitive: Primitive, target: number): Promise<void> {
  await MeshoptSimplifier.ready;
  const position = primitive.getAttribute("POSITION")!;
  const count = position.getCount();
  const positions = new Float32Array(count * 3);
  const element: number[] = [];
  for (let i = 0; i < count; i++) positions.set(position.getElement(i, element), i * 3);
  const source = primitive.getIndices();
  const indices = new Uint32Array(source ? source.getCount() : count);
  for (let i = 0; i < indices.length; i++) indices[i] = source ? source.getScalar(i) : i;
  const [result] = MeshoptSimplifier.simplifySloppy(indices, positions, 3, null, Math.max(3, target * 3), 1);
  if (result.length === 0) {
    primitive.dispose(); // una pieza diminuta que a esta distancia no se ve
    return;
  }
  const accessor = document.createAccessor().setType("SCALAR").setArray(new Uint32Array(result));
  if (position.getBuffer()) accessor.setBuffer(position.getBuffer());
  primitive.setIndices(accessor);
  compactPrimitive(primitive);
}

/**
 * Simplifica hasta que triángulos y vértices quepan en el objetivo, con un objetivo POR PIEZA: todas bajan en la
 * misma proporción. (Recalcular una proporción global en cada vuelta aplasta una y otra vez lo que ya bajó para
 * compensar lo que no baja, y destroza el modelo.) Las piezas que se resisten pasan por dos recursos más:
 * 1. Sin costuras (`dropSeams`): logos o rejillas con sombreado plano son triángulos sueltos que no se pueden
 *    simplificar; soldados por posición sí.
 * 2. `simplifySloppy`, solo para esas piezas, si aun así no bajan.
 */
async function simplifyTo(document: Document, maxTriangles: number, maxVertices: number): Promise<SimplifyResult> {
  const fits = (s: BudgetStats) => s.triangles <= maxTriangles && s.vertices <= maxVertices;
  let result: SimplifyResult = "ok";
  for (let round = 0; round < 3; round++) {
    const now = counts(document);
    if (fits(now)) return result;
    const ratio = Math.min(maxTriangles / Math.max(1, now.triangles), maxVertices / Math.max(1, now.vertices)) * 0.97;
    const primitives = document
      .getRoot()
      .listMeshes()
      .flatMap((mesh) => mesh.listPrimitives())
      .filter((p) => p.getMode() === 4 && p.getAttribute("POSITION"));
    const targets = new Map(primitives.map((p) => [p, Math.max(1, Math.floor(triangleCount(p) * ratio))]));
    for (const p of primitives) if (!p.getIndices()) weldPrimitive(p); // simplifyPrimitive necesita índices
    // En la primera vuelta se tolera algo de margen (no tocar lo que ya casi cumple); en las siguientes, no
    const slack = round === 0 ? 1.25 : 1.02;
    const resists = (p: Primitive) => !p.isDisposed() && triangleCount(p) > targets.get(p)! * slack + 8;
    // Primero con un error pequeño (mejor aspecto); si no basta, se va subiendo.
    for (const error of [0.01, 0.03, 0.08, 0.2, 1]) {
      for (const p of primitives.filter(resists)) {
        simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: targets.get(p)! / triangleCount(p), error, lockBorder: false });
      }
    }
    const stubborn = primitives.filter(resists);
    if (stubborn.length) {
      for (const p of stubborn) {
        dropSeams(p);
        for (const error of [0.03, 0.2, 1]) {
          if (!resists(p)) break;
          simplifyPrimitive(p, { simplifier: MeshoptSimplifier, ratio: targets.get(p)! / triangleCount(p), error, lockBorder: false });
        }
      }
      await document.transform(normals({ overwrite: false })); // solo a las que se les quitaron
      if (result === "ok") result = "seams";
      for (const p of primitives.filter(resists)) {
        await sloppy(document, p, targets.get(p)!);
        result = "sloppy";
      }
    }
    // Piezas que se quedaron sin triángulos: fuera (un accessor vacío rompe la compresión meshopt)
    for (const p of primitives) if (!p.isDisposed() && triangleCount(p) < 1) p.dispose();
    await document.transform(prune({ keepAttributes: false }));
  }
  return fits(counts(document)) ? result : "failed";
}

async function reduceGeometry(document: Document, budget: Budget, steps: Step[], warnings: string[]): Promise<void> {
  const before = counts(document);
  const maxTriangles = Math.floor(budget.max_triangles * TARGET_FRACTION);
  const maxVertices = Math.floor(budget.max_vertices * TARGET_FRACTION);
  if (before.triangles <= maxTriangles && before.vertices <= maxVertices) return;
  const result = await simplifyTo(document, maxTriangles, maxVertices);
  await document.transform(prune({ keepAttributes: false }));
  const after = counts(document);
  const pct = Math.round((1 - after.triangles / Math.max(1, before.triangles)) * 100);
  steps.push({
    step: "simplify",
    detail: `Malla simplificada con meshoptimizer: ${fmt(before.triangles)} → ${fmt(after.triangles)} triángulos (−${pct} %)`,
  });
  if (result === "seams") {
    steps.push({
      step: "simplify",
      detail: "Piezas con aristas duras (logos, rejillas) soldadas por posición para poder simplificarlas; normales recalculadas",
    });
  }
  if (result === "sloppy") {
    steps.push({
      step: "simplify",
      detail: "Algunas piezas sueltas (triángulos sin conectar) se agruparon por posición: revisar de cerca",
    });
    warnings.push("Hay piezas simplificadas agrupando por posición: de cerca pueden verse deformadas (mejor un LOD a mano para primeros planos)");
  }
  const overBudget = after.triangles > budget.max_triangles || after.vertices > budget.max_vertices;
  if (result === "failed" && overBudget) warnings.push("La malla no baja más sin romperse: necesita una versión de menos polígonos hecha a mano");
}

function powerOfTwoBelow(n: number): number {
  return 2 ** Math.floor(Math.log2(Math.max(4, n)));
}

/** Lado máximo de textura que cabe en el presupuesto de memoria (con el formato de destino). */
function textureSide(stats: Stats, budget: Budget, ktx: boolean): number {
  const mime = ktx ? "image/ktx2" : "image/webp";
  let side = powerOfTwoBelow(Math.min(budget.max_texture_size, Math.max(4, stats.max_texture_size)));
  const memoryFor = (s: number) =>
    stats.textures.reduce((sum, t) => {
      const scale = Math.min(1, s / Math.max(t.width, t.height, 1));
      return sum + textureGpuBytes(Math.max(4, Math.round(t.width * scale)), Math.max(4, Math.round(t.height * scale)), mime);
    }, 0);
  while (side > 64 && memoryFor(side) > budget.max_texture_memory * TARGET_FRACTION) side /= 2;
  return side;
}

/** Redimensiona las texturas (potencia de dos, como mucho `side` de lado) y las deja en PNG. */
async function resizeTextures(document: Document, side: number): Promise<void> {
  for (const texture of document.getRoot().listTextures()) {
    const image = texture.getImage();
    if (!image || texture.getMimeType() === "image/ktx2") continue;
    const meta = await sharp(image).metadata();
    const width = Math.min(side, powerOfTwoBelow(meta.width ?? side));
    const height = Math.min(side, powerOfTwoBelow(meta.height ?? side));
    if (width === meta.width && height === meta.height && texture.getMimeType() === "image/png") continue;
    const png = await sharp(image).resize(width, height, { fit: "fill", kernel: "lanczos3" }).png().toBuffer();
    texture.setImage(new Uint8Array(png)).setMimeType("image/png");
  }
}

async function encodeTextures(document: Document, ktx: boolean): Promise<void> {
  const textures = document.getRoot().listTextures().filter((t) => t.getImage() && t.getMimeType() !== "image/ktx2");
  if (textures.length === 0) return;
  if (ktx) {
    document.createExtension(KHRTextureBasisu).setRequired(true);
    for (const texture of textures) {
      const png = await sharp(texture.getImage()!).png().toBuffer();
      texture.setImage(await encodeKtx2(new Uint8Array(png), slotsOf(document, texture))).setMimeType("image/ktx2");
      if (texture.getURI()) texture.setURI(texture.getURI().replace(/\.\w+$/, ".ktx2"));
    }
  } else {
    document.createExtension(EXTTextureWebP).setRequired(true);
    for (const texture of textures) {
      const webp = await sharp(texture.getImage()!).webp({ quality: 88 }).toBuffer();
      texture.setImage(new Uint8Array(webp)).setMimeType("image/webp");
      if (texture.getURI()) texture.setURI(texture.getURI().replace(/\.\w+$/, ".webp"));
    }
  }
}

async function compress(document: Document): Promise<void> {
  await MeshoptEncoder.ready;
  await document.transform(meshopt({ encoder: MeshoptEncoder, level: "medium" }));
}

async function write(document: Document): Promise<Uint8Array> {
  const io = await getIO();
  return io.writeBinary(document);
}

/**
 * LOD más simple a partir de una copia del LOD0 (con las texturas aún sin codificar).
 * De lejos tampoco hacen falta texturas grandes: cada nivel las tiene a la mitad que el anterior.
 */
async function makeLod(lod0: Document, level: number, fraction: number, side: number, ktx: boolean): Promise<Lod> {
  const copy = cloneDocument(lod0);
  const base = counts(copy);
  await simplifyTo(copy, Math.max(12, Math.floor(base.triangles * fraction)), Math.max(12, Math.floor(base.vertices * fraction)));
  await copy.transform(prune({ keepAttributes: false }));
  const after = counts(copy);
  await resizeTextures(copy, Math.max(64, side / 2 ** level));
  await encodeTextures(copy, ktx);
  await compress(copy);
  return { level, glb: await write(copy), triangles: after.triangles, vertices: after.vertices };
}

export async function optimizeFor(normalizedGlb: Uint8Array, budget: Budget, options: OptimizeOptions = ALL_STEPS): Promise<Variant> {
  const io = await getIO();
  const document = await io.readBinary(normalizedGlb);
  const original = computeStats(document, normalizedGlb.byteLength);
  const steps: Step[] = [];
  const warnings: string[] = [];
  const ktx = options.compress && (await hasKtx());

  await clean(document, steps);
  await reduceMaterials(document, budget, steps);
  if (options.lods) await reduceGeometry(document, budget, steps, warnings);
  else warnings.push("Sin optimizar mallas (LOD): la geometría es la del original");

  const beforeTextures = computeStats(document, 0);
  const side = options.textures ? textureSide(beforeTextures, budget, ktx) : Math.max(1, beforeTextures.max_texture_size);
  if (options.textures) await resizeTextures(document, side);
  else if (beforeTextures.texture_count > 0) warnings.push("Sin reducir texturas: se quedan a su tamaño original");
  // La miniatura se dibuja aquí: geometría final y texturas ya reducidas, pero aún decodificables
  const thumbnail = await renderThumbnail(document);
  // LODs: copias más simples para cuando el modelo se ve de lejos
  const lod1 = options.lods ? await makeLod(document, 1, 0.5, side, ktx) : null;
  const lod2 = options.lods ? await makeLod(document, 2, 0.25, side, ktx) : null;
  if (options.compress) await encodeTextures(document, ktx);
  if (beforeTextures.texture_count > 0 && (options.textures || options.compress)) {
    const sizes = [...new Set(beforeTextures.textures.map((t) => Math.max(t.width, t.height)))].sort((a, b) => b - a);
    const after = Math.min(side, sizes[0]);
    const change = sizes[0] > after ? `${sizes.map((s) => `${s}`).join("/")} → ${after} px` : `${after} px`;
    steps.push({
      step: "textures",
      detail: ktx
        ? `Texturas ${change} y a KTX2 (ETC1S para color, UASTC para normales): ocupan 4 veces menos en la GPU`
        : `Texturas ${change} y a WebP (no hay KTX-Software instalado: ahorra descarga, no memoria de GPU)`,
    });
  }

  const lod0Counts = counts(document);
  if (options.compress) {
    await compress(document);
    steps.push({ step: "compress", detail: "Geometría y animaciones comprimidas con meshopt (EXT_meshopt_compression)" });
  } else {
    warnings.push("Sin comprimir: ni KTX2 en las texturas ni meshopt en la geometría");
  }
  let glb = await write(document);
  let stats = computeStats(await io.readBinary(glb), glb.byteLength);

  // Si aún pesa demasiado, se bajan las texturas a la mitad (pocas veces hace falta)
  const allSteps = options.textures && options.lods && options.compress;
  for (let attempt = 0; allSteps && attempt < 3 && stats.file_bytes > budget.max_file_bytes * TARGET_FRACTION && stats.texture_count > 0; attempt++) {
    const smaller = await io.readBinary(normalizedGlb);
    const retry = await optimizeSmallerTextures(smaller, budget, Math.max(64, (stats.max_texture_size || side) / 2), ktx);
    glb = retry;
    stats = computeStats(await io.readBinary(glb), glb.byteLength);
    steps.push({ step: "textures", detail: `Archivo aún grande: texturas reducidas a ${stats.max_texture_size} px` });
  }

  if (lod1 && lod2) {
    steps.push({
      step: "lods",
      detail: `LODs: LOD0 ${fmt(lod0Counts.triangles)} · LOD1 ${fmt(lod1.triangles)} · LOD2 ${fmt(lod2.triangles)} triángulos`,
    });
  }
  for (const metric of overBudget(stats, budget)) {
    if (metric === "bones") warnings.push(`Tiene ${stats.bones} huesos (límite ${budget.max_bones}): hay que simplificar el esqueleto a mano`);
    if (metric === "materials") {
      warnings.push(`Sigue con ${stats.materials} materiales (límite ${budget.max_materials}): hay que unirlos a mano en un atlas de texturas`);
    }
  }
  if (original.file_bytes && stats.file_bytes > original.file_bytes) {
    warnings.push("La versión optimizada pesa más que el original");
  }
  return {
    glb,
    thumbnail,
    stats,
    lods: [{ level: 0, glb, triangles: lod0Counts.triangles, vertices: lod0Counts.vertices }, ...(lod1 && lod2 ? [lod1, lod2] : [])],
    steps,
    warnings,
  };
}

/** Repite el camino corto con texturas más pequeñas (solo para el ajuste de tamaño de archivo). */
async function optimizeSmallerTextures(document: Document, budget: Budget, side: number, ktx: boolean): Promise<Uint8Array> {
  await clean(document, []);
  await reduceMaterials(document, budget, []);
  await reduceGeometry(document, budget, [], []);
  await resizeTextures(document, side);
  await encodeTextures(document, ktx);
  await compress(document);
  return write(document);
}
