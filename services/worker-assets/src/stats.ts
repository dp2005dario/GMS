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
