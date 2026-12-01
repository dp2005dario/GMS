import type { ConfigValues, Parameter } from "./api";

/** Las mismas reglas que la API, para avisar ANTES de enviar. La decisión final la toma el servidor. */
export function approvalReasons(parameters: Parameter[], current: ConfigValues, draft: ConfigValues): string[] {
  const reasons: string[] = [];
  for (const p of parameters) {
    const value = draft[p.key];
    if (value === undefined || value === current[p.key]) continue;
    if (p.critical) reasons.push(`«${p.label}» es crítico`);
    else if (typeof value === "number" && !inCorridor(p, value)) reasons.push(`«${p.label}» sale del corredor seguro`);
  }
  return reasons;
}

export function inCorridor(p: Parameter, value: number): boolean {
  return (p.safe_min === null || value >= p.safe_min) && (p.safe_max === null || value <= p.safe_max);
}

type Template = (Omit<Parameter, "unit" | "description"> & { unit?: string | null })[];
const num = (key: string, label: string, min: number, max: number, safeMin: number, safeMax: number, def: number) => ({
  key, label, type: "number" as const, min_value: min, max_value: max, safe_min: safeMin, safe_max: safeMax,
  default_value: def, critical: false,
});

/** Plantillas de las demos de GMS (coinciden con lo que lee cada juego). */
export const TEMPLATES: Record<"racing" | "dungeon", { label: string; description: string; parameters: Template }> = {
  racing: {
    label: "Carreras · Circuito Cronos",
    description: "Coches, rivales con IA, derrapes y turbo",
    parameters: [
      { ...num("top_speed", "Velocidad máxima", 120, 360, 180, 260, 220), unit: "km/h" },
      num("boost_power", "Potencia del turbo", 0, 2, 0.6, 1.3, 1),
      num("rival_count", "Rivales", 0, 9, 3, 7, 5),
      num("rival_skill", "Nivel de los rivales", 0.6, 1.15, 0.8, 1.02, 0.92),
      { key: "infinite_boost", label: "Turbo infinito", type: "boolean", min_value: null, max_value: null, safe_min: null, safe_max: null, default_value: false, critical: true },
    ],
  },
  dungeon: {
    label: "Mazmorra · Cripta Cronos",
    description: "Caballero contra oleadas de esqueletos y un jefe",
    parameters: [
      num("wave_size", "Esqueletos por oleada", 1, 16, 3, 9, 6),
      num("enemy_speed", "Velocidad de los enemigos", 0.5, 2, 0.8, 1.35, 1),
      num("hero_damage", "Daño del héroe", 5, 120, 20, 45, 30),
      num("boss_hp", "Vida del jefe", 200, 5000, 600, 1800, 1000),
      { key: "god_mode", label: "Modo dios", type: "boolean", min_value: null, max_value: null, safe_min: null, safe_max: null, default_value: false, critical: true },
    ],
  },
};

/** Compatibilidad con los tests y la API anterior: plantilla por defecto. */
export const ARENA_TEMPLATE: Template = TEMPLATES.racing.parameters;

export function stepFor(p: Parameter): number {
  const span = (p.max_value ?? 100) - (p.min_value ?? 0);
  return span <= 5 ? 0.05 : span <= 20 ? 0.5 : 1;
}
