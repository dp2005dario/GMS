// Edificio del estudio en 3D (pantalla 9). Una planta por zona de la matriz de permisos, de arriba abajo, cada una con
// su color de departamento en los neones; dentro, mesas con pantallas de su trabajo y las personas de ese departamento
// sentadas con su foto. Simulador: en su color = la abre · apagada hacia el gris = solo la ve · gris = cerrada.
// Simulacro (bloque 6.5): coral = alcanzable. Todo procedural (sin modelos que descargar) y con mallas instanciadas:
// unas 60 llamadas de dibujo para todo el edificio.

import * as THREE from "three";

import { canvasTexture, type Engine } from "./engine";

export type FloorState = "open" | "read" | "closed" | "reachable";
export type FloorPerson = { id: string; name: string; photo: string | null; color: string; presence: string | null };
export type FloorInfo = { key: string; label: string };

const W = 12;
const D = 8;
const H = 2.5;
const SLAB = 0.28;
const BASE_Y = 0.6;

/** Color de cada departamento (decorativo; los estados se leen por el brillo y el gris, y el coral es del simulacro) */
export const DEPARTMENT_COLOR: Record<string, number> = {
  produccion: 0xa66bff,
  liveops: 0xff5fa2,
  programacion: 0x3ee08f,
  arte: 0x4f9dff,
  qa: 0xd16bff,
};
const FALLBACK = [0x8b7bff, 0xc77dff, 0x6f8cff, 0xa98bff];
const GRAY = 0x5b6274;
const CLOSED = 0x2c303b;
const CORAL = 0xff7a59;
const PRESENCE_RING: Record<string, string> = { available: "#5CC8FF", busy: "#F2DA8B", away: "#A7AFBF" };

/** Generador determinista (la ciudad de fondo sale igual siempre) */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function lockIcon(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, open: boolean, color: string) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = s * 0.12;
  ctx.beginPath();
  const bodyY = y + s * 0.45;
  if (open) ctx.arc(x + s * 0.5, y + s * 0.3, s * 0.25, Math.PI, Math.PI * 1.9);
  else ctx.arc(x + s * 0.5, y + s * 0.32, s * 0.25, Math.PI, 0);
  ctx.stroke();
  if (!open) {
    ctx.beginPath();
    ctx.moveTo(x + s * 0.25, y + s * 0.32);
    ctx.lineTo(x + s * 0.25, bodyY);
    ctx.moveTo(x + s * 0.75, y + s * 0.32);
    ctx.lineTo(x + s * 0.75, bodyY);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.roundRect(x + s * 0.12, bodyY, s * 0.76, s * 0.52, s * 0.1);
  ctx.fill();
}

function labelTexture(label: string, color: string, open: boolean) {
  return canvasTexture(512, 128, (ctx) => {
    ctx.fillStyle = "rgba(10,12,20,0.82)";
    ctx.strokeStyle = color;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 116, 26);
    ctx.fill();
    ctx.stroke();
    lockIcon(ctx, 34, 26, 72, open, color);
    ctx.fillStyle = "#ECEEF3";
    ctx.font = "600 52px Inter, system-ui, sans-serif";
    ctx.textBaseline = "middle";
    ctx.fillText(label, 128, 66);
  });
}

function signTexture(studio: string) {
  return canvasTexture(1024, 384, (ctx) => {
    const g = ctx.createLinearGradient(0, 0, 1024, 384);
    g.addColorStop(0, "#151a33");
    g.addColorStop(1, "#1d1540");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1024, 384);
    ctx.strokeStyle = "#8B7BFF";
    ctx.lineWidth = 10;
    ctx.strokeRect(8, 8, 1008, 368);
    ctx.textAlign = "center";
    ctx.fillStyle = "#ECEEF3";
    ctx.font = "800 170px Inter, system-ui, sans-serif";
    ctx.shadowColor = "#8B7BFF";
    ctx.shadowBlur = 30;
    ctx.fillText("GMS", 512, 200);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#C3C9D6";
    ctx.font = "500 64px Inter, system-ui, sans-serif";
    ctx.fillText(studio, 512, 310);
  });
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
}

/** Retrato redondo con el anillo de la disponibilidad que la persona comparte (sin anillo si no la comparte). */
function portrait(person: FloorPerson, onReady: () => void): THREE.CanvasTexture {
  const draw = (ctx: CanvasRenderingContext2D, img: HTMLImageElement | null) => {
    ctx.clearRect(0, 0, 128, 128);
    ctx.save();
    ctx.beginPath();
    ctx.arc(64, 64, 54, 0, Math.PI * 2);
    ctx.clip();
    if (img) ctx.drawImage(img, 10, 10, 108, 108);
    else {
      ctx.fillStyle = person.color;
      ctx.fillRect(0, 0, 128, 128);
      ctx.fillStyle = "#0A0C11";
      ctx.font = "700 48px Inter, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(initials(person.name), 64, 68);
    }
    ctx.restore();
    const ring = person.presence ? PRESENCE_RING[person.presence] : null;
    ctx.lineWidth = 7;
    ctx.strokeStyle = ring ?? "rgba(236,238,243,0.35)";
    ctx.beginPath();
    ctx.arc(64, 64, 57, 0, Math.PI * 2);
    ctx.stroke();
  };
  const texture = canvasTexture(128, 128, (ctx) => draw(ctx, null));
  if (person.photo) {
    const img = new Image();
    img.onload = () => {
      draw((texture.image as HTMLCanvasElement).getContext("2d")!, img);
      texture.needsUpdate = true;
      onReady();
    };
    img.src = person.photo;
  }
  return texture;
}


/** Lo que se ve en las pantallas de cada departamento (una textura por planta, compartida por sus monitores). */
function screenTexture(zone: string, color: number) {
  const hex = `#${new THREE.Color(color).getHexString()}`;
  return canvasTexture(128, 80, (ctx) => {
    ctx.fillStyle = "#0d1020";
    ctx.fillRect(0, 0, 128, 80);
    ctx.fillStyle = "#1a1f38";
    ctx.fillRect(0, 0, 128, 9);
    const r = rng(zone.length * 97 + zone.charCodeAt(0));
    if (zone === "programacion") {
      for (let y = 14; y < 76; y += 6) {
        let x = 6 + Math.floor(r() * 3) * 8;
        while (x < 110 && r() > 0.2) {
          const w = 6 + r() * 22;
          ctx.fillStyle = r() > 0.6 ? hex : r() > 0.5 ? "#c3c9d6" : "#8b7bff";
          ctx.fillRect(x, y, w, 3);
          x += w + 4;
        }
      }
    } else if (zone === "arte") {
      ctx.fillStyle = "#151a30";
      ctx.fillRect(0, 9, 90, 71);
      ctx.fillStyle = hex;
      ctx.beginPath();
      ctx.arc(45, 34, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(33, 47, 24, 22);
      ["#ff5fa2", "#ffc857", "#3ee08f", "#4f9dff", "#c77dff"].forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.fillRect(98, 14 + i * 12, 22, 8);
      });
    } else if (zone === "qa") {
      for (let i = 0; i < 6; i++) {
        ctx.fillStyle = i % 3 === 0 ? "#ff7a59" : hex;
        ctx.fillRect(6, 14 + i * 10, 6, 6);
        ctx.fillStyle = "#c3c9d6";
        ctx.fillRect(16, 15 + i * 10, 40 + r() * 60, 4);
      }
    } else if (zone === "liveops") {
      ctx.strokeStyle = hex;
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let x = 0; x <= 128; x += 8) ctx.lineTo(x, 50 - Math.sin(x / 14) * 14 - r() * 10);
      ctx.stroke();
      ctx.fillStyle = "#c3c9d6";
      ctx.fillRect(6, 66, 50, 6);
    } else {
      for (let i = 0; i < 7; i++) {
        const h = 10 + r() * 50;
        ctx.fillStyle = i % 2 ? hex : "#8b7bff";
        ctx.fillRect(8 + i * 16, 74 - h, 10, h);
      }
    }
  });
}

type Floor = {
  key: string;
  label: string;
  color: number;
  base: number;
  glass: THREE.Mesh;
  glassMat: THREE.MeshPhysicalMaterial;
  neon: THREE.MeshBasicMaterial;
  ceiling: THREE.MeshBasicMaterial;
  screens: THREE.MeshBasicMaterial;
  inner: THREE.MeshStandardMaterial[];
  lamp: THREE.PointLight;
  plaque: THREE.Mesh;
  people: THREE.Group;
};

export type Building = {
  setFloors: (states: Record<string, FloorState> | null) => void;
  setPeople: (byFloor: Record<string, FloorPerson[]>) => void;
  select: (key: string | null) => void;
  onPick: (fn: (key: string | null) => void) => void;
  dispose: () => void;
};

/** Acumula posiciones de piezas repetidas y las dibuja con una sola malla instanciada. */
class Batch {
  readonly items: { m: THREE.Matrix4; c?: THREE.Color }[] = [];
  constructor(
    private geo: THREE.BufferGeometry,
    private mat: THREE.Material,
  ) {}
  add(x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, ry = 0, color?: number) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)),
      new THREE.Vector3(sx, sy, sz),
    );
    this.items.push({ m, c: color === undefined ? undefined : new THREE.Color(color) });
  }
  build(parent: THREE.Object3D) {
    if (!this.items.length) return null;
    const mesh = new THREE.InstancedMesh(this.geo, this.mat, this.items.length);
    this.items.forEach((it, i) => {
      mesh.setMatrixAt(i, it.m);
      if (it.c) mesh.setColorAt(i, it.c);
    });
    parent.add(mesh);
    return mesh;
  }
}

const DESK_COLS = 4;
const DESK_ROWS = [1.1, -1.7];
const deskX = (c: number) => -W / 2 + 1.9 + c * ((W - 4.4) / (DESK_COLS - 1));

export function createBuilding(engine: Engine, floorsInfo: FloorInfo[], studio: string): Building {
  const { scene } = engine;
  scene.fog = new THREE.Fog(0x07080d, 55, 140);
  scene.add(new THREE.HemisphereLight(0x9aa6ff, 0x0a0c11, 1.0));
  const sun = new THREE.DirectionalLight(0xdcd6ff, 1.0);
  sun.position.set(12, 24, 16);
  scene.add(sun);
  const fill = new THREE.PointLight(0x8b7bff, 80, 70);
  fill.position.set(-14, 10, 12);
  scene.add(fill);

  const root = new THREE.Group();
  scene.add(root);
  const random = rng(2026);
  const box = new THREE.BoxGeometry(1, 1, 1);

  // Piezas compartidas por todo el edificio
  const deskMat = new THREE.MeshStandardMaterial({ color: 0x2b3048, roughness: 0.45, metalness: 0.2 });
  const chairMat = new THREE.MeshStandardMaterial({ color: 0x1c2033, roughness: 0.6 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x10131f, roughness: 0.4 });
  const potMat = new THREE.MeshStandardMaterial({ color: 0x2a2e42, roughness: 0.7 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, flatShading: true });
  const desks = new Batch(box, deskMat);
  const chairs = new Batch(box, chairMat);
  const frames = new Batch(box, frameMat);
  const pots = new Batch(new THREE.CylinderGeometry(0.5, 0.4, 1, 10), potMat);
  const leaves = new Batch(new THREE.IcosahedronGeometry(0.5, 0), leafMat);
  const GREENS = [0x2f8f63, 0x3aa874, 0x267a55, 0x4cbf86];
  const plant = (x: number, y: number, z: number, s = 1) => {
    pots.add(x, y + 0.18 * s, z, 0.42 * s, 0.36 * s, 0.42 * s);
    leaves.add(x, y + 0.6 * s, z, 0.9 * s, 1.1 * s, 0.9 * s, random() * 3, GREENS[Math.floor(random() * GREENS.length)]);
    leaves.add(x + 0.12 * s, y + 0.95 * s, z - 0.05 * s, 0.6 * s, 0.7 * s, 0.6 * s, random() * 3, GREENS[Math.floor(random() * GREENS.length)]);
  };

  // Suelo, acera con neón, árboles y ciudad de fondo
  const ground = new THREE.Mesh(new THREE.CircleGeometry(140, 48), new THREE.MeshStandardMaterial({ color: 0x07080d, roughness: 0.95 }));
  ground.rotation.x = -Math.PI / 2;
  root.add(ground);
  const grid = new THREE.GridHelper(80, 40, 0x1b1f33, 0x11131f);
  grid.position.y = 0.01;
  root.add(grid);
  const plinth = new THREE.Mesh(
    new THREE.BoxGeometry(W + 3, BASE_Y, D + 3),
    new THREE.MeshStandardMaterial({ color: 0x12141f, roughness: 0.6, metalness: 0.4 }),
  );
  plinth.position.y = BASE_Y / 2;
  root.add(plinth);
  const curbs = new Batch(box, new THREE.MeshBasicMaterial({ color: 0x6a58f0 }));
  curbs.add(0, BASE_Y + 0.01, (D + 3) / 2, W + 3.1, 0.06, 0.08);
  curbs.add(0, BASE_Y + 0.01, -(D + 3) / 2, W + 3.1, 0.06, 0.08);
  curbs.add((W + 3) / 2, BASE_Y + 0.01, 0, 0.08, 0.06, D + 3.1);
  curbs.add(-(W + 3) / 2, BASE_Y + 0.01, 0, 0.08, 0.06, D + 3.1);
  curbs.build(root);
  for (const [x, z] of [
    [-W / 2 - 0.9, D / 2 + 0.9],
    [W / 2 - 1.5, D / 2 + 1.0],
    [-W / 2 - 0.9, -D / 2 - 0.4],
    [2, D / 2 + 1.1],
    [-3, D / 2 + 1.1],
  ])
    plant(x, BASE_Y, z, 1.5);

  const city = new Batch(box, new THREE.MeshStandardMaterial({ color: 0x10131d, emissive: 0x1a1640, emissiveIntensity: 0.6, roughness: 0.8 }));
  for (let i = 0; i < 260; i++) {
    const a = random() * Math.PI * 2;
    const r = 48 + random() * 70;
    const h = 3 + random() * (r < 70 ? 12 : 30);
    const w = 2 + random() * 4;
    city.add(Math.cos(a) * r, h / 2, Math.sin(a) * r - 10, w, h, w);
  }
  city.build(root);
  const windows = new Batch(new THREE.PlaneGeometry(0.4, 0.25), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  for (let i = 0; i < 600; i++) {
    const a = random() * Math.PI * 2;
    const r = 50 + random() * 65;
    windows.add(Math.cos(a) * r, 1 + random() * 14, Math.sin(a) * r - 10, 1, 1, 1, -a + Math.PI / 2, random() > 0.7 ? 0x5cc8ff : random() > 0.5 ? 0xc77dff : 0x3a3f66);
  }
  windows.build(root);

  // Plantas del edificio (la primera de la lista arriba)
  const n = floorsInfo.length;
  const plaqueCache = new Map<string, THREE.CanvasTexture>();
  const plaqueTexture = (label: string, color: number, open: boolean) => {
    const hex = `#${new THREE.Color(color).getHexString()}`;
    const k = `${label}|${hex}|${open}`;
    let t = plaqueCache.get(k);
    if (!t) {
      t = labelTexture(label, hex, open);
      plaqueCache.set(k, t);
    }
    return t;
  };
  const screenGeo = new THREE.PlaneGeometry(0.62, 0.38);

  const floors: Floor[] = floorsInfo.map((info, i) => {
    const level = n - 1 - i;
    const base = BASE_Y + level * (H + SLAB);
    const color = DEPARTMENT_COLOR[info.key] ?? FALLBACK[i % FALLBACK.length];
    const group = new THREE.Group();
    group.position.y = base;
    root.add(group);

    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(W + 0.9, SLAB, D + 0.9),
      new THREE.MeshStandardMaterial({ color: 0x191c2a, roughness: 0.5, metalness: 0.5 }),
    );
    slab.position.y = SLAB / 2;
    group.add(slab);

    // Neones de la planta: canto del forjado, techo y montantes de la fachada, todo en una malla
    const neon = new THREE.MeshBasicMaterial({ color });
    const strips = new Batch(box, neon);
    const edgeZ = D / 2 + 0.46;
    const edgeX = W / 2 + 0.46;
    for (const y of [SLAB * 0.55, SLAB + H - 0.04]) {
      strips.add(0, y, edgeZ, W + 0.95, 0.07, 0.07);
      strips.add(edgeX, y, 0, 0.07, 0.07, D + 0.95);
    }
    for (let k = 0; k <= 6; k++) strips.add(-W / 2 + (k * W) / 6, SLAB + H / 2, D / 2, 0.05, H - 0.1, 0.05);
    for (let k = 1; k <= 4; k++) strips.add(W / 2, SLAB + H / 2, D / 2 - (k * D) / 4, 0.05, H - 0.1, 0.05);
    strips.build(group);

    // Interior: suelo, paredes del fondo, luces del techo y una lámpara de su color
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x20253d, emissive: color, emissiveIntensity: 0.14, roughness: 0.55 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.1, D - 0.1), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = SLAB + 0.01;
    group.add(floor);
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1d2140, emissive: color, emissiveIntensity: 0.26, roughness: 0.7 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wallMat);
    back.position.set(0, SLAB + H / 2, -D / 2 + 0.02);
    const side = new THREE.Mesh(new THREE.PlaneGeometry(D, H), wallMat);
    side.rotation.y = Math.PI / 2;
    side.position.set(-W / 2 + 0.02, SLAB + H / 2, 0);
    group.add(back, side);
    const ceiling = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const panels = new Batch(box, ceiling);
    for (let k = 0; k < 3; k++) panels.add(0.4, SLAB + H - 0.05, -D / 2 + 1.5 + k * 2.5, W * 0.72, 0.04, 0.22);
    panels.build(group);
    const lamp = new THREE.PointLight(color, 40, 13, 1.3);
    lamp.position.set(1, SLAB + H - 0.5, 0.8);
    group.add(lamp);

    // Puestos: mesa, patas, silla y monitor con el trabajo del departamento
    const screens = new THREE.MeshBasicMaterial({ map: screenTexture(info.key, color) });
    const monitors = new Batch(screenGeo, screens);
    for (let c = 0; c < DESK_COLS; c++) {
      for (const z of DESK_ROWS) {
        const x = deskX(c);
        const y = base + SLAB;
        desks.add(x, y + 0.74, z, 1.5, 0.07, 0.75);
        desks.add(x - 0.66, y + 0.37, z, 0.06, 0.72, 0.65);
        desks.add(x + 0.66, y + 0.37, z, 0.06, 0.72, 0.65);
        chairs.add(x, y + 0.45, z + 0.62, 0.48, 0.08, 0.46);
        chairs.add(x, y + 0.75, z + 0.86, 0.48, 0.55, 0.07);
        chairs.add(x, y + 0.22, z + 0.62, 0.06, 0.44, 0.06);
        for (const dx of [-0.36, 0.36]) {
          frames.add(x + dx, y + 1.06, z - 0.21, 0.68, 0.44, 0.04);
          frames.add(x + dx, y + 0.86, z - 0.2, 0.05, 0.22, 0.05);
          monitors.add(x + dx, SLAB + 1.06, z - 0.185, 1, 1, 1);
        }
      }
    }
    monitors.build(group);
    // Plantas de interior y jardinera en el balcón
    plant(-W / 2 + 0.55, base + SLAB, -D / 2 + 0.55, 1.1);
    plant(W / 2 - 0.55, base + SLAB, -D / 2 + 0.55, 0.9);
    plant(-W / 2 + 0.55, base + SLAB, D / 2 - 0.6, 0.8);
    for (const x of [-W / 2 + 0.3, W / 2 - 0.4]) plant(x, base + SLAB, D / 2 + 0.25, 0.42);
    plant(W / 2 + 0.25, base + SLAB, -0.5 - (i % 3), 0.42);

    // Cristal: lo que se pulsa para elegir la planta
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x1a2040,
      transparent: true,
      opacity: 0.1,
      roughness: 0.08,
      metalness: 0.1,
      emissive: color,
      emissiveIntensity: 0.05,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const glass = new THREE.Mesh(new THREE.BoxGeometry(W, H - 0.05, D), glassMat);
    glass.renderOrder = 2;
    glass.position.y = SLAB + H / 2;
    glass.userData.zone = info.key;
    group.add(glass);

    // Cartel de la planta, con candado, en la fachada
    const plaque = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 1.25),
      new THREE.MeshBasicMaterial({ map: plaqueTexture(info.label, color, true), transparent: true }),
    );
    plaque.position.set(0.6, SLAB + H - 0.78, D / 2 + 0.1);
    plaque.renderOrder = 5;
    group.add(plaque);

    const people = new THREE.Group();
    group.add(people);
    return {
      key: info.key,
      label: info.label,
      color,
      base,
      glass,
      glassMat,
      neon,
      ceiling,
      screens,
      inner: [wallMat, floorMat],
      lamp,
      plaque,
      people,
    };
  });

  // Azotea: cartel del estudio con su marco de neón, antenas, parabólica, máquinas y jardineras
  const topY = BASE_Y + n * (H + SLAB);
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(W + 0.9, SLAB, D + 0.9),
    new THREE.MeshStandardMaterial({ color: 0x191c2a, roughness: 0.5, metalness: 0.5 }),
  );
  roof.position.y = topY + SLAB / 2;
  root.add(roof);
  const roofTop = topY + SLAB;
  const roofNeon = new Batch(box, new THREE.MeshBasicMaterial({ color: 0x8b7bff }));
  roofNeon.add(0, roofTop + 0.32, D / 2 + 0.4, W + 0.9, 0.06, 0.06);
  roofNeon.add(W / 2 + 0.4, roofTop + 0.32, 0, 0.06, 0.06, D + 0.9);
  // Marco del cartel
  const SX = -1.2;
  const SZ = 1.4;
  const SY = roofTop + 2.05;
  roofNeon.add(SX, SY + 1.18, SZ + 0.18, 6.4, 0.07, 0.07);
  roofNeon.add(SX, SY - 1.18, SZ + 0.18, 6.4, 0.07, 0.07);
  roofNeon.add(SX - 3.18, SY, SZ + 0.18, 0.07, 2.4, 0.07);
  roofNeon.add(SX + 3.18, SY, SZ + 0.18, 0.07, 2.4, 0.07);
  roofNeon.build(root);
  const metal = new THREE.MeshStandardMaterial({ color: 0x3a3f55, metalness: 0.6, roughness: 0.4 });
  const parts = new Batch(box, metal);
  parts.add(0, roofTop + 0.16, D / 2 + 0.4, W + 0.9, 0.32, 0.05); // antepecho
  parts.add(W / 2 + 0.4, roofTop + 0.16, 0, 0.05, 0.32, D + 0.9);
  parts.add(SX - 2.2, roofTop + 0.5, SZ, 0.12, 1.0, 0.12); // patas del cartel
  parts.add(SX + 2.2, roofTop + 0.5, SZ, 0.12, 1.0, 0.12);
  // Máquinas de aire
  for (const [x, z] of [
    [3.8, 2.4],
    [4.9, 2.4],
    [-4.6, -2.6],
  ]) {
    parts.add(x, roofTop + 0.35, z, 0.9, 0.7, 0.9);
  }
  // Torre de antenas en celosía
  const TX = 2.6;
  const TZ = -1.6;
  for (const [dx, dz] of [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ])
    parts.add(TX + dx, roofTop + 2.2, TZ + dz, 0.05, 4.4, 0.05);
  for (let k = 0; k < 7; k++) {
    const y = roofTop + 0.4 + k * 0.62;
    parts.add(TX, y, TZ - 0.25, 0.5, 0.03, 0.03);
    parts.add(TX, y, TZ + 0.25, 0.5, 0.03, 0.03);
    parts.add(TX - 0.25, y, TZ, 0.03, 0.03, 0.5);
    parts.add(TX + 0.25, y, TZ, 0.03, 0.03, 0.5);
  }
  parts.add(TX, roofTop + 5.4, TZ, 0.04, 2.0, 0.04);
  parts.add(-4.6, roofTop + 1.6, -2.6, 0.04, 2.6, 0.04); // antena pequeña sobre la máquina
  parts.build(root);
  const sign = new THREE.Mesh(new THREE.BoxGeometry(6.2, 2.25, 0.3), [
    frameMat,
    frameMat,
    frameMat,
    frameMat,
    new THREE.MeshBasicMaterial({ map: signTexture(studio) }),
    frameMat,
  ]);
  sign.position.set(SX, SY, SZ);
  root.add(sign);
  const grilles = new Batch(new THREE.CylinderGeometry(0.3, 0.3, 0.04, 16), new THREE.MeshBasicMaterial({ color: 0x5b6274 }));
  grilles.add(3.8, roofTop + 0.72, 2.4);
  grilles.add(4.9, roofTop + 0.72, 2.4);
  grilles.add(-4.6, roofTop + 0.72, -2.6);
  grilles.build(root);
  const beacons = [roofTop + 6.45, roofTop + 2.95].map((y, k) => {
    const b = new THREE.Mesh(new THREE.SphereGeometry(k ? 0.09 : 0.14, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff5fa2 }));
    b.position.set(k ? -4.6 : TX, y, k ? -2.6 : TZ);
    root.add(b);
    return b;
  });
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(1.0, 24, 10, 0, Math.PI * 2, 0, Math.PI / 3),
    new THREE.MeshStandardMaterial({ color: 0xb8bfd8, metalness: 0.5, roughness: 0.3, side: THREE.DoubleSide }),
  );
  dish.position.set(4.6, roofTop + 1.5, -2.3);
  dish.rotation.set(-1.0, 0.7, 0);
  root.add(dish);
  const dishArm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.3, 6), metal);
  dishArm.position.set(4.6, roofTop + 0.65, -2.3);
  root.add(dishArm);
  const feed = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 6), new THREE.MeshBasicMaterial({ color: 0x5cc8ff }));
  feed.position.set(5.05, roofTop + 2.0, -1.75);
  root.add(feed);
  for (const [x, z, s] of [
    [-W / 2 + 0.5, D / 2 - 0.2, 1.2],
    [-W / 2 + 1.4, D / 2 - 0.1, 0.9],
    [W / 2 - 0.6, D / 2 - 0.3, 1.1],
    [W / 2 - 0.5, -D / 2 + 0.6, 1.0],
    [-1.5, -D / 2 + 0.6, 1.0],
    [0.4, D / 2 - 0.2, 0.8],
  ])
    plant(x, roofTop, z, s);

  // Ascensor: hueco de cristal en el costado y cabina que viaja a la planta elegida
  const shaftH = topY - BASE_Y;
  const shaft = new THREE.Mesh(
    new THREE.BoxGeometry(1.3, shaftH, 1.3),
    new THREE.MeshPhysicalMaterial({ color: 0x1a2040, transparent: true, opacity: 0.18, depthWrite: false }),
  );
  shaft.position.set(W / 2 + 1.2, BASE_Y + shaftH / 2, D / 2 - 1.2);
  root.add(shaft);
  const cabinMat = new THREE.MeshBasicMaterial({ color: 0x8b7bff });
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.1, H * 0.8, 1.1), [
    cabinMat,
    cabinMat,
    new THREE.MeshStandardMaterial({ color: 0x232842 }),
    new THREE.MeshStandardMaterial({ color: 0x232842 }),
    new THREE.MeshStandardMaterial({ color: 0x2a2f4d, emissive: 0x6a58f0, emissiveIntensity: 0.35 }),
    new THREE.MeshStandardMaterial({ color: 0x232842 }),
  ]);
  cabin.position.set(shaft.position.x, BASE_Y + SLAB + H * 0.4, shaft.position.z);
  root.add(cabin);
  let cabinTarget = cabin.position.y;

  // Todas las piezas repetidas, en una llamada de dibujo por tipo
  for (const b of [desks, chairs, frames, pots, leaves]) b.build(root);

  let states: Record<string, FloorState> | null = null;
  let selected: string | null = null;
  const pickFns: ((key: string | null) => void)[] = [];

  function paint() {
    for (const f of floors) {
      const state = states?.[f.key];
      const isSel = f.key === selected;
      const color = new THREE.Color(
        state === "reachable" ? CORAL : state === "closed" ? CLOSED : state === "read" ? GRAY : f.color,
      );
      if (state === "read") color.lerp(new THREE.Color(f.color), 0.08);
      const lit = state !== "closed" && state !== "read";
      f.neon.color.copy(color).multiplyScalar(isSel ? 1.5 : lit ? 1 : 0.8);
      f.glassMat.emissive.copy(color);
      f.glassMat.emissiveIntensity = isSel ? 0.1 : lit ? 0.035 : 0.02;
      f.lamp.color.copy(color);
      f.lamp.intensity = state === "closed" ? 3 : state === "read" ? 10 : isSel ? 70 : 40;
      for (const m of f.inner) {
        m.emissive.copy(color);
        m.emissiveIntensity = state === "closed" ? 0.04 : state === "read" ? 0.09 : 0.26;
      }
      f.ceiling.color.set(state === "closed" ? 0x2a2e3a : state === "read" ? 0x6b7080 : 0xf2eeff);
      f.screens.color.set(state === "closed" ? 0x2f333e : state === "read" ? 0x70747f : state === "reachable" ? 0xffc2b2 : 0xffffff);
      const mat = f.plaque.material as THREE.MeshBasicMaterial;
      mat.map = plaqueTexture(f.label, color.getHex(), state ? state === "open" || state === "reachable" : true);
      mat.needsUpdate = true;
      f.people.traverse((o) => {
        const sprite = o as THREE.Sprite;
        if (sprite.isSprite) (sprite.material as THREE.SpriteMaterial).opacity = lit ? 1 : 0.45;
      });
    }
    engine.invalidate();
  }

  // Personas sentadas en sus puestos (primero la fila de delante, la que se ve), con su foto encima
  const bodyGeo = new THREE.CapsuleGeometry(0.17, 0.3, 4, 10);
  const headGeo = new THREE.SphereGeometry(0.14, 14, 10);
  const skin = new THREE.MeshStandardMaterial({ color: 0xe6d3c3, roughness: 0.8 });

  function setPeople(byFloor: Record<string, FloorPerson[]>) {
    for (const f of floors) {
      for (const child of [...f.people.children]) {
        f.people.remove(child);
        child.traverse((o) => {
          const s = o as THREE.Sprite | THREE.Mesh;
          if ((s as THREE.Sprite).isSprite) (s.material as THREE.SpriteMaterial).map?.dispose();
          if (s.material !== skin) (s.material as THREE.Material | undefined)?.dispose();
        });
      }
      const list = byFloor[f.key] ?? [];
      list.slice(0, DESK_COLS * DESK_ROWS.length).forEach((p, i) => {
        const x = deskX(i % DESK_COLS);
        const z = DESK_ROWS[Math.floor(i / DESK_COLS)];
        const g = new THREE.Group();
        g.position.set(x, SLAB, z + 0.6);
        const body = new THREE.Mesh(bodyGeo, new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.7 }));
        body.position.y = 0.78;
        const head = new THREE.Mesh(headGeo, skin);
        head.position.set(0, 1.18, -0.04);
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: portrait(p, () => engine.invalidate()), transparent: true, depthTest: false }),
        );
        sprite.scale.set(0.7, 0.7, 1);
        sprite.position.y = 1.78;
        sprite.renderOrder = 10;
        g.add(body, head, sprite);
        g.userData.zone = f.key;
        f.people.add(g);
      });
    }
    paint();
  }

  function select(k: string | null) {
    selected = k;
    const f = floors.find((x) => x.key === k);
    cabinTarget = (f ? f.base : BASE_Y) + SLAB + H * 0.4;
    if (f) {
      const y = f.base + H / 2;
      engine.flyTo(new THREE.Vector3(22, y + 9, 22), new THREE.Vector3(2, y, -2));
    } else {
      engine.flyTo(new THREE.Vector3(...BUILDING_VIEW.position), new THREE.Vector3(...BUILDING_VIEW.target));
    }
    paint();
  }

  // Lo único que se anima solo: la cabina del ascensor y las balizas de las antenas (no con movimiento reducido)
  const offFrame = engine.onFrame((t, dt) => {
    let moving = false;
    const dy = cabinTarget - cabin.position.y;
    if (Math.abs(dy) > 0.005) {
      cabin.position.y += engine.reducedMotion ? dy : dy * Math.min(1, dt * 4);
      moving = true;
    }
    if (!engine.reducedMotion) {
      beacons.forEach((b, k) => (b.material as THREE.MeshBasicMaterial).color.setHSL(0.92, 1, 0.45 + Math.sin(t * 2.2 + k * 1.7) * 0.18));
    }
    return moving;
  });

  // Elegir planta con el ratón (un clic sin arrastrar)
  const dom = engine.renderer.domElement;
  let down: { x: number; y: number } | null = null;
  const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY });
  const onUp = (e: PointerEvent) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
    const hit = engine.pick(
      e.clientX,
      e.clientY,
      floors.map((f) => f.glass),
    );
    const zone = (hit?.object.userData.zone as string | undefined) ?? null;
    for (const fn of pickFns) fn(zone);
  };
  dom.addEventListener("pointerdown", onDown);
  dom.addEventListener("pointerup", onUp);

  paint();
  return {
    setFloors(next) {
      states = next;
      paint();
    },
    setPeople,
    select,
    onPick(fn) {
      pickFns.push(fn);
    },
    dispose() {
      offFrame();
      dom.removeEventListener("pointerdown", onDown);
      dom.removeEventListener("pointerup", onUp);
      for (const t of plaqueCache.values()) t.dispose();
    },
  };
}

export const BUILDING_VIEW = {
  position: [24, 19, 24] as [number, number, number],
  target: [2.4, 8, -2.4] as [number, number, number],
};
