/** Modelos de prueba pequeños, generados en el propio test (sin archivos binarios en el repo). */

import { Accessor, Document, Material, Primitive } from "@gltf-transform/core";
import sharp from "sharp";

import { getIO } from "../src/io.js";

export async function solidPng(size: number, rgb: [number, number, number]): Promise<Uint8Array> {
  // Con algo de ruido: una textura lisa la eliminaría prune (se convierte en el color del material)
  const raw = new Uint8Array(size * size * 3);
  for (let i = 0; i < size * size; i++) {
    const noise = (i * 2654435761) % 23;
    raw[i * 3] = Math.min(255, rgb[0] + noise);
    raw[i * 3 + 1] = Math.min(255, rgb[1] + noise);
    raw[i * 3 + 2] = Math.min(255, rgb[2] + noise);
  }
  return new Uint8Array(await sharp(raw, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer());
}

function accessor(doc: Document, type: "VEC2" | "VEC3" | "VEC4" | "SCALAR", array: Float32Array | Uint32Array | Uint16Array): Accessor {
  return doc.createAccessor().setType(type).setArray(array).setBuffer(doc.getRoot().listBuffers()[0]);
}

/** Esfera UV centrada en el origen (o apoyada en el suelo con `onFloor`). */
export function addSphere(
  doc: Document,
  { segments = 16, rings = 12, radius = 0.5, material, onFloor = true }: { segments?: number; rings?: number; radius?: number; material?: Material; onFloor?: boolean },
): Primitive {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  for (let r = 0; r <= rings; r++) {
    const phi = (r / rings) * Math.PI;
    for (let s = 0; s <= segments; s++) {
      const theta = (s / segments) * Math.PI * 2;
      const x = Math.sin(phi) * Math.cos(theta);
      const y = Math.cos(phi);
      const z = Math.sin(phi) * Math.sin(theta);
      positions.push(x * radius, y * radius + (onFloor ? radius : 0), z * radius);
      normals.push(x, y, z);
      uvs.push(s / segments, r / rings);
    }
  }
  const indices: number[] = [];
  for (let r = 0; r < rings; r++)
    for (let s = 0; s < segments; s++) {
      const a = r * (segments + 1) + s;
      const b = a + segments + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  const prim = doc
    .createPrimitive()
    .setAttribute("POSITION", accessor(doc, "VEC3", new Float32Array(positions)))
    .setAttribute("NORMAL", accessor(doc, "VEC3", new Float32Array(normals)))
    .setAttribute("TEXCOORD_0", accessor(doc, "VEC2", new Float32Array(uvs)))
    .setIndices(accessor(doc, "SCALAR", new Uint32Array(indices)));
  if (material) prim.setMaterial(material);
  return prim;
}

export interface ModelOptions {
  segments?: number;
  rings?: number;
  textureSize?: number;
  color?: [number, number, number];
  joints?: number;
  instances?: number;
  onFloor?: boolean;
  scale?: number;
  materials?: number;
}

/** Un modelo con una esfera (opcionalmente texturizada, con esqueleto y animación, o repetida). */
export async function makeModel(options: ModelOptions = {}): Promise<Document> {
  const doc = new Document();
  doc.createBuffer();
  const scene = doc.createScene("escena");
  doc.getRoot().setDefaultScene(scene);
  const materials: Material[] = [];
  for (let m = 0; m < (options.materials ?? 1); m++) {
    const material = doc.createMaterial(`material ${m + 1}`).setBaseColorFactor([1, 1, 1, 1]).setRoughnessFactor(0.6);
    if (options.textureSize && m === 0) {
      const texture = doc
        .createTexture("color")
        .setImage(await solidPng(options.textureSize, options.color ?? [200, 40, 40]))
        .setMimeType("image/png");
      material.setBaseColorTexture(texture);
    } else {
      material.setBaseColorFactor([0.2 + 0.1 * m, 0.5, 0.8, 1]);
    }
    materials.push(material);
  }
  const mesh = doc.createMesh("esfera");
  materials.forEach((material, m) =>
    mesh.addPrimitive(addSphere(doc, { segments: options.segments, rings: options.rings, material, onFloor: options.onFloor, radius: 0.5 + m * 0.01 })),
  );
  const root = doc.createNode("raíz").setScale([options.scale ?? 1, options.scale ?? 1, options.scale ?? 1]);
  scene.addChild(root);
  for (let i = 0; i < (options.instances ?? 1); i++) {
    root.addChild(doc.createNode(`esfera ${i + 1}`).setMesh(mesh).setTranslation([i * 1.2, 0, 0]));
  }

  if (options.joints) {
    const prim = mesh.listPrimitives()[0];
    const count = prim.getAttribute("POSITION")!.getCount();
    const jointsArr = new Uint16Array(count * 4);
    const weights = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) weights[i * 4] = 1;
    prim.setAttribute("JOINTS_0", accessor(doc, "VEC4", jointsArr)).setAttribute("WEIGHTS_0", accessor(doc, "VEC4", weights));
    const skin = doc.createSkin("esqueleto");
    let parent = root;
    const ibm = new Float32Array(options.joints * 16);
    for (let j = 0; j < options.joints; j++) {
      const joint = doc.createNode(`hueso ${j}`);
      parent.addChild(joint);
      skin.addJoint(joint);
      ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], j * 16);
      parent = joint;
    }
    skin.setInverseBindMatrices(doc.createAccessor().setType("MAT4").setArray(ibm).setBuffer(doc.getRoot().listBuffers()[0]));
    root.listChildren().forEach((n) => n.getMesh() && n.setSkin(skin));
    const times = doc.createAccessor().setType("SCALAR").setArray(new Float32Array([0, 0.75, 1.5])).setBuffer(doc.getRoot().listBuffers()[0]);
    const values = doc
      .createAccessor()
      .setType("VEC3")
      .setArray(new Float32Array([0, 0, 0, 0, 0.2, 0, 0, 0, 0]))
      .setBuffer(doc.getRoot().listBuffers()[0]);
    const sampler = doc.createAnimationSampler().setInput(times).setOutput(values).setInterpolation("LINEAR");
    const channel = doc.createAnimationChannel().setTargetNode(skin.listJoints()[0]).setTargetPath("translation").setSampler(sampler);
    doc.createAnimation("Saltar").addSampler(sampler).addChannel(channel);
  }
  return doc;
}

/**
 * Esfera con sombreado plano y cada triángulo suelto (3 vértices propios con la normal de la cara): como los
 * logos y rejillas de muchos modelos de Sketchfab. El simplificador normal no puede con esto.
 */
export function addFlatSphere(doc: Document, segments: number, rings: number, offsetX: number): Primitive {
  const smooth = addSphere(doc, { segments, rings, radius: 0.3 });
  const pos = smooth.getAttribute("POSITION")!.getArray() as Float32Array;
  const idx = smooth.getIndices()!.getArray() as Uint32Array;
  const positions = new Float32Array(idx.length * 3);
  const normals = new Float32Array(idx.length * 3);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]].map((i) => [pos[i * 3] + offsetX, pos[i * 3 + 1], pos[i * 3 + 2]]);
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const len = Math.hypot(n[0], n[1], n[2]) || 1;
    [a, b, c].forEach((p, k) => {
      positions.set(p, (t + k) * 3);
      normals.set([n[0] / len, n[1] / len, n[2] / len], (t + k) * 3);
    });
  }
  smooth.dispose();
  return doc
    .createPrimitive()
    .setAttribute("POSITION", accessor(doc, "VEC3", positions))
    .setAttribute("NORMAL", accessor(doc, "VEC3", normals));
}

export async function toGlb(doc: Document): Promise<Uint8Array> {
  return (await getIO()).writeBinary(doc);
}

export const MB = 1024 * 1024;

/** Presupuesto estilo Switch para un personaje (como los de la API). */
export const SWITCH_CHARACTER = {
  max_triangles: 20_000,
  max_vertices: 20_000,
  max_materials: 3,
  max_texture_memory: 12 * MB,
  max_texture_size: 1024,
  max_bones: 64,
  max_file_bytes: 8 * MB,
};

export const STEAM_CHARACTER = {
  max_triangles: 100_000,
  max_vertices: 120_000,
  max_materials: 8,
  max_texture_memory: 96 * MB,
  max_texture_size: 4096,
  max_bones: 256,
  max_file_bytes: 50 * MB,
};
