/**
 * Normalización: cualquier formato admitido → documento glTF (que se guarda como GLB).
 *
 * - GLB: tal cual.
 * - glTF (JSON): debe llevar los buffers e imágenes incrustados (data URI), porque se sube un solo archivo.
 * - FBX (binario o ASCII): se convierte con FBX2glTF (Meta, licencia BSD), que va dentro del paquete npm `fbx2gltf`.
 */

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import type { Document, JSONDocument } from "@gltf-transform/core";

import { getIO } from "./io.js";

export type SourceFormat = "glb" | "gltf" | "fbx";

export class InputError extends Error {}

const run = promisify(execFile);

export function sniffFormat(bytes: Uint8Array): SourceFormat | null {
  const head = Buffer.from(bytes.subarray(0, 32)).toString("latin1");
  if (head.startsWith("glTF")) return "glb";
  if (head.startsWith("Kaydara FBX Binary") || head.includes("FBX")) return "fbx";
  if (head.trimStart().startsWith("{")) return "gltf";
  return null;
}

function fbx2gltfBinary(): string {
  const require = createRequire(import.meta.url);
  const dir = join(require.resolve("fbx2gltf/package.json"), "..", "bin");
  switch (process.platform) {
    case "win32":
      return join(dir, "Windows_NT", "FBX2glTF.exe");
    case "darwin":
      return join(dir, "Darwin", "FBX2glTF");
    default:
      return join(dir, "Linux", "FBX2glTF");
  }
}

async function fbxToGlb(bytes: Uint8Array): Promise<Uint8Array> {
  const dir = await mkdtemp(join(tmpdir(), "gms-fbx-"));
  try {
    const input = join(dir, "modelo.fbx");
    const output = join(dir, "modelo");
    await writeFile(input, bytes);
    try {
      // --pbr-metallic-roughness: materiales PBR como los del resto del pipeline
      await run(fbx2gltfBinary(), ["--binary", "--pbr-metallic-roughness", "--input", input, "--output", output], {
        timeout: 120_000,
        maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      const detail = String((error as { stderr?: string }).stderr ?? error).trim().split("\n").slice(-1)[0];
      throw new InputError(`No se pudo convertir el FBX: ${detail.slice(0, 200)}`);
    }
    return new Uint8Array(await readFile(`${output}.glb`));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function readGltfJson(bytes: Uint8Array): Promise<Document> {
  let json: JSONDocument["json"];
  try {
    json = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new InputError("El archivo .gltf no es un JSON válido");
  }
  const external = [...(json.buffers ?? []), ...(json.images ?? [])].some(
    (item) => item.uri !== undefined && !item.uri.startsWith("data:"),
  );
  if (external) {
    throw new InputError("El .gltf usa archivos externos: súbelo como .glb o con los buffers incrustados");
  }
  const io = await getIO();
  return io.readJSON({ json, resources: {} });
}

/** Devuelve el documento y los bytes del GLB normalizado de partida (para validarlo). */
/**
 * Un GLB también puede apuntar a texturas en archivos aparte (el Car Kit de Kenney lo hace): como se sube un solo
 * archivo, no llegarían. Se avisa con el nombre de la textura en vez del error en inglés de la librería.
 */
function checkGlbSelfContained(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(16, true) !== 0x4e4f534a) return; // sin bloque JSON: que lo diga la librería
  const length = view.getUint32(12, true);
  let json: { images?: { uri?: string }[]; buffers?: { uri?: string }[] };
  try {
    json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)));
  } catch {
    return;
  }
  const external = [...(json.images ?? []), ...(json.buffers ?? [])]
    .map((item) => item.uri)
    .filter((uri): uri is string => uri !== undefined && !uri.startsWith("data:"));
  if (external.length) {
    throw new InputError(
      `El .glb usa archivos aparte (${external.slice(0, 3).join(", ")}): expórtalo con las texturas incrustadas`,
    );
  }
}

export async function normalize(bytes: Uint8Array, declared: SourceFormat): Promise<{ document: Document; glb: Uint8Array }> {
  const sniffed = sniffFormat(bytes);
  if (sniffed === null) throw new InputError("No es un archivo glTF, GLB ni FBX");
  if (sniffed !== declared && !(declared === "gltf" && sniffed === "glb")) {
    throw new InputError(`El archivo parece ${sniffed.toUpperCase()}, no ${declared.toUpperCase()}`);
  }
  if (sniffed === "glb") checkGlbSelfContained(bytes);
  const io = await getIO();
  try {
    if (sniffed === "fbx") {
      const glb = await fbxToGlb(bytes);
      return { document: await io.readBinary(glb), glb };
    }
    const document = sniffed === "glb" ? await io.readBinary(bytes) : await readGltfJson(bytes);
    return { document, glb: sniffed === "glb" ? bytes : await io.writeBinary(document) };
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(`No se pudo leer el modelo: ${String((error as Error).message ?? error).slice(0, 200)}`);
  }
}
