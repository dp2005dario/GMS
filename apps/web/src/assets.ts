// Museo de assets: tipos de la API, llamadas y utilidades puras (con tests en assets.test.ts).

import { PLATFORM_ORDER, type Platform } from "./platforms";

export type Light = "green" | "amber" | "red";
export type AssetKind = "character" | "prop" | "environment" | "vehicle" | "weapon" | "animation" | "texture" | "ui" | "audio";
export type ReviewStatus = "wip" | "review" | "approved" | "changes_requested" | "in_game";

export type Reason = { metric: string; status: Light; value: number; limit: number; percent: number | null; message: string };
export type PlatformStatus = {
  status: Light;
  original: Light;
  optimized?: Light;
  reasons: Reason[];
  original_reasons?: Reason[];
};

export type AssetStats = {
  triangles: number;
  vertices: number;
  meshes: number;
  primitives: number;
  draw_calls: number;
  materials: number;
  textures: { name: string; mime: string; width: number; height: number; bytes: number; gpu_bytes: number; slots: string[] }[];
  texture_count: number;
  texture_memory: number;
  max_texture_size: number;
  bones: number;
  skins: number;
  morph_targets: number;
  animations: { name: string; duration: number; channels: number }[];
  bbox: { min: number[]; max: number[]; size: number[] } | null;
  parts?: { name: string; size: number[]; center: number[]; triangles: number }[];
  image?: { format: string; width: number; height: number; alpha: boolean; power_of_two: boolean };
  audio?: {
    format: string;
    duration: number;
    sample_rate: number;
    channels: number;
    bit_depth: number | null;
    bitrate: number | null;
    peak_db: number | null;
    leading_silence: number | null;
  };
  attributes: string[];
  extensions: string[];
  file_bytes: number;
};

export type Lod = { level: number; bytes: number; triangles: number; vertices: number };
export type AssetVariant = {
  platform: Platform;
  glb_bytes: number;
  stats: AssetStats;
  lods: Lod[];
  steps: { step: string; detail: string }[];
  warnings: string[];
  thumbnail_url: string | null;
};
export type Check = { code: string; ok: boolean; message: string };
export type Change = { metric: string; text: string };
export type Similar = { asset_id: string; name: string; slug: string; version: number; score: number };
export type AssetVersion = {
  number: number;
  status: "pending_upload" | "pending" | "ready" | "failed";
  source_format: string;
  filename: string;
  original_bytes: number;
  sha256: string;
  note: string | null;
  origin?: string | null;
  glb_bytes: number | null;
  stats: AssetStats | null;
  validation: { errors: number; warnings: number; infos: number; messages: { code: string; message: string; severity: number }[] } | null;
  checks: Check[];
  diff: Change[];
  similar: Similar[];
  error: string | null;
  created_at: string;
  processed_at: string | null;
  thumbnail_url: string | null;
  variants: AssetVariant[];
};
export type Asset = {
  id: string;
  game_id: string | null;
  name: string;
  slug: string;
  kind: AssetKind;
  tags: string[];
  description: string | null;
  license: string | null;
  author: string | null;
  source_url: string | null;
  review_status: ReviewStatus;
  current_version: number;
  platform_status: Partial<Record<Platform, PlatformStatus>>;
  created_at: string;
  updated_at: string;
  thumbnail_url: string | null;
  processing: boolean;
  score: number | null;
  owner_id?: string | null;
  stage?: number;
  stage_owners?: Record<string, string>;
  in_game_build_id?: string | null;
  arena_at?: string | null;
  /** Personas distintas que esperan a este asset (prioridad). */
  unblocks?: number;
  blocks?: string[];
};
/** Ángulo de cámara (y, si había animación, fotograma) al que apunta un comentario de revisión. */
export type Anchor = {
  camera: { position: number[]; target: number[] };
  animation?: string;
  time?: number;
  platform?: Platform | null;
  lod?: number;
  /** Punto del modelo (en sus coordenadas) donde va la marca ① ②. */
  point?: number[];
};
/** Objetivo medible de una revisión: «la hoja +20 % de largo». */
export type Goal = { part?: string | null; metric: "length" | "width" | "height" | "depth"; change: number };
export type GoalResult = {
  review_id: string;
  part: string | null;
  metric: Goal["metric"];
  requested: number;
  measured: number | null;
  met: boolean | null;
  from_version: number;
  to_version: number | null;
  before: number | null;
  after: number | null;
  body: string | null;
  author_name: string | null;
};
export type Person = { id: string; name: string; avatar: string | null };
export type Pipeline = {
  stages: { index: number; name: string; state: "done" | "current" | "next"; owner: Person | null }[];
  current: number;
  responsible: Person | null;
};
export type AssetRef = { slug: string; name: string; kind: AssetKind; review_status: ReviewStatus };
export type SetTotals = Record<Platform, { triangles: number; limit: number; status: Light }>;
export type AssetSet = {
  id: string;
  name: string;
  game_id: string | null;
  members: { slug: string; name: string; kind: AssetKind; triangles: number; thumbnail_url: string | null }[];
  totals: SetTotals;
};
export type Review = {
  id: string;
  version_number: number;
  author_name: string | null;
  author_avatar?: string | null;
  body: string | null;
  from_status: ReviewStatus | null;
  to_status: ReviewStatus | null;
  anchor: Anchor | null;
  goal?: Goal | null;
  created_at: string;
};
export type AssetDetail = Asset & {
  versions: AssetVersion[];
  reviews: Review[];
  goals?: GoalResult[];
  pipeline?: Pipeline;
  dependencies?: { blocks: AssetRef[]; blocked_by: AssetRef[] };
  sets?: AssetSet[];
  in_game_build?: { id: string; number: number; platform: string; version: string | null } | null;
};
export type AssetPage = { items: Asset[]; next_cursor: string | null; total: number };
export type AssetGroup = "models" | "texture" | "animation" | "audio" | "ui";
export type AssetFilters = {
  kind?: AssetKind;
  group?: AssetGroup;
  sort?: "recent" | "priority";
  status?: ReviewStatus;
  red?: Platform;
  game_id?: string;
  studio_wide?: boolean;
  q?: string;
};

export const KINDS: Record<AssetKind, string> = {
  character: "Personaje",
  prop: "Objeto",
  environment: "Escenario",
  vehicle: "Vehículo",
  weapon: "Arma",
  animation: "Animación",
  texture: "Textura",
  ui: "Interfaz",
  audio: "Sonido",
};
export const REVIEW: Record<ReviewStatus, string> = {
  wip: "En progreso",
  review: "En revisión",
  approved: "Aprobado",
  changes_requested: "Cambios pedidos",
  in_game: "En el juego",
};
export const LIGHT: Record<Light, string> = { green: "Cabe", amber: "Al límite", red: "Se pasa" };

export function assetQuery(filters: AssetFilters, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams(extra);
  for (const [key, value] of Object.entries(filters)) {
    if (value === undefined || value === "" || value === false) continue;
    params.set(key, String(value));
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

// ---------- Utilidades puras ----------

/** Plataformas en rojo en el ORIGINAL que la optimización dejó en verde o ámbar (lo que enseña el antes y el después). */
export function fixedByOptimization(asset: Pick<Asset, "platform_status">): Platform[] {
  return PLATFORM_ORDER.filter((p) => {
    const s = asset.platform_status[p];
    return s?.original === "red" && s.optimized !== undefined && s.optimized !== "red";
  });
}

/** El peor semáforo de todas las plataformas. */
export function worstLight(asset: Pick<Asset, "platform_status">): Light | null {
  const order: Light[] = ["green", "amber", "red"];
  let worst: Light | null = null;
  for (const p of PLATFORM_ORDER) {
    const s = asset.platform_status[p]?.status;
    if (s && (worst === null || order.indexOf(s) > order.indexOf(worst))) worst = s;
  }
  return worst;
}

/** «89.066» (separador de miles español desde 5 cifras, como en la API). */
export function count(n: number): string {
  return n >= 10_000 ? n.toLocaleString("es-ES") : String(n);
}

/** Variación en porcentaje para el antes y el después: «−99 %», «+12 %», «=». */
export function change(before: number, after: number): string {
  if (!before) return after ? "nuevo" : "=";
  const pct = Math.round(((after - before) / before) * 100);
  if (pct === 0) return "=";
  return `${pct > 0 ? "+" : "−"}${Math.abs(pct)} %`;
}

export type Credit = { author: string; license: string; source: string | null; count: number };

/** Créditos agrupados por autor y licencia, para la línea de créditos del museo (CC BY obliga a citar). */
export function credits(assets: Pick<Asset, "author" | "license" | "source_url">[]): Credit[] {
  const groups = new Map<string, Credit>();
  for (const a of assets) {
    if (!a.author && !a.license) continue;
    const key = `${a.author ?? ""}|${a.license ?? ""}`;
    const current = groups.get(key);
    if (current) current.count++;
    else groups.set(key, { author: a.author ?? "Autor desconocido", license: a.license ?? "sin licencia", source: a.source_url, count: 1 });
  }
  return [...groups.values()].sort((x, y) => y.count - x.count || x.author.localeCompare(y.author, "es"));
}

/** ¿La licencia obliga a citar al autor? (CC0 no; las CC BY sí). */
export function needsAttribution(license: string | null): boolean {
  return !!license && /\bBY\b/i.test(license);
}

/** ¿La licencia prohíbe el uso comercial? */
export function nonCommercial(license: string | null): boolean {
  return !!license && /\bNC\b/i.test(license);
}

export function seconds(s: number): string {
  return `${s.toFixed(s < 10 ? 1 : 0).replace(".", ",")} s`;
}
