// Supervisión del estudio (pantalla 9 · B): tipos y funciones puras del simulacro, los recibos, las desviaciones y la
// limpieza del almacenamiento. Sin `window`: se prueba con vitest (las llamadas están en teamApi.ts).

import type { FloorState } from "./building";
import type { ChainCheck, Role } from "./team";

export type DrillZone = {
  key: string;
  label: string;
  state: "reachable" | "guarded" | "read" | "closed";
  can: string[];
  guarded: string[];
  scope: string | null;
};
export type Drill = {
  person: { user_id: string; name: string; avatar_url: string | null } | null;
  title: string | null;
  role: Role;
  role_label: string;
  limited: boolean;
  games: string[] | null;
  zones: DrillZone[];
  reachable: number;
  production: { alone: string[]; bounded: string[]; guarded: string[]; double_key: boolean };
  escalation: boolean;
};

export type Receipt = {
  seq: number;
  kind: "deploy" | "config" | "asset";
  title: string;
  fingerprint: string;
  state: "valid" | "superseded" | "expired" | "mismatch";
  state_text: string;
  approved_by: { user_id: string; name: string; avatar_url: string | null } | null;
  approved_at: string;
};

export type DriftItem = {
  kind: "member_added" | "member_removed" | "role_changed" | "games_changed" | "expires_changed" | "rule_changed";
  user_id: string | null;
  name: string | null;
  text: string;
  wider: boolean;
};
export type Drift = {
  agreed_at: string | null;
  agreed_by: { user_id: string; name: string; avatar_url: string | null } | null;
  items: DriftItem[];
  wider: number;
};

export type Retention = {
  keep_builds: number | null;
  simulated_keep: number;
  frees_bytes: number;
  count: number;
  builds: { id: string; game: string; platform: string; number: number; version: string | null; size_bytes: number }[];
};

/** Estados de las plantas en el simulacro: coral lo que alcanzaría la cuenta sola; gris lo protegido o solo visible. */
export function drillFloorStates(drill: Drill): Record<string, FloorState> {
  return Object.fromEntries(
    drill.zones.map((z) => [z.key, z.state === "reachable" ? "reachable" : z.state === "closed" ? "closed" : "read"]),
  );
}

/** «Podría tocar: 3 zonas · 0 en producción (doble llave ✓)» */
export function drillSummary(drill: Drill): { zones: string; production: string; safe: boolean } {
  const n = drill.reachable;
  const prod = drill.production.alone.length;
  return {
    zones: `${n} ${n === 1 ? "zona" : "zonas"}`,
    production: `${prod} en producción`,
    safe: prod === 0,
  };
}

/** El sello de la crónica: verificada, manipulada (dónde) o sin poder comprobarla. */
export function chainSeal(check: ChainCheck | null | undefined): { tone: "ok" | "broken" | "unknown"; title: string; detail: string } {
  if (!check) return { tone: "unknown", title: "Crónica sin verificar", detail: "Solo quien puede verificarla ve el sello" };
  if (check.ok)
    return {
      tone: "ok",
      title: "Registro verificado",
      detail: `Sin manipulaciones · ${check.entries} ${check.entries === 1 ? "entrada encadenada" : "entradas encadenadas"}`,
    };
  return {
    tone: "broken",
    title: "Registro manipulado",
    detail: `La entrada #${check.broken_at} no cuadra con su hash: alguien cambió la crónica por debajo`,
  };
}

export const RECEIPT_TONE: Record<Receipt["state"], string> = {
  valid: "Vigente",
  superseded: "Sustituido",
  expired: "Hay que aprobar de nuevo",
  mismatch: "No cuadra",
};

/** Porcentaje entero para las barras (con «<1» para lo que casi no ocupa). */
export function share(part: number, total: number): string {
  if (!total || !part) return "0";
  const p = (part / total) * 100;
  return p < 1 ? "<1" : String(Math.round(p));
}
