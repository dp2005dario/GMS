// Edificio del estudio en 3D (pantalla 9). Una planta por zona de la matriz de permisos, de arriba abajo; en cada
// planta, las personas de ese departamento con su foto. Simulador: cian = la abre · gris = solo la ve · gris oscuro
// = cerrada. Simulacro (bloque 6.5): coral = alcanzable. Todo procedural (sin modelos que descargar).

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

// Colores de departamento (decorativos, en la gama violeta y azul: nunca los de estado)
const DEPARTMENT = [0x8b7bff, 0xc77dff, 0x6f8cff, 0xa98bff, 0x9d86ff, 0x7f9cff];
const STATE_COLOR: Record<FloorState, number> = {
  open: 0x5cc8ff,
  read: 0x5b6274,
  closed: 0x2c303b,
  reachable: 0xff7a59,
};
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

type Floor = {
  key: string;
  group: THREE.Group;
  glass: THREE.Mesh;
  neon: THREE.MeshBasicMaterial[];
  screens: THREE.MeshBasicMaterial;
  glassMat: THREE.MeshPhysicalMaterial;
  label: THREE.Mesh;
  people: THREE.Group;
  base: number;
  color: number;
  lamp: THREE.PointLight;
  inner: THREE.MeshStandardMaterial[];
};

export type Building = {
  setFloors: (states: Record<string, FloorState> | null) => void;
  setPeople: (byFloor: Record<string, FloorPerson[]>) => void;
  select: (key: string | null) => void;
  onPick: (fn: (key: string | null) => void) => void;
  dispose: () => void;
};

export function createBuilding(engine: Engine, floorsInfo: FloorInfo[], studio: string): Building {
  const { scene } = engine;
  scene.fog = new THREE.Fog(0x07080d, 55, 140);
  scene.add(new THREE.HemisphereLight(0x9aa6ff, 0x0a0c11, 0.9));
  const key = new THREE.DirectionalLight(0xffffff, 1.1);
  key.position.set(12, 24, 16);
  scene.add(key);
  const fill = new THREE.PointLight(0x8b7bff, 60, 60);
  fill.position.set(-14, 8, 10);
  scene.add(fill);

  const root = new THREE.Group();
  scene.add(root);

  // Suelo, acera con neón y ciudad de fondo
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(140, 48),
    new THREE.MeshStandardMaterial({ color: 0x07080d, roughness: 0.95 }),
  );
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
  const curbMat = new THREE.MeshBasicMaterial({ color: 0x6a58f0 });
  for (const [w, d, x, z] of [
    [W + 3.1, 0.08, 0, (D + 3) / 2],
    [W + 3.1, 0.08, 0, -(D + 3) / 2],
    [0.08, D + 3.1, (W + 3) / 2, 0],
    [0.08, D + 3.1, -(W + 3) / 2, 0],
  ]) {
    const curb = new THREE.Mesh(new THREE.BoxGeometry(w, 0.06, d), curbMat);
    curb.position.set(x, BASE_Y + 0.01, z);
    root.add(curb);
  }

  const random = rng(2026);
  const city = new THREE.InstancedMesh(
    new THREE.BoxGeometry(1, 1, 1),
    new THREE.MeshStandardMaterial({ color: 0x10131d, emissive: 0x1a1640, emissiveIntensity: 0.6, roughness: 0.8 }),
    260,
  );
  const m4 = new THREE.Matrix4();
  for (let i = 0; i < city.count; i++) {
    const a = random() * Math.PI * 2;
    const r = 48 + random() * 70;
    const h = 3 + random() * (r < 70 ? 12 : 30);
    const w = 2 + random() * 4;
    m4.compose(
      new THREE.Vector3(Math.cos(a) * r, h / 2, Math.sin(a) * r - 10),
      new THREE.Quaternion(),
      new THREE.Vector3(w, h, w),
    );
    city.setMatrixAt(i, m4);
  }
  root.add(city);
  const lights = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.4, 0.25), new THREE.MeshBasicMaterial({ color: 0x8b7bff }), 600);
  for (let i = 0; i < lights.count; i++) {
    const a = random() * Math.PI * 2;
    const r = 50 + random() * 65;
    m4.compose(
      new THREE.Vector3(Math.cos(a) * r, 1 + random() * 14, Math.sin(a) * r - 10),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -a + Math.PI / 2, 0)),
      new THREE.Vector3(1, 1, 1),
    );
    lights.setMatrixAt(i, m4);
    lights.setColorAt(i, new THREE.Color(random() > 0.7 ? 0x5cc8ff : random() > 0.5 ? 0xc77dff : 0x3a3f66));
  }
  root.add(lights);

  // Plantas (la primera de la lista arriba)
  const n = floorsInfo.length;
  const deskGeo = new THREE.BoxGeometry(1.3, 0.08, 0.7);
  const legGeo = new THREE.BoxGeometry(1.2, 0.5, 0.06);
  const screenGeo = new THREE.PlaneGeometry(0.62, 0.38);
  const floors: Floor[] = floorsInfo.map((info, i) => {
    const level = n - 1 - i;
    const base = BASE_Y + level * (H + SLAB);
    const color = DEPARTMENT[i % DEPARTMENT.length];
    const group = new THREE.Group();
    group.position.y = base;
    root.add(group);

    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(W + 0.7, SLAB, D + 0.7),
      new THREE.MeshStandardMaterial({ color: 0x191c2a, roughness: 0.5, metalness: 0.5 }),
    );
    slab.position.y = SLAB / 2;
    group.add(slab);

    const neon: THREE.MeshBasicMaterial[] = [];
    const strip = (w: number, d: number, x: number, z: number) => {
      const mat = new THREE.MeshBasicMaterial({ color });
      neon.push(mat);
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.07, d), mat);
      m.position.set(x, SLAB + 0.02, z);
      group.add(m);
    };
    strip(W + 0.75, 0.07, 0, D / 2 + 0.36);
    strip(0.07, D + 0.75, W / 2 + 0.36, 0);
    strip(W + 0.75, 0.07, 0, -D / 2 - 0.36);
    strip(0.07, D + 0.75, -W / 2 - 0.36, 0);

    // Interior: suelo, mesas con pantalla
    const floorMat = new THREE.MeshStandardMaterial({ color: 0x1b1f33, emissive: color, emissiveIntensity: 0.12, roughness: 0.6 });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.2, D - 0.2), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = SLAB + 0.01;
    group.add(floor);
    // Paredes del fondo (opacas, con su tono de departamento) y luz del techo: la fachada de cristal mira a la cámara
    const wallMat = new THREE.MeshStandardMaterial({ color: 0x1d2140, emissive: color, emissiveIntensity: 0.22, roughness: 0.7 });
    const back = new THREE.Mesh(new THREE.PlaneGeometry(W, H), wallMat);
    back.position.set(0, SLAB + H / 2, -D / 2 + 0.02);
    const side = new THREE.Mesh(new THREE.PlaneGeometry(D, H), wallMat);
    side.rotation.y = Math.PI / 2;
    side.position.set(-W / 2 + 0.02, SLAB + H / 2, 0);
    group.add(back, side);
    const panelMat = new THREE.MeshBasicMaterial({ color: 0x3c4170 });
    for (let k = 0; k < 3; k++) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(W * 0.7, 0.18), panelMat);
      panel.rotation.x = Math.PI / 2;
      panel.position.set(0, SLAB + H - 0.06, -D / 2 + 1.6 + k * 2.4);
      group.add(panel);
    }
    const lamp = new THREE.PointLight(color, 40, 12, 1.4);
    lamp.position.set(1, SLAB + H - 0.5, 0.5);
    group.add(lamp);
    const screens = new THREE.MeshBasicMaterial({ color: 0x9fb4ff });
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x272b3d, roughness: 0.4 });
    const cols = 4;
    for (let c = 0; c < cols; c++) {
      for (const row of [-1.6, 1.0]) {
        const x = -W / 2 + 1.8 + c * ((W - 3.6) / (cols - 1));
        const desk = new THREE.Mesh(deskGeo, deskMat);
        desk.position.set(x, SLAB + 0.75, row);
        group.add(desk);
        const leg = new THREE.Mesh(legGeo, deskMat);
        leg.position.set(x, SLAB + 0.47, row - 0.25);
        group.add(leg);
        const screen = new THREE.Mesh(screenGeo, screens);
        screen.position.set(x, SLAB + 1.05, row - 0.22);
        group.add(screen);
      }
    }

    // Cristal: lo que se pulsa para elegir la planta
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x1a2040,
      transparent: true,
      opacity: 0.14,
      roughness: 0.08,
      metalness: 0.1,
      emissive: color,
      emissiveIntensity: 0.04,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const glass = new THREE.Mesh(new THREE.BoxGeometry(W, H - 0.05, D), glassMat);
    glass.renderOrder = 2;
    glass.position.y = SLAB + H / 2;
    glass.userData.zone = info.key;
    group.add(glass);
    // Montantes de las ventanas
    const mullionMat = new THREE.MeshBasicMaterial({ color });
    neon.push(mullionMat);
    for (let k = 0; k <= 6; k++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.04, H - 0.1, 0.04), mullionMat);
      m.position.set(-W / 2 + (k * W) / 6, SLAB + H / 2, D / 2);
      group.add(m);
    }
    for (let k = 1; k <= 4; k++) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.04, H - 0.1, 0.04), mullionMat);
      m.position.set(W / 2, SLAB + H / 2, D / 2 - (k * D) / 4);
      group.add(m);
    }

    // Cartel de la planta (con candado), en la fachada
    const label = new THREE.Mesh(
      new THREE.PlaneGeometry(5, 1.25),
      new THREE.MeshBasicMaterial({ map: labelTexture(info.label, "#8B7BFF", false), transparent: true }),
    );
    label.position.set(0.6, SLAB + H - 0.78, D / 2 + 0.1);
    label.renderOrder = 5;
    group.add(label);

    // Plantas de interior en las esquinas (decoración)
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.4, 10), deskMat);
    const leaves = new THREE.Mesh(
      new THREE.IcosahedronGeometry(0.45, 0),
      new THREE.MeshStandardMaterial({ color: 0x2c6b52, roughness: 0.8, flatShading: true }),
    );
    for (const [x, z] of [
      [W / 2 + 0.05, D / 2 + 0.05],
      [-W / 2 - 0.05, D / 2 + 0.05],
    ]) {
      const p = pot.clone();
      p.position.set(x, SLAB + 0.2, z);
      const l = leaves.clone();
      l.position.set(x, SLAB + 0.7, z);
      group.add(p, l);
    }

    const people = new THREE.Group();
    group.add(people);
    return { key: info.key, group, glass, neon, screens, glassMat, label, people, base, color, lamp, inner: [wallMat, floorMat] };
  });

  // Azotea: cartel del estudio, antena y parabólica
  const topY = BASE_Y + n * (H + SLAB);
  const roof = new THREE.Mesh(
    new THREE.BoxGeometry(W + 0.7, SLAB, D + 0.7),
    new THREE.MeshStandardMaterial({ color: 0x191c2a, roughness: 0.5, metalness: 0.5 }),
  );
  roof.position.y = topY + SLAB / 2;
  root.add(roof);
  const sign = new THREE.Mesh(
    new THREE.BoxGeometry(6, 2.2, 0.3),
    [
      new THREE.MeshStandardMaterial({ color: 0x1b1f33 }),
      new THREE.MeshStandardMaterial({ color: 0x1b1f33 }),
      new THREE.MeshStandardMaterial({ color: 0x1b1f33 }),
      new THREE.MeshStandardMaterial({ color: 0x1b1f33 }),
      new THREE.MeshBasicMaterial({ map: signTexture(studio) }),
      new THREE.MeshStandardMaterial({ color: 0x1b1f33 }),
    ],
  );
  sign.position.set(-1, topY + SLAB + 1.6, 1.2);
  root.add(sign);
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 4, 6), new THREE.MeshStandardMaterial({ color: 0x3a3f55 }));
  mast.position.set(2.6, topY + 2.2, -1.5);
  root.add(mast);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), new THREE.MeshBasicMaterial({ color: 0xc77dff }));
  beacon.position.set(2.6, topY + 4.25, -1.5);
  root.add(beacon);
  const dish = new THREE.Mesh(
    new THREE.SphereGeometry(0.9, 20, 10, 0, Math.PI * 2, 0, Math.PI / 3),
    new THREE.MeshStandardMaterial({ color: 0x9aa3c0, metalness: 0.6, roughness: 0.3, side: THREE.DoubleSide }),
  );
  dish.position.set(4.3, topY + 1.4, -2);
  dish.rotation.set(-0.9, 0.6, 0);
  root.add(dish);

  // Ascensor: hueco de cristal en el costado y cabina que viaja a la planta elegida
  const shaftH = topY - BASE_Y;
  const shaft = new THREE.Mesh(
    new THREE.BoxGeometry(1.3, shaftH, 1.3),
    new THREE.MeshPhysicalMaterial({ color: 0x1a2040, transparent: true, opacity: 0.18, depthWrite: false }),
  );
  shaft.position.set(W / 2 + 1.1, BASE_Y + shaftH / 2, D / 2 - 1.2);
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

  let states: Record<string, FloorState> | null = null;
  let selected: string | null = null;
  const pickFns: ((key: string | null) => void)[] = [];

  function paint() {
    for (const f of floors) {
      const state = states?.[f.key];
      const color = new THREE.Color(state ? STATE_COLOR[state] : f.color);
      const dim = state === "closed" || state === "read";
      const isSel = f.key === selected;
      for (const m of f.neon) m.color.copy(color).multiplyScalar(isSel ? 1.6 : dim ? 0.7 : 1);
      f.glassMat.emissive.copy(color);
      f.glassMat.emissiveIntensity = isSel ? 0.16 : state === "open" || state === "reachable" ? 0.1 : 0.04;
      f.lamp.color.copy(color);
      f.lamp.intensity = state === "closed" ? 6 : state === "read" ? 14 : isSel ? 70 : 40;
      for (const m of f.inner) {
        m.emissive.copy(color);
        m.emissiveIntensity = state === "closed" ? 0.05 : state === "read" ? 0.1 : 0.24;
      }
      f.screens.color.set(dim ? 0x3b4155 : state === "reachable" ? 0xffb39f : 0x9fb4ff);
      const hex = `#${color.getHexString()}`;
      const mat = f.label.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      const open = state === "open" || state === "reachable";
      mat.map = labelTexture(floorsInfo.find((x) => x.key === f.key)!.label, state ? hex : "#8B7BFF", open);
      mat.needsUpdate = true;
      f.people.traverse((o) => {
        const sprite = o as THREE.Sprite;
        if (sprite.isSprite) (sprite.material as THREE.SpriteMaterial).opacity = dim ? 0.45 : 1;
      });
    }
    engine.invalidate();
  }

  const personGeo = new THREE.CapsuleGeometry(0.17, 0.42, 4, 10);
  const headGeo = new THREE.SphereGeometry(0.15, 14, 10);

  function setPeople(byFloor: Record<string, FloorPerson[]>) {
    for (const f of floors) {
      for (const child of [...f.people.children]) {
        f.people.remove(child);
        child.traverse((o) => {
          const s = o as THREE.Sprite;
          if (s.isSprite) {
            (s.material as THREE.SpriteMaterial).map?.dispose();
            s.material.dispose();
          }
        });
      }
      const list = byFloor[f.key] ?? [];
      list.slice(0, 8).forEach((p, i) => {
        const c = i % 4;
        const row = i < 4 ? -1.6 : 1.0;
        const x = -W / 2 + 1.8 + c * ((W - 3.6) / 3);
        const g = new THREE.Group();
        g.position.set(x, SLAB, row + 0.55);
        const body = new THREE.Mesh(personGeo, new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.7 }));
        body.position.y = 0.55;
        const head = new THREE.Mesh(headGeo, new THREE.MeshStandardMaterial({ color: 0xe6d3c3, roughness: 0.8 }));
        head.position.y = 1.05;
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({ map: portrait(p, () => engine.invalidate()), transparent: true, depthTest: false }),
        );
        sprite.scale.set(0.75, 0.75, 1);
        sprite.position.y = 1.75;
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

  const offFrame = engine.onFrame((t, dt) => {
    let moving = false;
    const dy = cabinTarget - cabin.position.y;
    if (Math.abs(dy) > 0.005) {
      cabin.position.y += engine.reducedMotion ? dy : dy * Math.min(1, dt * 4);
      moving = true;
    }
    if (!engine.reducedMotion) {
      (beacon.material as THREE.MeshBasicMaterial).color.setHSL(0.78, 0.9, 0.55 + Math.sin(t * 2.2) * 0.15);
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
    },
  };
}

export const BUILDING_VIEW = {
  position: [24, 19, 24] as [number, number, number],
  target: [2.4, 8, -2.4] as [number, number, number],
};
