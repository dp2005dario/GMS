/**
 * Miniatura del modelo con un rasterizador por software: sin WebGL, sin GPU y sin navegador headless.
 *
 * Por qué así: un servidor (o un contenedor en Windows con WSL2) no suele tener GPU, y los renderizadores
 * headless (Chromium, headless-gl) pesan cientos de MB y fallan según el sistema. Para una miniatura basta
 * con z-buffer, interpolación con corrección de perspectiva, la textura base y una iluminación sencilla.
 * También pinta los personajes con esqueleto en su pose de reposo (aplica el skinning) y respeta
 * KHR_texture_transform, el color de vértice y lo emisivo.
 *
 * Se dibuja al doble de resolución y se reduce después: así los bordes salen suavizados.
 */

import { Accessor, Document, Material, Node, Primitive, Texture, TextureInfo } from "@gltf-transform/core";
import type { EmissiveStrength, Transform } from "@gltf-transform/extensions";
import sharp from "sharp";

export const THUMBNAIL_SIZE = 384;
const SUPERSAMPLE = 2;
const TEXTURE_MAX = 512;
// Fondo de vitrina en degradado (sRGB #222837 → #0f121a)

type Mat4 = Float64Array | number[];
type RGBA = { data: Uint8Array; width: number; height: number };

interface TexRef {
  image: RGBA;
  texCoord: number;
  transform: number[] | null; // matriz 3×2 de KHR_texture_transform
}

interface Mat {
  base: number[];
  baseTex: TexRef | null;
  emissive: number[];
  emissiveTex: TexRef | null;
  metallic: number;
  roughness: number;
  alphaMode: string;
  alphaCutoff: number;
}

// ---------- Utilidades de color ----------

const SRGB_TO_LINEAR = new Float32Array(256).map((_, i) => {
  const c = i / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

const BACKGROUND_TOP = [0x22, 0x28, 0x37].map((v) => SRGB_TO_LINEAR[v]);
const BACKGROUND_BOTTOM = [0x0f, 0x12, 0x1a].map((v) => SRGB_TO_LINEAR[v]);

function linearToSrgb8(value: number): number {
  const c = value <= 0 ? 0 : value >= 1 ? 1 : value;
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(s * 255);
}

// ---------- Matrices (column-major, como glTF) ----------

function mul(a: Mat4, b: Mat4): Float64Array {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      out[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return out;
}

/** Inversa traspuesta de la parte 3×3 (para transformar normales). */
function normalMatrix(m: Mat4): Float64Array {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const det = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e) || 1;
  // cofactores / det → (M^-1)^T
  return new Float64Array([
    (e * i - f * h) / det,
    (g * f - d * i) / det,
    (d * h - g * e) / det,
    (h * c - b * i) / det,
    (a * i - g * c) / det,
    (g * b - a * h) / det,
    (b * f - e * c) / det,
    (d * c - a * f) / det,
    (a * e - d * b) / det,
  ]);
}

// ---------- Lectura de accesores ----------

function readFloats(accessor: Accessor | null, size: number): Float32Array | null {
  if (!accessor) return null;
  const count = accessor.getCount();
  const array = accessor.getArray();
  if (array instanceof Float32Array && accessor.getElementSize() === size && !accessor.getNormalized()) {
    return array;
  }
  // Cuantizados o normalizados (meshopt, KHR_mesh_quantization): getElement ya desnormaliza
  const out = new Float32Array(count * size);
  const element: number[] = [];
  const width = accessor.getElementSize();
  for (let i = 0; i < count; i++) {
    accessor.getElement(i, element);
    for (let k = 0; k < size; k++) out[i * size + k] = k < width ? element[k] : k === 3 ? 1 : 0;
  }
  return out;
}

function triangleIndices(prim: Primitive): Uint32Array | null {
  const count = prim.getIndices()?.getCount() ?? prim.getAttribute("POSITION")?.getCount() ?? 0;
  const raw = prim.getIndices()?.getArray();
  const index = (i: number) => (raw ? raw[i] : i);
  const mode = prim.getMode();
  if (mode === Primitive.Mode.TRIANGLES) {
    if (raw instanceof Uint32Array) return raw;
    return Uint32Array.from({ length: count - (count % 3) }, (_, i) => index(i));
  }
  if (mode !== Primitive.Mode.TRIANGLE_STRIP && mode !== Primitive.Mode.TRIANGLE_FAN) return null;
  const out = new Uint32Array(Math.max(0, count - 2) * 3);
  for (let i = 0; i + 2 < count; i++) {
    const tri =
      mode === Primitive.Mode.TRIANGLE_FAN
        ? [index(0), index(i + 1), index(i + 2)]
        : i % 2 === 0
          ? [index(i), index(i + 1), index(i + 2)]
          : [index(i + 1), index(i), index(i + 2)];
    out.set(tri, i * 3);
  }
  return out;
}

// ---------- Texturas y materiales ----------

async function decodeTexture(texture: Texture, cache: Map<Texture, Promise<RGBA | null>>): Promise<RGBA | null> {
  let pending = cache.get(texture);
  if (!pending) {
    pending = (async () => {
      const image = texture.getImage();
      // KTX2 no se puede decodificar aquí: se usa solo el color del material
      if (!image || texture.getMimeType() === "image/ktx2") return null;
      try {
        const { data, info } = await sharp(image, { failOn: "none" })
          .resize(TEXTURE_MAX, TEXTURE_MAX, { fit: "inside", withoutEnlargement: true })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: info.width, height: info.height };
      } catch {
        return null;
      }
    })();
    cache.set(texture, pending);
  }
  return pending;
}

function textureTransform(info: TextureInfo | null): { matrix: number[] | null; texCoord: number | null } {
  const ext = info?.getExtension<Transform>("KHR_texture_transform");
  if (!ext) return { matrix: null, texCoord: null };
  const [ox, oy] = ext.getOffset();
  const [sx, sy] = ext.getScale();
  const r = ext.getRotation();
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  // uv' = T · R · S · uv   (la rotación de la extensión va en sentido horario)
  return { matrix: [cos * sx, -sin * sx, sin * sy, cos * sy, ox, oy], texCoord: ext.getTexCoord() };
}

async function texRef(
  texture: Texture | null,
  info: TextureInfo | null,
  cache: Map<Texture, Promise<RGBA | null>>,
): Promise<TexRef | null> {
  if (!texture) return null;
  const image = await decodeTexture(texture, cache);
  if (!image) return null;
  const { matrix, texCoord } = textureTransform(info);
  return { image, texCoord: texCoord ?? info?.getTexCoord() ?? 0, transform: matrix };
}

async function readMaterial(material: Material | null, cache: Map<Texture, Promise<RGBA | null>>): Promise<Mat> {
  if (!material) {
    return {
      base: [0.8, 0.8, 0.8, 1],
      baseTex: null,
      emissive: [0, 0, 0],
      emissiveTex: null,
      metallic: 0,
      roughness: 1,
      alphaMode: "OPAQUE",
      alphaCutoff: 0.5,
    };
  }
  const strength =
    material.getExtension<EmissiveStrength>("KHR_materials_emissive_strength")?.getEmissiveStrength() ?? 1;
  return {
    base: material.getBaseColorFactor(),
    baseTex: await texRef(material.getBaseColorTexture(), material.getBaseColorTextureInfo(), cache),
    emissive: material.getEmissiveFactor().map((v) => v * strength),
    emissiveTex: await texRef(material.getEmissiveTexture(), material.getEmissiveTextureInfo(), cache),
    metallic: material.getMetallicFactor(),
    roughness: material.getRoughnessFactor(),
    alphaMode: material.getAlphaMode(),
    alphaCutoff: material.getAlphaCutoff(),
  };
}

function sample(tex: TexRef, u0: number, v0: number, out: number[]): void {
  let u = u0;
  let v = v0;
  if (tex.transform) {
    const m = tex.transform;
    u = m[0] * u0 + m[2] * v0 + m[4];
    v = m[1] * u0 + m[3] * v0 + m[5];
  }
  const { data, width, height } = tex.image;
  // Bilineal con repetición (REPEAT, el modo por defecto de glTF)
  const x = (u - Math.floor(u)) * width - 0.5;
  const y = (v - Math.floor(v)) * height - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const xa = ((x0 % width) + width) % width;
  const xb = (xa + 1) % width;
  const ya = ((y0 % height) + height) % height;
  const yb = (ya + 1) % height;
  const i00 = (ya * width + xa) * 4;
  const i10 = (ya * width + xb) * 4;
  const i01 = (yb * width + xa) * 4;
  const i11 = (yb * width + xb) * 4;
  for (let c = 0; c < 3; c++) {
    const top = SRGB_TO_LINEAR[data[i00 + c]] * (1 - fx) + SRGB_TO_LINEAR[data[i10 + c]] * fx;
    const bottom = SRGB_TO_LINEAR[data[i01 + c]] * (1 - fx) + SRGB_TO_LINEAR[data[i11 + c]] * fx;
    out[c] = top * (1 - fy) + bottom * fy;
  }
  const alphaTop = data[i00 + 3] * (1 - fx) + data[i10 + 3] * fx;
  const alphaBottom = data[i01 + 3] * (1 - fx) + data[i11 + 3] * fx;
  out[3] = (alphaTop * (1 - fy) + alphaBottom * fy) / 255;
}

// ---------- Geometría en coordenadas del mundo ----------

interface Batch {
  positions: Float32Array; // mundo, xyz
  normals: Float32Array | null;
  uvs: (Float32Array | null)[]; // TEXCOORD_0 … TEXCOORD_5
  colors: Float32Array | null; // rgba
  indices: Uint32Array;
  material: Mat;
}

function jointMatrices(node: Node): Float64Array[] | null {
  const skin = node.getSkin();
  if (!skin) return null;
  const inverse = skin.getInverseBindMatrices();
  const element: number[] = [];
  return skin.listJoints().map((joint, j) => {
    const world = joint.getWorldMatrix();
    if (!inverse) return Float64Array.from(world);
    inverse.getElement(j, element);
    return mul(world, element);
  });
}

function transformBatch(prim: Primitive, node: Node, joints: Float64Array[] | null): Omit<Batch, "material" | "indices"> | null {
  const local = readFloats(prim.getAttribute("POSITION"), 3);
  if (!local) return null;
  const localNormals = readFloats(prim.getAttribute("NORMAL"), 3);
  const count = local.length / 3;
  const positions = new Float32Array(count * 3);
  const normals = localNormals ? new Float32Array(count * 3) : null;
  const jointIds = joints ? readFloats(prim.getAttribute("JOINTS_0"), 4) : null;
  const weights = joints ? readFloats(prim.getAttribute("WEIGHTS_0"), 4) : null;
  const world = node.getWorldMatrix();
  const worldNormal = normalMatrix(world);
  const blended = new Float64Array(16);
  for (let i = 0; i < count; i++) {
    let m: Mat4 = world;
    let n: Float64Array = worldNormal;
    if (joints && jointIds && weights) {
      // Skinning lineal: suma ponderada de las matrices de los huesos (pose de reposo)
      blended.fill(0);
      for (let k = 0; k < 4; k++) {
        const w = weights[i * 4 + k];
        const joint = joints[jointIds[i * 4 + k]];
        if (!w || !joint) continue;
        for (let e = 0; e < 16; e++) blended[e] += joint[e] * w;
      }
      m = blended;
      n = normalMatrix(blended);
    }
    const x = local[i * 3];
    const y = local[i * 3 + 1];
    const z = local[i * 3 + 2];
    positions[i * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
    positions[i * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
    positions[i * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
    if (normals && localNormals) {
      const nx = localNormals[i * 3];
      const ny = localNormals[i * 3 + 1];
      const nz = localNormals[i * 3 + 2];
      const wx = n[0] * nx + n[3] * ny + n[6] * nz;
      const wy = n[1] * nx + n[4] * ny + n[7] * nz;
      const wz = n[2] * nx + n[5] * ny + n[8] * nz;
      const len = Math.hypot(wx, wy, wz) || 1;
      normals[i * 3] = wx / len;
      normals[i * 3 + 1] = wy / len;
      normals[i * 3 + 2] = wz / len;
    }
  }
  return {
    positions,
    normals,
    // Cada textura puede usar su propio juego de UV (TEXCOORD_n)
    uvs: [0, 1, 2, 3, 4, 5].map((n) => readFloats(prim.getAttribute(`TEXCOORD_${n}`), 2)),
    colors: readFloats(prim.getAttribute("COLOR_0"), 4),
  };
}

async function collectBatches(document: Document): Promise<Batch[]> {
  const root = document.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) return [];
  const cache = new Map<Texture, Promise<RGBA | null>>();
  const materials = new Map<Material | null, Promise<Mat>>();
  const batches: Batch[] = [];
  const nodes: Node[] = [];
  scene.traverse((node) => {
    if (node.getMesh()) nodes.push(node);
  });
  for (const node of nodes) {
    const joints = jointMatrices(node);
    for (const prim of node.getMesh()!.listPrimitives()) {
      const indices = triangleIndices(prim);
      if (!indices || indices.length === 0) continue;
      const geometry = transformBatch(prim, node, joints);
      if (!geometry) continue;
      const material = prim.getMaterial();
      if (!materials.has(material)) materials.set(material, readMaterial(material, cache));
      batches.push({ ...geometry, indices, material: await materials.get(material)! });
    }
  }
  return batches;
}

// ---------- Cámara y rasterizado ----------

const FOV = (30 * Math.PI) / 180;
const LIGHTS: [number[], number][] = [
  [normalize3([-0.5, 0.8, 0.6]), 0.85], // principal, arriba a la izquierda
  [normalize3([0.7, 0.2, 0.4]), 0.3], // relleno
  [normalize3([0.1, 0.4, -0.9]), 0.35], // contraluz
];
const AMBIENT = 0.32;

function normalize3(v: number[]): number[] {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

export interface RenderOptions {
  size?: number;
  /** Ángulo horizontal de la cámara en grados (0 = de frente, mirando hacia -Z). */
  azimuth?: number;
  elevation?: number;
}

/** Dibuja el modelo y devuelve los píxeles RGBA (sRGB) del tamaño pedido. */
export async function renderRGBA(document: Document, options: RenderOptions = {}): Promise<RGBA> {
  const size = options.size ?? THUMBNAIL_SIZE;
  const N = size * SUPERSAMPLE;
  const batches = await collectBatches(document);

  // Límites de la escena en el mundo
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const b of batches)
    for (let i = 0; i < b.positions.length; i += 3)
      for (let k = 0; k < 3; k++) {
        const v = b.positions[i + k];
        if (v < min[k]) min[k] = v;
        if (v > max[k]) max[k] = v;
      }
  const empty = !Number.isFinite(min[0]);
  const center = empty ? [0, 0, 0] : min.map((v, k) => (v + max[k]) / 2);
  const radius = empty ? 1 : Math.max(1e-6, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);

  // Cámara: de frente y algo a la derecha y por encima, como en una vitrina
  const az = ((options.azimuth ?? 30) * Math.PI) / 180;
  const el = ((options.elevation ?? 18) * Math.PI) / 180;
  const forward = normalize3([-Math.sin(az) * Math.cos(el), -Math.sin(el), -Math.cos(az) * Math.cos(el)]);
  const distance = radius / Math.sin(FOV / 2);
  const eye = center.map((c, k) => c - forward[k] * distance);
  const right = normalize3([-forward[2], 0, forward[0]]);
  const up = [
    right[1] * forward[2] - right[2] * forward[1],
    right[2] * forward[0] - right[0] * forward[2],
    right[0] * forward[1] - right[1] * forward[0],
  ];
  const toCamera = forward.map((v) => -v);
  const lights = LIGHTS.map(([dir, power]): [number[], number] => {
    // Luces fijas respecto a la cámara (siempre se ve iluminado el lado que se mira)
    const world = normalize3([0, 1, 2].map((k) => right[k] * dir[0] + up[k] * dir[1] + toCamera[k] * dir[2]));
    return [world, power];
  });
  const focal = 1 / Math.tan(FOV / 2);

  // Proyección de todos los vértices y encuadre: el modelo ocupa el 86 % de la imagen
  const projected = batches.map((b) => {
    const count = b.positions.length / 3;
    const screen = new Float32Array(count * 3); // x, y en NDC y 1/w
    for (let i = 0; i < count; i++) {
      const dx = b.positions[i * 3] - eye[0];
      const dy = b.positions[i * 3 + 1] - eye[1];
      const dz = b.positions[i * 3 + 2] - eye[2];
      const cx = dx * right[0] + dy * right[1] + dz * right[2];
      const cy = dx * up[0] + dy * up[1] + dz * up[2];
      const depth = Math.max(1e-6, dx * forward[0] + dy * forward[1] + dz * forward[2]);
      screen[i * 3] = (cx * focal) / depth;
      screen[i * 3 + 1] = (cy * focal) / depth;
      screen[i * 3 + 2] = 1 / depth;
    }
    return screen;
  });
  let sxMin = Infinity;
  let sxMax = -Infinity;
  let syMin = Infinity;
  let syMax = -Infinity;
  for (const s of projected)
    for (let i = 0; i < s.length; i += 3) {
      sxMin = Math.min(sxMin, s[i]);
      sxMax = Math.max(sxMax, s[i]);
      syMin = Math.min(syMin, s[i + 1]);
      syMax = Math.max(syMax, s[i + 1]);
    }
  const extent = empty ? 2 : Math.max(sxMax - sxMin, syMax - syMin, 1e-9);
  const scale = (0.86 * N) / extent;
  const offX = N / 2 - ((sxMin + sxMax) / 2) * scale;
  const offY = N / 2 + ((syMin + syMax) / 2) * scale;
  for (const s of projected)
    for (let i = 0; i < s.length; i += 3) {
      s[i] = s[i] * scale + offX;
      s[i + 1] = -s[i + 1] * scale + offY;
    }

  // Fondo en degradado
  const color = new Float32Array(N * N * 3);
  for (let y = 0; y < N; y++) {
    const t = y / (N - 1);
    for (let x = 0; x < N; x++)
      for (let c = 0; c < 3; c++) color[(y * N + x) * 3 + c] = BACKGROUND_TOP[c] * (1 - t) + BACKGROUND_BOTTOM[c] * t;
  }
  const depthBuffer = new Float32Array(N * N); // guarda 1/w: más grande = más cerca

  const texel = [0, 0, 0, 1];
  const drawBatch = (b: Batch, screen: Float32Array, blend: boolean) => {
    const mat = b.material;
    const idx = b.indices;
    for (let t = 0; t < idx.length; t += 3) {
      const i0 = idx[t];
      const i1 = idx[t + 1];
      const i2 = idx[t + 2];
      const x0 = screen[i0 * 3];
      const y0 = screen[i0 * 3 + 1];
      const w0 = screen[i0 * 3 + 2];
      const x1 = screen[i1 * 3];
      const y1 = screen[i1 * 3 + 1];
      const w1 = screen[i1 * 3 + 2];
      const x2 = screen[i2 * 3];
      const y2 = screen[i2 * 3 + 1];
      const w2 = screen[i2 * 3 + 2];
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0);
      if (area === 0 || !Number.isFinite(area)) continue;
      const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
      const maxX = Math.min(N - 1, Math.ceil(Math.max(x0, x1, x2)));
      const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
      const maxY = Math.min(N - 1, Math.ceil(Math.max(y0, y1, y2)));
      if (minX > maxX || minY > maxY) continue;
      // Normal de la cara (si el modelo no trae normales)
      let fnx = 0;
      let fny = 0;
      let fnz = 0;
      if (!b.normals) {
        const p = b.positions;
        const ax = p[i1 * 3] - p[i0 * 3];
        const ay = p[i1 * 3 + 1] - p[i0 * 3 + 1];
        const az2 = p[i1 * 3 + 2] - p[i0 * 3 + 2];
        const bx = p[i2 * 3] - p[i0 * 3];
        const by = p[i2 * 3 + 1] - p[i0 * 3 + 1];
        const bz = p[i2 * 3 + 2] - p[i0 * 3 + 2];
        [fnx, fny, fnz] = normalize3([ay * bz - az2 * by, az2 * bx - ax * bz, ax * by - ay * bx]);
      }
      const inv = 1 / area;
      for (let py = minY; py <= maxY; py++) {
        const sy = py + 0.5;
        for (let px = minX; px <= maxX; px++) {
          const sx = px + 0.5;
          const e0 = ((x1 - sx) * (y2 - sy) - (x2 - sx) * (y1 - sy)) * inv;
          const e1 = ((x2 - sx) * (y0 - sy) - (x0 - sx) * (y2 - sy)) * inv;
          const e2 = 1 - e0 - e1;
          if (e0 < 0 || e1 < 0 || e2 < 0) continue;
          const pixel = py * N + px;
          const invW = e0 * w0 + e1 * w1 + e2 * w2;
          if (invW <= depthBuffer[pixel]) continue;
          // Pesos con corrección de perspectiva
          const b0 = (e0 * w0) / invW;
          const b1 = (e1 * w1) / invW;
          const b2 = (e2 * w2) / invW;

          let r = mat.base[0];
          let g = mat.base[1];
          let bl = mat.base[2];
          let alpha = mat.base[3];
          if (mat.baseTex) {
            const uv = b.uvs[mat.baseTex.texCoord];
            if (uv) {
              sample(mat.baseTex, uv[i0 * 2] * b0 + uv[i1 * 2] * b1 + uv[i2 * 2] * b2, uv[i0 * 2 + 1] * b0 + uv[i1 * 2 + 1] * b1 + uv[i2 * 2 + 1] * b2, texel);
              r *= texel[0];
              g *= texel[1];
              bl *= texel[2];
              alpha *= texel[3];
            }
          }
          if (b.colors) {
            const c = b.colors;
            r *= c[i0 * 4] * b0 + c[i1 * 4] * b1 + c[i2 * 4] * b2;
            g *= c[i0 * 4 + 1] * b0 + c[i1 * 4 + 1] * b1 + c[i2 * 4 + 1] * b2;
            bl *= c[i0 * 4 + 2] * b0 + c[i1 * 4 + 2] * b1 + c[i2 * 4 + 2] * b2;
          }
          if (mat.alphaMode === "MASK" && alpha < mat.alphaCutoff) continue;
          if (blend && alpha < 0.02) continue;

          let nx = fnx;
          let ny = fny;
          let nz = fnz;
          if (b.normals) {
            const n = b.normals;
            nx = n[i0 * 3] * b0 + n[i1 * 3] * b1 + n[i2 * 3] * b2;
            ny = n[i0 * 3 + 1] * b0 + n[i1 * 3 + 1] * b1 + n[i2 * 3 + 1] * b2;
            nz = n[i0 * 3 + 2] * b0 + n[i1 * 3 + 2] * b1 + n[i2 * 3 + 2] * b2;
            const len = Math.hypot(nx, ny, nz) || 1;
            nx /= len;
            ny /= len;
            nz /= len;
          }
          // La cara que se ve siempre mira a la cámara (modelos con caras de un solo lado o invertidas)
          if (nx * toCamera[0] + ny * toCamera[1] + nz * toCamera[2] < 0) {
            nx = -nx;
            ny = -ny;
            nz = -nz;
          }
          let light = AMBIENT;
          let specular = 0;
          const shininess = 2 + (1 - mat.roughness) ** 2 * 80;
          for (const [l, power] of lights) {
            const ndl = nx * l[0] + ny * l[1] + nz * l[2];
            if (ndl <= 0) continue;
            light += ndl * power;
            const hx = l[0] + toCamera[0];
            const hy = l[1] + toCamera[1];
            const hz = l[2] + toCamera[2];
            const hl = Math.hypot(hx, hy, hz) || 1;
            const ndh = Math.max(0, (nx * hx + ny * hy + nz * hz) / hl);
            specular += ndh ** shininess * power * (0.04 + 0.5 * mat.metallic) * (1 - mat.roughness * 0.7);
          }
          // Los metales reflejan su entorno: sin entorno, se oscurecen un poco
          const diffuse = light * (1 - 0.45 * mat.metallic);
          let er = mat.emissive[0];
          let eg = mat.emissive[1];
          let eb = mat.emissive[2];
          if (mat.emissiveTex && (er || eg || eb)) {
            const uv = b.uvs[mat.emissiveTex.texCoord];
            if (uv) {
              sample(mat.emissiveTex, uv[i0 * 2] * b0 + uv[i1 * 2] * b1 + uv[i2 * 2] * b2, uv[i0 * 2 + 1] * b0 + uv[i1 * 2 + 1] * b1 + uv[i2 * 2 + 1] * b2, texel);
              er *= texel[0];
              eg *= texel[1];
              eb *= texel[2];
            }
          }
          const out = pixel * 3;
          const fr = r * diffuse + specular + er;
          const fg = g * diffuse + specular + eg;
          const fb = bl * diffuse + specular + eb;
          if (blend) {
            const a = Math.min(1, Math.max(0, alpha));
            color[out] = color[out] * (1 - a) + fr * a;
            color[out + 1] = color[out + 1] * (1 - a) + fg * a;
            color[out + 2] = color[out + 2] * (1 - a) + fb * a;
          } else {
            color[out] = fr;
            color[out + 1] = fg;
            color[out + 2] = fb;
            depthBuffer[pixel] = invW;
          }
        }
      }
    }
  };
  // Primero lo opaco; después lo transparente (cristales) sin escribir profundidad
  batches.forEach((b, i) => b.material.alphaMode !== "BLEND" && drawBatch(b, projected[i], false));
  batches.forEach((b, i) => b.material.alphaMode === "BLEND" && drawBatch(b, projected[i], true));

  const big = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    big[i * 4] = linearToSrgb8(color[i * 3]);
    big[i * 4 + 1] = linearToSrgb8(color[i * 3 + 1]);
    big[i * 4 + 2] = linearToSrgb8(color[i * 3 + 2]);
    big[i * 4 + 3] = 255;
  }
  const { data } = await sharp(big, { raw: { width: N, height: N, channels: 4 } })
    .resize(size, size, { kernel: "lanczos3" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength), width: size, height: size };
}

/** Miniatura en WebP. */
export async function renderThumbnail(document: Document, options: RenderOptions = {}): Promise<Uint8Array> {
  const { data, width, height } = await renderRGBA(document, options);
  const webp = await sharp(data, { raw: { width, height, channels: 4 } }).webp({ quality: 86 }).toBuffer();
  return new Uint8Array(webp);
}
