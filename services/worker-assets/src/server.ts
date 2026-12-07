/**
 * Servidor HTTP interno del motor de assets (solo en la red de Docker, sin puerto publicado).
 *
 *   GET  /health   → { ok, ktx, fbx2gltf }
 *   POST /process  → procesa una versión: lee el original de S3, deja los resultados en S3 y devuelve la ficha
 *
 * No tiene estado ni base de datos: la cola, los semáforos y la crónica son cosa del worker de Python
 * (services/api/app/workers/assets.py), que es quien llama aquí. Atiende un trabajo cada vez: un modelo de un
 * millón de triángulos ocupa ~2 GB mientras se optimiza.
 */

import { createHash } from "node:crypto";
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { access } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { context } from "@opentelemetry/api";

import { Budget, PLATFORMS, Platform } from "./budget.js";
import { Kind, KINDS } from "./checks.js";
import { InputError } from "./convert.js";
import { AUDIO_FORMATS, IMAGE_FORMATS } from "./media.js";
import { hasKtx, Variant } from "./optimize.js";
import { AnyFormat, processAsset, ProcessOptions } from "./pipeline.js";
import { contextFrom, inSpan, setupTracing } from "./tracing.js";

export interface Storage {
  get(key: string): Promise<Uint8Array>;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
}

export class S3Storage implements Storage {
  private client: S3Client;
  constructor(
    private bucket = process.env.STORAGE_BUCKET ?? "gms",
    endpoint = process.env.STORAGE_URL ?? "http://localhost:9000",
  ) {
    this.client = new S3Client({
      endpoint,
      region: "us-east-1",
      forcePathStyle: true,
      credentials: {
        accessKeyId: process.env.STORAGE_ACCESS_KEY ?? "gmsadmin",
        secretAccessKey: process.env.STORAGE_SECRET_KEY ?? "gmsadmin",
      },
    });
  }

  async get(key: string): Promise<Uint8Array> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    return result.Body!.transformToByteArray();
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: contentType }));
  }
}

const FORMATS: AnyFormat[] = ["glb", "gltf", "fbx", ...IMAGE_FORMATS, ...AUDIO_FORMATS];
const BUDGET_FIELDS: (keyof Budget)[] = [
  "max_triangles",
  "max_vertices",
  "max_materials",
  "max_texture_memory",
  "max_texture_size",
  "max_bones",
  "max_file_bytes",
];

export interface ProcessRequest {
  original_key: string;
  source_format: AnyFormat;
  kind: Kind;
  budgets: Partial<Record<Platform, Budget>>;
  output_prefix: string;
  options?: ProcessOptions;
}

function parseOptions(value: unknown): ProcessOptions | undefined {
  if (value === undefined || value === null) return undefined;
  const o = value as Record<string, unknown>;
  if (typeof o !== "object") throw new BadRequest("«options» no válido");
  const flag = (name: string) => {
    if (o[name] === undefined) return true;
    if (typeof o[name] !== "boolean") throw new BadRequest(`«options.${name}» debe ser true o false`);
    return o[name] as boolean;
  };
  let platforms: Platform[] | null = null;
  if (o.platforms !== undefined && o.platforms !== null) {
    if (!Array.isArray(o.platforms) || o.platforms.some((p) => !PLATFORMS.includes(p as Platform))) {
      throw new BadRequest("«options.platforms» no válido");
    }
    platforms = o.platforms as Platform[];
  }
  return { textures: flag("textures"), lods: flag("lods"), compress: flag("compress"), platforms };
}

class BadRequest extends Error {}

export function parseRequest(body: unknown): ProcessRequest {
  const b = body as Record<string, unknown>;
  if (!b || typeof b !== "object") throw new BadRequest("Se esperaba un objeto JSON");
  for (const field of ["original_key", "output_prefix"] as const) {
    if (typeof b[field] !== "string" || !(b[field] as string).length) throw new BadRequest(`Falta «${field}»`);
  }
  if (!FORMATS.includes(b.source_format as AnyFormat)) throw new BadRequest("«source_format» no válido");
  if (!KINDS.includes(b.kind as Kind)) throw new BadRequest("«kind» no válido");
  const budgets: Partial<Record<Platform, Budget>> = {};
  for (const [platform, value] of Object.entries((b.budgets as object) ?? {})) {
    if (!PLATFORMS.includes(platform as Platform)) throw new BadRequest(`Plataforma desconocida: ${platform}`);
    const budget = value as Record<string, unknown>;
    for (const field of BUDGET_FIELDS) {
      if (typeof budget?.[field] !== "number" || !Number.isFinite(budget[field])) {
        throw new BadRequest(`Presupuesto de ${platform}: falta «${field}»`);
      }
    }
    budgets[platform as Platform] = budget as unknown as Budget;
  }
  return {
    original_key: b.original_key as string,
    source_format: b.source_format as AnyFormat,
    kind: b.kind as Kind,
    budgets,
    output_prefix: (b.output_prefix as string).replace(/\/+$/, ""),
    options: parseOptions(b.options),
  };
}

/** Procesa y sube los resultados. Devuelve lo que el worker de Python guarda en la base. */
export async function handleProcess(request: ProcessRequest, storage: Storage) {
  const started = Date.now();
  const original = await inSpan("leer original", () => storage.get(request.original_key), { "gms.asset.key": request.original_key });
  const result = await inSpan(
    "pipeline",
    async (span) => {
      const r = await processAsset({
        bytes: original,
        format: request.source_format,
        kind: request.kind,
        budgets: request.budgets,
        options: request.options,
        onStep: (name) => span.addEvent(name),
      });
      span.setAttribute("gms.asset.triangles", r.stats.triangles);
      span.setAttribute("gms.asset.variants", Object.keys(r.variants).length);
      return r;
    },
    { "gms.asset.bytes": original.byteLength, "gms.asset.format": request.source_format },
  );

  const prefix = request.output_prefix;
  return inSpan("guardar resultados", async () => {
    const glbKey = result.normalizedIsOriginal ? request.original_key : `${prefix}/model.glb`;
    if (!result.normalizedIsOriginal) await storage.put(glbKey, result.glb, "model/gltf-binary");
    const thumbnailKey = `${prefix}/thumbnail.webp`;
    await storage.put(thumbnailKey, result.thumbnail, "image/webp");

    // Si dos plataformas comparten variante, se sube una vez y ambas apuntan a los mismos archivos
    const uploaded = new Map<Variant, { dir: string; lods: { level: number; key: string; bytes: number; triangles: number; vertices: number }[] }>();
    const variants = [];
    for (const platform of PLATFORMS) {
      const variant = result.variants[platform];
      if (!variant) continue;
      if (!uploaded.has(variant)) {
        const dir = `${prefix}/variants/${platform}`;
        const lods = [];
        for (const lod of variant.lods) {
          const key = `${dir}/lod${lod.level}.${variant.ext ?? "glb"}`;
          await storage.put(key, lod.glb, variant.contentType ?? "model/gltf-binary");
          lods.push({ level: lod.level, key, bytes: lod.glb.byteLength, triangles: lod.triangles, vertices: lod.vertices });
        }
        await storage.put(`${dir}/thumbnail.webp`, variant.thumbnail, "image/webp");
        uploaded.set(variant, { dir, lods });
      }
      const { dir, lods } = uploaded.get(variant)!;
      variants.push({
        platform,
        glb_key: lods[0].key,
        glb_bytes: variant.glb.byteLength,
        thumbnail_key: `${dir}/thumbnail.webp`,
        stats: variant.stats,
        lods,
        steps: variant.steps,
        warnings: variant.warnings,
      });
    }
    return {
      // El worker de Python lo compara con el declarado al subir: así se detecta una subida corrupta
      sha256: createHash("sha256").update(original).digest("hex"),
      glb_key: glbKey,
      glb_bytes: result.glb.byteLength,
      normalized_is_original: result.normalizedIsOriginal,
      thumbnail_key: thumbnailKey,
      stats: result.stats,
      validation: result.validation,
      checks: result.checks,
      variants,
      duration_ms: Date.now() - started,
    };
  });
}

async function readJson(req: IncomingMessage, limit = 256 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new BadRequest("Petición demasiado grande");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new BadRequest("JSON no válido");
  }
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

async function fbx2gltfInstalled(): Promise<boolean> {
  try {
    const require = createRequire(import.meta.url);
    await access(join(require.resolve("fbx2gltf/package.json"), "..", "bin", "Linux", "FBX2glTF"));
    return true;
  } catch {
    return false;
  }
}

export function createApp(storage: Storage) {
  // Un trabajo cada vez: los siguientes esperan su turno
  let queue: Promise<unknown> = Promise.resolve();
  return createServer(async (req, res) => {
    try {
      if (req.method === "GET" && req.url === "/health") {
        return send(res, 200, { ok: true, ktx: await hasKtx(), fbx2gltf: await fbx2gltfInstalled() });
      }
      if (req.method === "POST" && req.url === "/process") {
        const request = parseRequest(await readJson(req));
        const parent = contextFrom(req.headers);
        const job = queue.then(() =>
          context.with(parent, () => inSpan("procesar asset (motor)", () => handleProcess(request, storage), { "gms.asset.kind": request.kind })),
        );
        queue = job.catch(() => undefined);
        return send(res, 200, await job);
      }
      return send(res, 404, { error: "No existe" });
    } catch (error) {
      if (error instanceof BadRequest) return send(res, 400, { error: error.message });
      if (error instanceof InputError) return send(res, 422, { error: error.message });
      console.error("Error procesando el asset:", error);
      return send(res, 500, { error: `Error interno: ${String((error as Error).message ?? error).slice(0, 200)}` });
    }
  });
}

// Arranque (node dist/server.js)
if (import.meta.url === `file://${process.argv[1]}`) {
  const tracing = setupTracing();
  const port = Number(process.env.PORT ?? 8082);
  createApp(new S3Storage()).listen(port, () => {
    console.log(`Motor de assets escuchando en :${port}${tracing ? " (con trazas)" : ""}`);
  });
}
