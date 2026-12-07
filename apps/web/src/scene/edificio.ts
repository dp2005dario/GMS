// Edificio renderizado en Blender (ADR 0017): funciones puras de la capa web que va encima del vídeo.
// Sin `window` ni DOM: se prueban con vitest (edificio.test.ts). El componente es components/team/BuildingScene.tsx.

import type { FloorState } from "../building";

export type Punto = [number, number];

/** Una persona del equipo real en su planta (burbuja con su foto y su disponibilidad). */
export type FloorPerson = { id: string; name: string; photo: string | null; color: string; presence: string | null };

/** `anclas.json`, generado por `render/edificio/capas.py`. Coordenadas 0–1 de la imagen (x a la derecha, y abajo). */
export type Anclas = {
  image: { width: number; height: number };
  floors: {
    key: string;
    label: string;
    color: string;
    outline: Punto[];
    box: [number, number, number, number];
    plaque: Punto;
    center: Punto;
    closeup: { rect: [number, number, number, number]; size: [number, number] };
    spots: Punto[];
  }[];
  elevator: { stops: { floor: number; box: [number, number, number, number]; screen: Punto[] }[]; door_frames: number };
  video: { fps: number; frames: number };
  sign: { name: Punto[] };
};

export const ESCENA = "/escenas/edificio";

/**
 * `matrix3d` que lleva un elemento de `w`×`h` px (con `transform-origin: 0 0`) al cuadrilátero `q` (arriba-izq.,
 * arriba-der., abajo-der., abajo-izq.), en px. Homografía del cuadrado unidad (Heckbert, 1989).
 */
export function quadMatrix(w: number, h: number, q: Punto[]): string {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const sx = x0 - x1 + x2 - x3;
  const sy = y0 - y1 + y2 - y3;
  let a: number, b: number, d: number, e: number, g: number, k: number;
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) {
    a = x1 - x0;
    b = x3 - x0;
    d = y1 - y0;
    e = y3 - y0;
    g = 0;
    k = 0;
  } else {
    const dx1 = x1 - x2;
    const dx2 = x3 - x2;
    const dy1 = y1 - y2;
    const dy2 = y3 - y2;
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    k = (dx1 * sy - sx * dy1) / den;
    a = x1 - x0 + g * x1;
    b = x3 - x0 + k * x3;
    d = y1 - y0 + g * y1;
    e = y3 - y0 + k * y3;
  }
  const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, k / h, 0, 0, 1, 0, x0, y0, 0, 1];
  return `matrix3d(${m.map((v) => +v.toPrecision(10)).join(",")})`;
}

/** Aplica la homografía de `quadMatrix` a un punto (u, v) del rectángulo: para comprobarla. */
export function applyQuad(w: number, h: number, q: Punto[], u: number, v: number): Punto {
  const m = quadMatrix(w, h, q)
    .slice(9, -1)
    .split(",")
    .map(Number);
  const x = m[0] * u + m[4] * v + m[12];
  const y = m[1] * u + m[5] * v + m[13];
  const z = m[3] * u + m[7] * v + m[15];
  return [x / z, y / z];
}

/**
 * Viaje del ascensor con aceleración y frenada limitadas (perfil trapezoidal; triangular si el viaje es corto).
 * `distancia` en plantas. Devuelve la duración (s) y la posición recorrida en el instante t.
 */
export function elevatorTrip(distancia: number, aceleracion = 2.2, velocidad = 2.6) {
  const d = Math.abs(distancia);
  const tA = velocidad / aceleracion;
  const dA = 0.5 * aceleracion * tA * tA;
  const corto = 2 * dA >= d;
  const subida = corto ? Math.sqrt(d / aceleracion) : tA;
  const vPico = aceleracion * subida;
  const crucero = corto ? 0 : (d - 2 * dA) / velocidad;
  const duracion = 2 * subida + crucero;
  const at = (t: number): number => {
    const s = Math.min(Math.max(t, 0), duracion);
    let x: number;
    if (s <= subida) x = 0.5 * aceleracion * s * s;
    else if (s <= subida + crucero) x = 0.5 * aceleracion * subida * subida + vPico * (s - subida);
    else {
      const r = duracion - s;
      x = d - 0.5 * aceleracion * r * r;
    }
    return Math.sign(distancia) * Math.min(x, d);
  };
  return { duration: duracion, at };
}

/** Interpola entre las paradas (la cabina entre plantas): `pos` en plantas (0 = QA, fraccionario). */
export function stopAt<T extends { box: [number, number, number, number]; screen: Punto[] }>(stops: T[], pos: number) {
  const i = Math.max(0, Math.min(stops.length - 1, Math.floor(pos)));
  const j = Math.min(stops.length - 1, i + 1);
  const t = Math.max(0, Math.min(1, pos - i));
  const lerp = (a: number, b: number) => a + (b - a) * t;
  const A = stops[i];
  const B = stops[j];
  return {
    nearest: Math.round(Math.max(0, Math.min(stops.length - 1, pos))),
    box: A.box.map((v, k) => lerp(v, B.box[k])) as [number, number, number, number],
    screen: A.screen.map((p, k) => [lerp(p[0], B.screen[k][0]), lerp(p[1], B.screen[k][1])] as Punto),
  };
}

/** Vista: zoom `z` centrado en `c` (coordenadas del render). Con zoom 1 y centro (0,5; 0,5) se ve el plano general. */
export type View = { z: number; c: Punto };
export const VIEW_GENERAL: View = { z: 1, c: [0.5, 0.5] };

/** El escenario es un cuadrado que cubre el contenedor (como `object-fit: cover`). */
export function stageSize(cw: number, ch: number): number {
  return Math.max(cw, ch);
}

/** Vista que encuadra un rectángulo del render en el contenedor, con un margen (`minZ` < 1 deja alejarse). */
export function viewFor(rect: [number, number, number, number], cw: number, ch: number, margen = 0.92, minZ = 1): View {
  const S = stageSize(cw, ch);
  const [x0, y0, x1, y1] = rect;
  const z = Math.max(minZ, Math.min(cw / ((x1 - x0) * S), ch / ((y1 - y0) * S)) * margen);
  return { z, c: [(x0 + x1) / 2, (y0 + y1) / 2] };
}

/** Caja de todo lo que tiene que verse en el plano general: plantas, cartel y ascensor. */
export function buildingRect(a: Anclas): [number, number, number, number] {
  const pts: Punto[] = [
    ...a.floors.flatMap((f) => f.outline),
    ...a.sign.name,
    ...a.elevator.stops.flatMap((s) => [[s.box[0], s.box[1]] as Punto, [s.box[2], s.box[3]] as Punto]),
  ];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  // El ancla del cartel es el hueco del nombre: «GMS» y el marco quedan unos 0,065 más arriba (las antenas pueden
  // salirse, como en la imagen asentada). A los lados, el marco de neón del hueco del ascensor.
  return [Math.min(...xs) - 0.012, Math.min(...ys) - 0.075, Math.max(...xs) + 0.012, Math.max(...ys) + 0.01];
}

/** Plano general: el edificio entero en el contenedor. */
export function viewGeneral(a: Anclas, cw: number, ch: number): View {
  return viewFor(buildingRect(a), cw, ch, 0.99, 0.3);
}

/** Punto del render → px del contenedor, con la vista. */
export function toScreen(p: Punto, v: View, cw: number, ch: number): Punto {
  const S = stageSize(cw, ch);
  return [cw / 2 + (p[0] - v.c[0]) * S * v.z, ch / 2 + (p[1] - v.c[1]) * S * v.z];
}

/** Mezcla de dos vistas (para animar el zoom). */
export function mixView(a: View, b: View, t: number): View {
  // El zoom se mezcla en escala logarítmica: la velocidad aparente es constante
  const z = Math.exp(Math.log(a.z) + (Math.log(b.z) - Math.log(a.z)) * t);
  return { z, c: [a.c[0] + (b.c[0] - a.c[0]) * t, a.c[1] + (b.c[1] - a.c[1]) * t] };
}

/** La misma curva que `cubic-bezier(0.65, 0, 0.35, 1)` del CSS, aproximada (ease-in-out cúbica). */
export function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Cómo se pinta cada planta encima del vídeo (shader). modo: 0 tal cual · 1 la abre (su color, un poco más viva) ·
 * 2 solo la ve (atenuada, con su color) · 3 cerrada (más atenuada, con su neón) · 4 alcanzable en el simulacro (coral). `luz`: 1 = elegida (se
 * ilumina), 0,55 = otra planta con una elegida (se apaga un poco), 0,85 = normal.
 */
export function floorPaint(state: FloorState | null | undefined, selected: string | null, key: string) {
  const modo = !state ? 0 : state === "open" ? 1 : state === "read" ? 2 : state === "closed" ? 3 : 4;
  const luz = selected === null ? 1 : selected === key ? 1.35 : 0.6;
  return { modo, luz };
}

/** «3 · Programación» en la pantallita de la cabina: número de planta contando desde abajo (planta baja = 0). */
export function cabinText(floor: number, label: string): string {
  return `${floor} · ${label}`;
}

/** Tamaño de letra del nombre del estudio en el hueco del cartel (caja de 640×90): cabe entero. */
export function signFontSize(nombre: string, ancho = 640, alto = 90): number {
  const porLetra = ancho / Math.max(1, nombre.length * 0.56);
  return Math.round(Math.max(18, Math.min(alto * 0.72, porLetra)));
}

/** Máximo de burbujas por planta; si hay más gente, la siguiente es «+N». */
export const MAX_BUBBLES = 3;

/** Reparte las personas de una planta en sus sitios: como mucho `max` burbujas y, si sobran, «+N» en el siguiente. */
export function placePeople<T>(people: T[], spots: Punto[], max = MAX_BUBBLES): { placed: { person: T; at: Punto }[]; extra: number } {
  const caben = Math.min(max, spots.length);
  const cuantas = people.length <= caben ? people.length : Math.min(max, spots.length - 1);
  const placed = people.slice(0, Math.max(0, cuantas)).map((person, k) => ({ person, at: spots[k] }));
  return { placed, extra: people.length - placed.length };
}

/** Ancho aproximado (px) del letrero de una planta: candado, márgenes y el nombre. */
export function plaqueWidth(label: string): number {
  return 46 + label.length * 8.6;
}

/**
 * Sitios (px) del equipo de una planta: en fila a la izquierda de su letrero, sobre la parte maciza de la fachada.
 * Siempre a la vista (no los tapan los letreros ni el panel de departamentos). `y` es el pie de la burbuja.
 */
export function rowSpots(placa: Punto, label: string, n = 4, burbuja = 32, hueco = 4): Punto[] {
  const derecha = placa[0] - plaqueWidth(label) / 2 - 8;
  return Array.from({ length: n }, (_, k) => [derecha - burbuja / 2 - k * (burbuja + hueco), placa[1] + burbuja / 2] as Punto);
}
