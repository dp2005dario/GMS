// Edificio del estudio (pantalla 9): plantas, simulador de accesos y comparación de roles.
// Datos y funciones puras con tests (building.test.ts). El estado de cada planta sale de la matriz que sirve la API
// (`GET /v1/permissions`), la misma tabla con la que la API decide: lo que se ilumina es lo que se aplica.

import type { Matrix, Member, Role } from "./team";

export type ZoneState = "open" | "read" | "closed";
/** En el edificio, además: alcanzable en el simulacro de cuenta comprometida (coral) */
export type FloorState = ZoneState | "reachable";
export type Zone = Matrix["zones"][number];

/** ¿Tiene este rol el permiso? Un pase (limitado a algunos juegos) solo tiene lo marcado como «pase». */
export function allowedIn(matrix: Matrix, key: string, role: Role, limited = false): boolean {
  const p = matrix.permissions.find((x) => x.key === key);
  return Boolean(p && p.roles.includes(role) && (p.for_passes || !limited));
}

/** open: la abre · read: la ve sin cambiar nada · closed: ni la ve. Igual que `zone_state` de la API. */
export function zoneState(matrix: Matrix, zone: Zone, role: Role, limited = false): ZoneState {
  if (zone.permissions.some((k) => allowedIn(matrix, k, role, limited))) return "open";
  return allowedIn(matrix, "games.view", role, limited) ? "read" : "closed";
}

export function zoneStates(matrix: Matrix, role: Role, limited = false): Record<string, ZoneState> {
  return Object.fromEntries(matrix.zones.map((z) => [z.key, zoneState(matrix, z, role, limited)]));
}

/** «Arte → Administración: + aprobar assets, + …». Lo que gana y lo que pierde quien pasa de un rol a otro. */
export function compareRoles(matrix: Matrix, from: Role, to: Role): { gained: string[]; lost: string[] } {
  const has = (r: Role) => new Set(matrix.permissions.filter((p) => p.roles.includes(r)).map((p) => p.key));
  const a = has(from);
  const b = has(to);
  const label = (k: string) => matrix.permissions.find((p) => p.key === k)?.label ?? k;
  return {
    gained: [...b].filter((k) => !a.has(k)).map(label),
    lost: [...a].filter((k) => !b.has(k)).map(label),
  };
}

/** Planta en la que trabaja cada rol. Quien solo lee no tiene sala (está «de visita»). */
export const HOME_FLOOR: Record<Role, string | null> = {
  owner: "produccion",
  admin: "produccion",
  developer: "programacion",
  artist: "arte",
  qa: "qa",
  viewer: null,
};

/** Las personas de cada planta (solo con el acceso en vigor). Los pases van a la planta de su rol. */
export function peopleByFloor(members: Member[], zones: Zone[]): Record<string, Member[]> {
  const out: Record<string, Member[]> = Object.fromEntries(zones.map((z) => [z.key, []]));
  for (const m of members) {
    const floor = HOME_FLOOR[m.role];
    if (m.status === "active" && floor && out[floor]) out[floor].push(m);
  }
  return out;
}

/** Ascensor con teclado: ↑ sube una planta (las plantas van de arriba abajo), ↓ baja, Inicio/Fin a los extremos. */
export function elevatorKey(keys: string[], current: string | null, key: string): string | null {
  if (keys.length === 0) return null;
  const i = current ? keys.indexOf(current) : -1;
  switch (key) {
    case "ArrowUp":
      return keys[i <= 0 ? 0 : i - 1];
    case "ArrowDown":
      return keys[i < 0 ? 0 : Math.min(keys.length - 1, i + 1)];
    case "Home":
      return keys[0];
    case "End":
      return keys[keys.length - 1];
    default:
      return null;
  }
}

export const PRESENCE_LABEL: Record<string, string> = {
  available: "En línea",
  busy: "Ocupado",
  away: "Ausente",
};

/** «18,4 GB» · «950 MB» · «12 KB». */
export function formatBytes(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = n;
  let u = 0;
  while (value >= 1024 && u < units.length - 1) {
    value /= 1024;
    u += 1;
  }
  const digits = value >= 100 || u === 0 ? 0 : 1;
  return `${value.toLocaleString("es-ES", { maximumFractionDigits: digits, minimumFractionDigits: 0 })} ${units[u]}`;
}

export type Selection = { kind: "role"; role: Role } | { kind: "person"; member: Member };

/** Rol y si es pase de lo elegido en el simulador (una persona con pase solo tiene lo de los pases). */
export function selectionAccess(sel: Selection): { role: Role; limited: boolean } {
  return sel.kind === "role" ? { role: sel.role, limited: false } : { role: sel.member.role, limited: Boolean(sel.member.game_ids) };
}
