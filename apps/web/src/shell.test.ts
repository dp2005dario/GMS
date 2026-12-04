import { describe, expect, it } from "vitest";

import {
  addNotice,
  badge,
  markAllRead,
  MAX_NOTICES,
  PERSON_COLORS,
  personColor,
  SCREENS,
  screenFor,
  screenShortcut,
  shortcutLabel,
} from "./shell";

describe("pantallas", () => {
  it("cada pestaña tiene su pantalla y el pipeline dice «Del commit al jugador»", () => {
    expect(new Set(SCREENS.map((s) => s.tab)).size).toBe(SCREENS.length);
    expect(screenFor("builds").subtitle).toBe("Del commit al jugador");
    expect(screenFor("assets").title).toBe("Assets del juego");
  });
});

describe("atajos", () => {
  it("Ctrl en Windows y ⌘ en Mac", () => {
    expect(shortcutLabel("K", "Win32")).toBe("Ctrl K");
    expect(shortcutLabel("K", "MacIntel")).toBe("⌘K");
  });
});

describe("colores de persona", () => {
  it("son estables y nunca colores de estado", () => {
    expect(personColor("Noelia")).toBe(personColor("Noelia"));
    const estados = ["#5CC8FF", "#B7F36B", "#FF7A59", "#8B7BFF"];
    for (const c of PERSON_COLORS) expect(estados).not.toContain(c.toUpperCase());
  });
});

describe("avisos", () => {
  const at = "2026-12-04T12:00:00Z";
  it("el contador es coral solo si hay un problema sin leer", () => {
    let list = addNotice([], { id: 1, tone: "growing", text: "v1.4.2 al 50 %", at });
    expect(badge(list)).toEqual({ count: 1, tone: "info" });
    list = addNotice(list, { id: 2, tone: "problem", text: "Revertida", at });
    expect(badge(list)).toEqual({ count: 2, tone: "problem" });
    expect(list[0].id).toBe(2);
    expect(badge(markAllRead(list))).toBeNull();
  });
  it("guarda como mucho los últimos", () => {
    let list: ReturnType<typeof addNotice> = [];
    for (let i = 0; i < MAX_NOTICES + 5; i++) list = addNotice(list, { id: i, tone: "info", text: String(i), at });
    expect(list).toHaveLength(MAX_NOTICES);
    expect(list[0].id).toBe(MAX_NOTICES + 4);
  });
});

describe("atajos de pantalla", () => {
  it("G y la letra llevan a la pantalla; sin G, nada", () => {
    expect(screenShortcut("g", "l")?.tab).toBe("liveops");
    expect(screenShortcut("G", "A")?.tab).toBe("assets");
    expect(screenShortcut(null, "l")).toBeNull();
    expect(screenShortcut("g", "z")).toBeNull();
    expect(new Set(SCREENS.map((s) => s.key)).size).toBe(SCREENS.length);
  });
});
