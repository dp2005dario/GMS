// Pantalla 7 (museo de assets): lógica pura, sin DOM ni Three.js (con tests en museo.test.ts).
// El fondo es un render de Cycles (ADR 0017); aquí se calcula cómo encajarlo, qué color lleva cada aro según la fase,
// qué dice cada tarjeta (presupuesto, matriz por plataforma, objetivo medido, conjunto) y el orden del recorrido.

import type { Asset, AssetDetail, AssetGroup, AssetKind, AssetSet, AssetStats, AssetVersion, Goal, GoalResult, ReviewStatus } from "./assets";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "./platforms";

// ---------- Escena ----------

export type MuseoAnclas = {
  image: { width: number; height: number };
  period: number;
  fps: number;
  camera: { position: number[]; target: number[]; fov: number; near: number; far: number };
  pedestal: { top: number[]; radius: number; center: number[]; rim: number[][]; index: number };
  ruler: number[];
  /** Pedestales laterales (vacíos en el render): `world` es donde la web apoya el asset real; `top` y `box`, en la imagen. */
  side: { index: number; key: string; top: number[]; world: number[]; radius: number; box: number[]; color: string }[];
};

export const MUSEO = "/escenas/museo";

/** Cómo cubre el render el escenario (como `object-fit: cover`), centrado en el pedestal. */
export type Cover = { scale: number; x: number; y: number; width: number; height: number };

export function cover(stageW: number, stageH: number, imageW: number, imageH: number, focusY = 0.5): Cover {
  const scale = Math.max(stageW / imageW, stageH / imageH);
  const width = imageW * scale;
  const height = imageH * scale;
  // Si sobra alto, se recorta más por arriba que por abajo para que el pedestal quede donde está en la imagen
  const spareY = height - stageH;
  return { scale, x: (stageW - width) / 2, y: -Math.min(spareY, Math.max(0, spareY * focusY)), width, height };
}

/** Punto normalizado del render (0–1) → píxel del escenario. */
export function toStage(p: number[], c: Cover): [number, number] {
  return [c.x + p[0] * c.width, c.y + p[1] * c.height];
}

/** Color de cada fase: el aro del pedestal se tiñe con él (como en la imagen asentada). */
export const PHASE_COLOR: Record<ReviewStatus, string> = {
  wip: "#7be04f",
  review: "#3d8bff",
  changes_requested: "#ff7a2e",
  approved: "#3ee0ff",
  in_game: "#a78bfa",
};

export function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.replace("#", ""), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Escala para que el asset llene el pedestal (alto útil ~5 m en la escena), con la regla de 1,75 m si se pide. */
export function displayScale(size: number[] | null | undefined, withRuler = false): number {
  if (!size) return 1;
  const [w, h, d] = size;
  const tall = Math.max(h, withRuler ? 1.75 : 0, 0.01);
  const wide = Math.max(w, d, 0.01);
  return Math.min(4.6 / tall, 3.2 / wide);
}

/** Pedestales laterales: los siguientes assets de la lista (no el del centro), por orden de prioridad. */
export function sidePedestals<T extends { slug: string }>(items: T[], selected: string | null, count = 4): T[] {
  return items.filter((a) => a.slug !== selected).slice(0, count);
}

// ---------- Lista ----------

export const GROUPS: { key: AssetGroup; label: string }[] = [
  { key: "models", label: "Modelos" },
  { key: "texture", label: "Texturas" },
  { key: "animation", label: "Animaciones" },
  { key: "audio", label: "Audio" },
  { key: "ui", label: "UI" },
];

export const MODEL_KINDS: AssetKind[] = ["character", "prop", "environment", "vehicle", "weapon"];

export function groupOf(kind: AssetKind): AssetGroup {
  return MODEL_KINDS.includes(kind) ? "models" : (kind as AssetGroup);
}

/** ¿Se ve en 3D? (las texturas, los iconos y los sonidos se enseñan en un marco sobre el pedestal). */
export function is3D(kind: AssetKind): boolean {
  return MODEL_KINDS.includes(kind) || kind === "animation";
}

export function unblocksLabel(n: number | undefined): string | null {
  if (!n) return null;
  return `Desbloquea a ${n} ${n === 1 ? "persona" : "personas"}`;
}

const DECISION: ReviewStatus[] = ["review", "changes_requested"];

/** Recorrido del museo: los que necesitan una decisión hoy, primero los que más gente desbloquean. */
export function tour<T extends Pick<Asset, "slug" | "review_status" | "unblocks">>(items: T[]): T[] {
  return items
    .filter((a) => DECISION.includes(a.review_status))
    .sort((a, b) => DECISION.indexOf(a.review_status) - DECISION.indexOf(b.review_status) || (b.unblocks ?? 0) - (a.unblocks ?? 0));
}

// ---------- Medidas y objetivos ----------

const METRIC_WORD: Record<Goal["metric"], string> = { length: "largo", width: "ancho", height: "alto", depth: "fondo" };

export function percent(n: number, signed = true): string {
  const v = Math.round(n * 100);
  return `${signed && v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v)} %`;
}

/** «Hoja +21 %» y si se cumplió lo pedido. */
export function goalLabel(g: GoalResult): { title: string; detail: string; met: boolean | null } {
  const part = g.part ?? "Modelo";
  if (g.measured === null || g.met === null) {
    return { title: `${part} ${percent(g.requested)}`, detail: `pedido en la v${g.from_version} · falta la versión nueva`, met: null };
  }
  return {
    title: `${part} ${percent(g.measured)}`,
    detail: g.met ? "cambio cumplido" : `se pidió ${percent(g.requested)} de ${METRIC_WORD[g.metric]}`,
    met: g.met,
  };
}

const ADJECTIVES: [RegExp, Goal["metric"], 1 | -1][] = [
  [/larg[oa]s?/, "length", 1],
  [/cort[oa]s?/, "length", -1],
  [/anch[oa]s?/, "width", 1],
  [/estrech[oa]s?|fin[oa]s?/, "width", -1],
  [/alt[oa]s?/, "height", 1],
  [/baj[oa]s?/, "height", -1],
  [/profund[oa]s?|grues[oa]s?/, "depth", 1],
  [/grandes?/, "length", 1],
  [/pequeñ[oa]s?/, "length", -1],
];

/**
 * Objetivo medible a partir de lo que se escribe: «La hoja tiene que ser un 20 % más larga» → Hoja, largo, +20 %.
 * La parte se busca entre las del modelo (nodos con nombre). Si no se entiende, null (el comentario va sin medir).
 */
export function parseGoal(text: string, parts: string[] = []): Goal | null {
  const t = text.toLowerCase();
  const m = t.match(/(\d+(?:[.,]\d+)?)\s*%\s*(m[aá]s|menos)\s+([a-záéíóúñ]+)/);
  if (!m) return null;
  const amount = parseFloat(m[1].replace(",", ".")) / 100;
  const adjective = ADJECTIVES.find(([re]) => re.test(m[3]));
  if (!adjective || amount < 0.01 || amount > 5) return null;
  const [, metric, direction] = adjective;
  const sign = (m[2] === "menos" ? -1 : 1) * direction;
  const part = parts.find((p) => new RegExp(`\\b${p.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t)) ?? null;
  return { part, metric, change: Math.round(sign * amount * 1000) / 1000 };
}

export function goalText(g: Goal): string {
  return `${g.part ?? "El modelo"} ${percent(g.change)} de ${METRIC_WORD[g.metric]}`;
}

/** La parte del objetivo pendiente o cumplido más reciente (la que se pinta en violeta sobre la silueta). */
export function changedPart(asset: Pick<AssetDetail, "goals">): string | null {
  const goals = asset.goals ?? [];
  return goals.length ? goals[goals.length - 1].part : null;
}

// ---------- Presupuesto y optimización ----------

export function textureLabel(px: number): string {
  if (!px) return "—";
  if (px >= 1024 && px % 1024 === 0) return `${px / 1024}K`;
  return `${px} px`;
}

export function mb(bytes: number): string {
  const v = bytes / 1024 / 1024;
  return `${v >= 10 ? Math.round(v) : v.toFixed(1).replace(".", ",")} MB`;
}

export type BudgetLine = { key: string; title: string; value: string; limit?: string; fill?: number; status: "green" | "amber" | "red"; platform?: Platform };

/**
 * Presupuesto técnico de la ficha (columna derecha): los polígonos frente al límite más alto (el de PC), y el
 * problema más serio en alguna plataforma («Textura 4K · demasiado grande para Switch»).
 */
export function budgetLines(asset: Pick<Asset, "kind" | "platform_status">, stats: AssetStats | null): BudgetLine[] {
  if (!stats) return [];
  const lines: BudgetLine[] = [];
  if (is3D(asset.kind)) {
    // El límite más alto (el de PC): el semáforo lo trae si se pasa; si no, el de serie del tipo
    const limit = triangleLimits(asset).steam;
    lines.push({
      key: "triangles",
      title: "Polígonos",
      value: count(stats.triangles),
      limit: limit ? count(limit) : undefined,
      fill: limit ? Math.min(1, stats.triangles / limit) : undefined,
      status: limit && stats.triangles > limit ? "red" : "green",
    });
  }
  if (stats.audio) {
    lines.push({ key: "audio", title: "Sonido", value: `${seconds(stats.audio.duration)} · ${(stats.audio.sample_rate / 1000).toLocaleString("es-ES")} kHz`, status: "green" });
  }
  // El peor problema de las texturas o del tamaño en alguna plataforma
  for (const p of [...PLATFORM_ORDER].reverse()) {
    const s = asset.platform_status[p];
    const texture = s?.original_reasons?.find((r) => r.metric === "max_texture_size" || r.metric === "texture_memory") ?? s?.reasons.find((r) => r.metric === "max_texture_size" || r.metric === "texture_memory");
    if (texture && (s?.original === "red" || s?.status === "red")) {
      lines.push({
        key: "texture",
        title: "Textura",
        value: `${textureLabel(stats.max_texture_size)} · demasiado grande para ${PLATFORMS[p].title}`,
        status: "red",
        platform: p,
      });
      break;
    }
  }
  if (!lines.some((l) => l.key === "texture") && stats.max_texture_size) {
    lines.push({ key: "texture", title: "Textura", value: `${textureLabel(stats.max_texture_size)} · cabe en todas`, status: "green" });
  }
  return lines;
}

export type MatrixRow = {
  platform: Platform;
  triangles: number;
  limit: number | null;
  trianglesOk: boolean;
  texture: string;
  bytes: number;
  status: "green" | "amber" | "red";
  optimized: boolean;
};

/**
 * Matriz «Optimización por plataforma»: los polígonos son los mismos en todas (lo que cambia es el límite de cada
 * una); textura y tamaño, los de la variante optimizada si la hay.
 */
export function platformMatrix(asset: Pick<Asset, "platform_status">, version: Pick<AssetVersion, "stats" | "variants">, limits: Partial<Record<Platform, number>>): MatrixRow[] {
  const stats = version.stats;
  return PLATFORM_ORDER.map((platform) => {
    const variant = version.variants.find((v) => v.platform === platform);
    const status = asset.platform_status[platform];
    const triangles = stats?.triangles ?? 0;
    const limit = limits[platform] ?? null;
    return {
      platform,
      triangles,
      limit,
      trianglesOk: limit === null || triangles <= limit,
      texture: textureLabel((variant?.stats ?? stats)?.max_texture_size ?? 0),
      bytes: variant?.glb_bytes ?? stats?.file_bytes ?? 0,
      status: status?.original ?? status?.status ?? "green",
      optimized: !!variant,
    };
  });
}

/** Límite de polígonos de cada plataforma, sacado de los motivos del semáforo (o de los valores de serie). */
export function triangleLimits(asset: Pick<Asset, "kind" | "platform_status">): Partial<Record<Platform, number>> {
  const out: Partial<Record<Platform, number>> = {};
  for (const p of PLATFORM_ORDER) {
    const s = asset.platform_status[p];
    const r = [...(s?.original_reasons ?? []), ...(s?.reasons ?? [])].find((x) => x.metric === "triangles");
    out[p] = r?.limit ?? DEFAULT_TRIANGLES[asset.kind]?.[p];
  }
  return out;
}

// Los de app/assets.py (_DEFAULTS): solo para enseñar el límite cuando el semáforo está en verde y no lo trae
const DEFAULT_TRIANGLES: Partial<Record<AssetKind, Record<Platform, number>>> = {
  character: { steam: 100_000, playstation: 100_000, switch: 20_000, web: 30_000 },
  animation: { steam: 100_000, playstation: 100_000, switch: 20_000, web: 30_000 },
  prop: { steam: 20_000, playstation: 20_000, switch: 5_000, web: 8_000 },
  environment: { steam: 500_000, playstation: 500_000, switch: 100_000, web: 150_000 },
  vehicle: { steam: 120_000, playstation: 120_000, switch: 25_000, web: 40_000 },
  weapon: { steam: 15_000, playstation: 15_000, switch: 3_000, web: 5_000 },
};

/** «−48 MB de memoria» y si el detalle se sigue leyendo (lado ≥ 1K: a 720 p el arma no ocupa más de eso). */
export function memorySaving(original: AssetStats | null, optimized: AssetStats | null): { saved: number; text: string; legible: boolean } | null {
  if (!original || !optimized) return null;
  const saved = original.texture_memory - optimized.texture_memory;
  if (saved <= 0) return null;
  return { saved, text: `−${mb(saved)}`, legible: optimized.max_texture_size >= 1024 };
}

export function setLine(set: AssetSet, platform: Platform = "switch"): { text: string; ok: boolean } {
  const t = set.totals[platform];
  return { text: `${count(t.triangles)} / ${count(t.limit)} polígonos en ${PLATFORMS[platform].title}`, ok: t.status !== "red" };
}

// ---------- Densidad ----------

/** Rampa del mapa de densidad: azul (baja) → cian → verde → amarillo → rojo (alta). t en 0–1. */
export function densityColor(t: number): [number, number, number] {
  const stops: [number, [number, number, number]][] = [
    [0, [0.12, 0.35, 1]],
    [0.3, [0.1, 0.85, 0.95]],
    [0.55, [0.35, 0.9, 0.25]],
    [0.78, [1, 0.85, 0.15]],
    [1, [1, 0.2, 0.15]],
  ];
  const x = Math.min(1, Math.max(0, t));
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    const [t0, c0] = stops[i - 1];
    if (x <= t1) {
      const k = (x - t0) / (t1 - t0);
      return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k];
    }
  }
  return stops[stops.length - 1][1];
}

/** Densidad normalizada (0–1) a partir de las áreas de los triángulos: escala logarítmica entre los percentiles 5 y 95. */
export function normalizeDensity(areas: number[]): number[] {
  const logs = areas.map((a) => -Math.log(Math.max(a, 1e-12)));
  const sorted = [...logs].sort((a, b) => a - b);
  const lo = sorted[Math.floor(sorted.length * 0.05)] ?? 0;
  const hi = sorted[Math.floor(sorted.length * 0.95)] ?? 1;
  return logs.map((v) => (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0.5));
}

// ---------- Iluminación ----------

export type LightPreset = "estudio" | "mazmorra" | "exterior" | "combate";
export const LIGHTS: { key: LightPreset; label: string; exposure: number; key_light: string }[] = [
  { key: "estudio", label: "Estudio", exposure: 1.0, key_light: "#ffffff" },
  { key: "mazmorra", label: "Mazmorra", exposure: 1.15, key_light: "#a9b4ff" },
  { key: "exterior", label: "Exterior día", exposure: 0.9, key_light: "#fff1d6" },
  { key: "combate", label: "Combate", exposure: 1.05, key_light: "#ffb27a" },
];

// ---------- Utilidades ----------

export function count(n: number): string {
  return n.toLocaleString("es-ES", { useGrouping: n >= 1000 ? "always" : false } as Intl.NumberFormatOptions);
}

export function seconds(s: number): string {
  return `${s.toFixed(s < 10 ? 1 : 0).replace(".", ",")} s`;
}

export const ORIGINS: Record<string, string> = { blender: "Blender", cli: "la terminal (gms)", web: "la web", maya: "Maya" };

export function originLabel(origin: string | null | undefined): string {
  if (!origin) return "Origen desconocido";
  return ORIGINS[origin] ?? origin;
}
