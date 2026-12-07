/**
 * Ficha técnica de un modelo glTF: lo que cuesta dibujarlo y lo que ocupa.
 *
 * Todo se cuenta por instancia dibujada (si una malla aparece dos veces en la escena, cuenta dos veces), que es lo
 * que paga la GPU. La memoria de texturas es una estimación: RGBA8 (4 bytes por píxel) para PNG/JPEG/WebP y
 * 1 byte por píxel para KTX2 (se transcodifica a BC7/ASTC en la GPU), más un tercio por los mipmaps.
 */

import { Document, ImageUtils, Mesh, Node, Primitive, Texture } from "@gltf-transform/core";
import type { InstancedMesh } from "@gltf-transform/extensions";
import { getBounds } from "@gltf-transform/functions";

export interface TextureInfo {
  name: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  gpu_bytes: number;
  slots: string[];
}

export interface AnimationInfo {
  name: string;
  duration: number;
  channels: number;
}

/** Una parte con nombre (nodo del glTF con malla): su caja en el mundo, para medir «la hoja +20 %». */
export interface PartInfo {
  name: string;
  size: number[];
  center: number[];
  triangles: number;
}

/** Ficha de una imagen suelta (textura o icono de interfaz). */
export interface ImageInfo {
  format: string;
  width: number;
  height: number;
  alpha: boolean;
  power_of_two: boolean;
}

/** Ficha de un sonido. */
export interface AudioInfo {
  format: string;
  duration: number;
  sample_rate: number;
  channels: number;
  bit_depth: number | null;
  bitrate: number | null;
  /** Pico en dBFS (solo WAV, que se lee entero). 0 = satura. */
  peak_db: number | null;
  /** Silencio al principio, en segundos (solo WAV). */
  leading_silence: number | null;
}

export interface Stats {
  triangles: number;
  vertices: number;
  meshes: number;
  primitives: number;
  draw_calls: number;
  materials: number;
  textures: TextureInfo[];
  texture_count: number;
  texture_memory: number;
  max_texture_size: number;
  bones: number;
  skins: number;
  morph_targets: number;
  animations: AnimationInfo[];
  bbox: { min: number[]; max: number[]; size: number[] } | null;
  parts?: PartInfo[];
  image?: ImageInfo;
  audio?: AudioInfo;
  attributes: string[];
  extensions: string[];
  file_bytes: number;
}

const MIPMAPS = 4 / 3;

export function primitiveTriangles(prim: Primitive): number {
  const count = prim.getIndices()?.getCount() ?? prim.getAttribute("POSITION")?.getCount() ?? 0;
  switch (prim.getMode()) {
    case Primitive.Mode.TRIANGLES:
      return Math.floor(count / 3);
    case Primitive.Mode.TRIANGLE_STRIP:
    case Primitive.Mode.TRIANGLE_FAN:
      return Math.max(0, count - 2);
    default:
      return 0;
  }
}

export function textureGpuBytes(width: number, height: number, mime: string): number {
  const perPixel = mime === "image/ktx2" ? 1 : 4;
  return Math.round(width * height * perPixel * MIPMAPS);
}

function round(value: number, digits = 4): number {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
}

/** Instancias de cada malla en la escena (con EXT_mesh_gpu_instancing, cuenta cada copia). */
function meshInstances(document: Document): Map<Mesh, number> {
  const root = document.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const instances = new Map<Mesh, number>();
  if (!scene) return instances;
  scene.traverse((node: Node) => {
    const mesh = node.getMesh();
    if (!mesh) return;
    const gpu = node.getExtension<InstancedMesh>("EXT_mesh_gpu_instancing");
    const copies = gpu?.getAttribute("TRANSLATION")?.getCount() ?? gpu?.getAttribute("ROTATION")?.getCount() ?? 1;
    instances.set(mesh, (instances.get(mesh) ?? 0) + copies);
  });
  return instances;
}

function textureSize(texture: Texture): [number, number] {
  const image = texture.getImage();
  if (!image) return [0, 0];
  const size = ImageUtils.getSize(image, texture.getMimeType());
  return size ? [size[0], size[1]] : [0, 0];
}

export function computeStats(document: Document, fileBytes: number): Stats {
  const root = document.getRoot();
  const graph = document.getGraph();
  const instances = meshInstances(document);

  let triangles = 0;
  let vertices = 0;
  let primitives = 0;
  let drawCalls = 0;
  let morphTargets = 0;
  const materials = new Set<unknown>();
  const attributes = new Set<string>();
  for (const [mesh, copies] of instances) {
    for (const prim of mesh.listPrimitives()) {
      triangles += primitiveTriangles(prim) * copies;
      vertices += (prim.getAttribute("POSITION")?.getCount() ?? 0) * copies;
      primitives += 1;
      drawCalls += copies;
      morphTargets = Math.max(morphTargets, prim.listTargets().length);
      const material = prim.getMaterial();
      if (material) materials.add(material);
      for (const semantic of prim.listSemantics()) attributes.add(semantic);
    }
  }

  const textures: TextureInfo[] = [];
  for (const texture of root.listTextures()) {
    const slots = graph
      .listParentEdges(texture)
      .map((edge) => edge.getName())
      .filter((name) => name !== "textures");
    if (slots.length === 0) continue; // textura huérfana: no se dibuja
    const [width, height] = textureSize(texture);
    const mime = texture.getMimeType();
    textures.push({
      name: texture.getName() || texture.getURI() || `textura ${textures.length + 1}`,
      mime,
      width,
      height,
      bytes: texture.getImage()?.byteLength ?? 0,
      gpu_bytes: textureGpuBytes(width, height, mime),
      slots: [...new Set(slots)].sort(),
    });
  }

  const animations = root.listAnimations().map((animation, i) => {
    let duration = 0;
    for (const sampler of animation.listSamplers()) {
      const max = sampler.getInput()?.getMax([0])[0];
      if (max !== undefined && max > duration) duration = max;
    }
    return { name: animation.getName() || `animación ${i + 1}`, duration: round(duration, 3), channels: animation.listChannels().length };
  });

  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  let bbox: Stats["bbox"] = null;
  if (scene && triangles > 0) {
    const { min, max } = getBounds(scene);
    if (min.every(Number.isFinite) && max.every(Number.isFinite)) {
      bbox = {
        min: min.map((v) => round(v)),
        max: max.map((v) => round(v)),
        size: max.map((v, i) => round(v - min[i])),
      };
    }
  }

  return {
    triangles,
    vertices,
    parts: scene && triangles > 0 ? partsOf(document) : [],
    meshes: instances.size,
    primitives,
    draw_calls: drawCalls,
    materials: materials.size,
    textures,
    texture_count: textures.length,
    texture_memory: textures.reduce((sum, t) => sum + t.gpu_bytes, 0),
    max_texture_size: textures.reduce((max, t) => Math.max(max, t.width, t.height), 0),
    bones: root.listSkins().reduce((max, skin) => Math.max(max, skin.listJoints().length), 0),
    skins: root.listSkins().length,
    morph_targets: morphTargets,
    animations,
    bbox,
    attributes: [...attributes].sort(),
    extensions: root
      .listExtensionsUsed()
      .map((e) => e.extensionName)
      .sort(),
    file_bytes: fileBytes,
  };
}

/** Ficha vacía (sin geometría) para imágenes y sonidos: así los semáforos y la web tratan a todos igual. */
export function emptyStats(fileBytes: number): Stats {
  return {
    triangles: 0,
    vertices: 0,
    meshes: 0,
    primitives: 0,
    draw_calls: 0,
    materials: 0,
    textures: [],
    texture_count: 0,
    texture_memory: 0,
    max_texture_size: 0,
    bones: 0,
    skins: 0,
    morph_targets: 0,
    animations: [],
    bbox: null,
    parts: [],
    attributes: [],
    extensions: [],
    file_bytes: fileBytes,
  };
}

const MAX_PARTS = 64;

/**
 * Partes con nombre: cada nodo con nombre que tenga malla en él o debajo (la «Hoja», la «Guarda»…), con su caja en
 * coordenadas del mundo. Los nodos sin nombre o con el nombre genérico de un exportador no cuentan.
 */
export function partsOf(document: Document): PartInfo[] {
  const root = document.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) return [];
  const parts: PartInfo[] = [];
  const seen = new Set<string>();
  const generic = /^(node|mesh|object|scene|root|armature|rootnode|gltf)[_ .-]?\d*$/i;
  scene.traverse((node: Node) => {
    const name = node.getName().trim();
    if (!name || generic.test(name) || seen.has(name.toLowerCase()) || parts.length >= MAX_PARTS) return;
    let triangles = 0;
    node.traverse((child: Node) => {
      for (const prim of child.getMesh()?.listPrimitives() ?? []) triangles += primitiveTriangles(prim);
    });
    if (triangles === 0) return;
    const { min, max } = getBounds(node);
    if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) return;
    seen.add(name.toLowerCase());
    parts.push({
      name,
      size: max.map((v, i) => round(v - min[i])),
      center: max.map((v, i) => round((v + min[i]) / 2)),
      triangles,
    });
  });
  return parts;
}
