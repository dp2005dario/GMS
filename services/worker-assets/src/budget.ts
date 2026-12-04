/**
 * Presupuestos por plataforma. La fuente de verdad de los semáforos es la API (Python): aquí solo se decide
 * qué plataformas necesitan una variante optimizada y hasta dónde hay que recortar.
 */

export const PLATFORMS = ["steam", "playstation", "switch", "web"] as const;
export type Platform = (typeof PLATFORMS)[number];

export interface Budget {
  max_triangles: number;
  max_vertices: number;
  max_materials: number;
  /** Memoria estimada de las texturas en la GPU, en bytes (con mipmaps). */
  max_texture_memory: number;
  /** Lado mayor de la textura más grande, en píxeles. */
  max_texture_size: number;
  max_bones: number;
  max_file_bytes: number;
}

export interface BudgetStats {
  triangles: number;
  vertices: number;
  materials: number;
  texture_memory: number;
  max_texture_size: number;
  bones: number;
  file_bytes: number;
}

/** Qué cifra se compara con qué límite; el orden es el de los motivos que se enseñan. */
export const CHECKS: [keyof BudgetStats, keyof Budget][] = [
  ["triangles", "max_triangles"],
  ["vertices", "max_vertices"],
  ["materials", "max_materials"],
  ["texture_memory", "max_texture_memory"],
  ["max_texture_size", "max_texture_size"],
  ["bones", "max_bones"],
  ["file_bytes", "max_file_bytes"],
];

/** Métricas que se pasan del límite (lo que pone una plataforma en rojo). */
export function overBudget(stats: BudgetStats, budget: Budget): (keyof BudgetStats)[] {
  return CHECKS.filter(([metric, limit]) => stats[metric] > budget[limit]).map(([metric]) => metric);
}

/**
 * Objetivo de la optimización: el 75 % del límite. Así el resultado queda en verde (el ámbar empieza en el 80 %)
 * y el estudio tiene margen para pequeños cambios sin volver a pasarse.
 */
export const TARGET_FRACTION = 0.75;
