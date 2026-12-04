// Marco común de la app (fase 6): pantallas de un juego, atajos, colores de persona y avisos.
// Datos y funciones puras: se prueban con vitest y no tocan `window` (ver «Lecciones» en CLAUDE.md).

import type { GameTab } from "./components/GameView";

export type ScreenIcon = "pipeline" | "rocket" | "gamepad" | "bug" | "city" | "cube";

/** `key`: atajo «G + tecla» para ir a la pantalla (como en Linear; no choca con los atajos del navegador). */
export type Screen = { tab: GameTab; title: string; subtitle: string; icon: ScreenIcon; key: string };

/** Las pantallas de un juego, con el título y el subtítulo de las imágenes asentadas (corregidos). */
export const SCREENS: readonly Screen[] = [
  { tab: "builds", title: "Pipeline de Build", subtitle: "Del commit al jugador", icon: "pipeline", key: "B" },
  {
    tab: "deploys",
    title: "Despliegues y versiones",
    subtitle: "Controla tus lanzamientos en todas las plataformas",
    icon: "rocket",
    key: "D",
  },
  { tab: "liveops", title: "LiveOps", subtitle: "Configura tu juego en vivo", icon: "gamepad", key: "L" },
  { tab: "qa", title: "Time-Travel QA", subtitle: "Revive el instante exacto de cada fallo", icon: "bug", key: "Q" },
  { tab: "telemetry", title: "Telemetría y jugadores", subtitle: "La ciudad de tu juego, en tiempo real", icon: "city", key: "T" },
  { tab: "assets", title: "Assets del juego", subtitle: "Revisión y optimización del arte", icon: "cube", key: "A" },
];

export function screenFor(tab: GameTab): Screen {
  return SCREENS.find((s) => s.tab === tab) ?? SCREENS[0];
}

/** «Ctrl K» en Windows y Linux, «⌘K» en Mac (las imágenes enseñan la versión de Mac). */
export function shortcutLabel(key: string, platform: string): string {
  return /mac|iphone|ipad/i.test(platform) ? `⌘${key}` : `Ctrl ${key}`;
}

/**
 * Colores de persona (cursores, iniciales, avatares sin foto). Nunca colores de estado:
 * ni cian, ni lima, ni coral, ni el violeta de las acciones.
 */
export const PERSON_COLORS = ["#F4A6CD", "#F2DA8B", "#E6E8EE", "#D9C3A5", "#D8B4E2"] as const;

export function personColor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return PERSON_COLORS[hash % PERSON_COLORS.length];
}

// ---------- Avisos (campana) ----------

export type Tone = "stable" | "growing" | "problem" | "info";
export type Notice = { id: number; tone: Tone; text: string; at: string; read: boolean };

export const MAX_NOTICES = 30;

/** Añade un aviso al principio y se queda con los últimos `MAX_NOTICES`. */
export function addNotice(list: Notice[], notice: Omit<Notice, "read">): Notice[] {
  return [{ ...notice, read: false }, ...list].slice(0, MAX_NOTICES);
}

export function markAllRead(list: Notice[]): Notice[] {
  return list.some((n) => !n.read) ? list.map((n) => ({ ...n, read: true })) : list;
}

/** Contador de la campana: coral solo si hay algún problema sin leer (coral = problema). */
export function badge(list: Notice[]): { count: number; tone: "problem" | "info" } | null {
  const unread = list.filter((n) => !n.read);
  if (unread.length === 0) return null;
  return { count: unread.length, tone: unread.some((n) => n.tone === "problem") ? "problem" : "info" };
}

/** Atajo de dos teclas «G, letra»: devuelve la pantalla si la tecla anterior fue G (sin modificadores). */
export function screenShortcut(previous: string | null, key: string): Screen | null {
  if (previous?.toLowerCase() !== "g") return null;
  return SCREENS.find((s) => s.key.toLowerCase() === key.toLowerCase()) ?? null;
}
