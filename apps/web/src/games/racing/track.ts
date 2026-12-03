/** Circuito: curva cerrada Catmull-Rom muestreada en puntos equidistantes (sin Three.js, para el motor). */

import * as dm from "../shared/detmath";

export type TrackPoint = { x: number; z: number; tx: number; tz: number; nx: number; nz: number; s: number };

// «Circuito Cronos»: recta de meta, horquilla, chicane, curva rápida y enlazadas. Metros.
const CONTROL: [number, number][] = [
  [0, -60], [0, 60], [10, 150], [60, 200], [130, 195], [165, 150], [150, 100], [185, 60],
  [250, 70], [300, 30], [290, -40], [230, -70], [200, -130], [150, -190], [80, -200], [20, -160],
];

const SCALE = 2.3; // ~2,7 km de circuito

export const ROAD_HALF_WIDTH = 11;
export const SAMPLES = 1400;

function catmull(p0: number, p1: number, p2: number, p3: number, t: number) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

function buildTrack(): { points: TrackPoint[]; length: number } {
  // 1) muestreo denso de la curva
  const dense: { x: number; z: number }[] = [];
  const n = CONTROL.length;
  for (let i = 0; i < n; i++) {
    const [a, b, c, d] = [CONTROL[(i - 1 + n) % n], CONTROL[i], CONTROL[(i + 1) % n], CONTROL[(i + 2) % n]];
    for (let k = 0; k < 200; k++) {
      const t = k / 200;
      dense.push({
        x: catmull(a[0], b[0], c[0], d[0], t) * SCALE,
        z: catmull(a[1], b[1], c[1], d[1], t) * SCALE,
      });
    }
  }
  // 2) longitud acumulada
  const acc = [0];
  for (let i = 1; i <= dense.length; i++) {
    const p = dense[i - 1];
    const q = dense[i % dense.length];
    acc.push(acc[i - 1] + dm.hypot(q.x - p.x, q.z - p.z));
  }
  const length = acc[dense.length];
  // 3) remuestreo equidistante
  const points: TrackPoint[] = [];
  let j = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const s = (i / SAMPLES) * length;
    while (acc[j + 1] < s) j++;
    const p = dense[j];
    const q = dense[(j + 1) % dense.length];
    const f = (s - acc[j]) / (acc[j + 1] - acc[j] || 1);
    points.push({ x: p.x + (q.x - p.x) * f, z: p.z + (q.z - p.z) * f, tx: 0, tz: 0, nx: 0, nz: 0, s });
  }
  // 4) tangente y normal (izquierda)
  for (let i = 0; i < SAMPLES; i++) {
    const a = points[(i - 1 + SAMPLES) % SAMPLES];
    const b = points[(i + 1) % SAMPLES];
    const l = dm.hypot(b.x - a.x, b.z - a.z) || 1;
    const p = points[i];
    p.tx = (b.x - a.x) / l;
    p.tz = (b.z - a.z) / l;
    p.nx = p.tz;
    p.nz = -p.tx;
  }
  return { points, length };
}

export const TRACK = buildTrack();
export const SPACING = TRACK.length / SAMPLES;

export const at = (i: number) => TRACK.points[((i % SAMPLES) + SAMPLES) % SAMPLES];

/** Índice del punto más cercano, buscando cerca de una pista previa (rápido y determinista). */
export function nearestIndex(x: number, z: number, hint: number, window = 60): number {
  let best = hint;
  let bestD = Infinity;
  for (let k = -window; k <= window; k++) {
    const p = at(hint + k);
    const d = sq(p.x - x) + sq(p.z - z);
    if (d < bestD) {
      bestD = d;
      best = (((hint + k) % SAMPLES) + SAMPLES) % SAMPLES;
    }
  }
  return best;
}

/** Curvatura aproximada en un punto (0 = recta). La IA frena antes de las curvas cerradas. */
export function curvature(i: number, ahead = 25): number {
  const a = at(i);
  const b = at(i + ahead);
  return Math.abs(dm.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz));
}

/** Radio de curva aproximado (m) alrededor de un punto, midiendo el giro en `span` metros. */
export function radiusAt(i: number, span = 24): number {
  const half = Math.max(1, Math.round(span / 2 / SPACING));
  const a = at(i - half);
  const b = at(i + half);
  const angle = Math.abs(dm.atan2(a.tx * b.tz - a.tz * b.tx, a.tx * b.tx + a.tz * b.tz));
  return angle < 1e-4 ? Infinity : (2 * half * SPACING) / angle;
}

function sq(x: number) {
  return x * x;
}
