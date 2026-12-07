/**
 * Revisión automática al subir: lo que un director técnico mira antes de aceptar un modelo.
 * Pivote, escala, transformaciones sin aplicar y nombres. No bloquea nada: avisa.
 */

import { Document } from "@gltf-transform/core";

import type { Stats } from "./stats.js";

export type ModelKind = "character" | "prop" | "environment" | "vehicle" | "weapon" | "animation";
export type Kind = ModelKind | "texture" | "ui" | "audio";
export const KINDS: Kind[] = ["character", "prop", "environment", "vehicle", "weapon", "animation", "texture", "ui", "audio"];

export interface Check {
  code:
    | "pivot"
    | "scale"
    | "transforms"
    | "names"
    | "validation"
    | "animation"
    | "power_of_two"
    | "alpha"
    | "format"
    | "sample_rate"
    | "clipping"
    | "silence";
  ok: boolean;
  message: string;
}

/** Tamaños razonables (lado mayor, en metros) por tipo de asset. */
const SCALE: Record<ModelKind, [number, number]> = {
  character: [0.3, 6],
  animation: [0.3, 6],
  prop: [0.02, 10],
  environment: [0.5, 2000],
  vehicle: [0.5, 30],
  weapon: [0.05, 4],
};

const KIND_NAME: Record<ModelKind, string> = {
  character: "un personaje",
  animation: "un personaje animado",
  prop: "un objeto",
  environment: "un escenario",
  vehicle: "un vehículo",
  weapon: "un arma",
};

const m = (v: number) => `${v.toLocaleString("es-ES", { maximumFractionDigits: 2 })} m`;

export function runChecks(document: Document, stats: Stats, kind: ModelKind): Check[] {
  const checks: Check[] = [];
  if (kind === "animation") {
    const clips = stats.animations;
    const longest = clips.reduce((max, a) => Math.max(max, a.duration), 0);
    checks.push({
      code: "animation",
      ok: clips.length > 0 && stats.skins > 0,
      message:
        clips.length === 0
          ? "No lleva ninguna animación: exporta con «Animaciones» marcado"
          : stats.skins === 0
            ? "Las animaciones no mueven ningún esqueleto (sin skin)"
            : `${clips.length} ${clips.length === 1 ? "animación" : "animaciones"} («${clips[0].name}»…), la más larga de ${longest.toLocaleString("es-ES")} s, ${stats.bones} huesos`,
    });
  }
  const bbox = stats.bbox;
  if (bbox) {
    const [minX, minY, minZ] = bbox.min;
    const [sizeX, sizeY, sizeZ] = bbox.size;
    const centerX = minX + sizeX / 2;
    const centerZ = minZ + sizeZ / 2;
    const tolerance = Math.max(sizeX, sizeY, sizeZ) * 0.05;
    // Personajes, vehículos y objetos se colocan en el suelo: el pivote debe estar en la base, centrado
    if (kind !== "environment" && kind !== "weapon") {
      const onFloor = Math.abs(minY) <= tolerance;
      const centered = Math.abs(centerX) <= tolerance * 2 && Math.abs(centerZ) <= tolerance * 2;
      checks.push({
        code: "pivot",
        ok: onFloor && centered,
        message:
          onFloor && centered
            ? "Pivote en la base y centrado"
            : !onFloor
              ? `El pivote no está en la base: el punto más bajo queda a ${m(minY)} (se hundirá o flotará al colocarlo)`
              : `El pivote no está centrado (centro a ${m(centerX)}, ${m(centerZ)})`,
      });
    }
    const largest = Math.max(sizeX, sizeY, sizeZ);
    const [lo, hi] = SCALE[kind];
    let scaleMessage = `Tamaño razonable para ${KIND_NAME[kind]}: ${m(sizeX)} × ${m(sizeY)} × ${m(sizeZ)}`;
    // Si dividiendo (o multiplicando) por 100 queda bien, casi seguro es un problema de unidades
    const fits = (v: number) => v >= lo && v <= hi;
    if (largest > hi) {
      scaleMessage = `Demasiado grande para ${KIND_NAME[kind]} (${m(largest)})${fits(largest / 100) ? ": ¿exportado en centímetros?" : ""}`;
    } else if (largest < lo) {
      scaleMessage = `Demasiado pequeño para ${KIND_NAME[kind]} (${m(largest)})${fits(largest * 100) ? ": ¿exportado con escala 0,01?" : ""}`;
    }
    checks.push({ code: "scale", ok: largest >= lo && largest <= hi, message: scaleMessage });
  }

  // Transformaciones sin aplicar en los nodos raíz (escalas raras o negativas)
  const root = document.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const odd: string[] = [];
  for (const node of scene?.listChildren() ?? []) {
    const scale = node.getScale();
    const uneven = scale.some((s) => Math.abs(s - 1) > 1e-3);
    if (uneven) {
      const negative = scale.some((s) => s < 0);
      odd.push(`«${node.getName() || "sin nombre"}» (escala ${scale.map((s) => +s.toFixed(3)).join(" × ")}${negative ? ", negativa" : ""})`);
    }
  }
  checks.push({
    code: "transforms",
    ok: odd.length === 0,
    message: odd.length === 0 ? "Sin escalas sin aplicar en la raíz" : `Escala sin aplicar en ${odd.slice(0, 3).join(", ")}`,
  });

  // Nombres: lo que no tiene nombre no se puede buscar ni referenciar desde el motor
  const unnamed = [
    ["mallas", root.listMeshes()],
    ["materiales", root.listMaterials()],
    ["animaciones", root.listAnimations()],
  ]
    .map(([label, list]) => [label, (list as { getName(): string }[]).filter((p) => !p.getName()).length] as const)
    .filter(([, count]) => count > 0);
  checks.push({
    code: "names",
    ok: unnamed.length === 0,
    message: unnamed.length === 0 ? "Mallas, materiales y animaciones con nombre" : `Sin nombre: ${unnamed.map(([l, c]) => `${c} ${l}`).join(", ")}`,
  });
  return checks;
}
