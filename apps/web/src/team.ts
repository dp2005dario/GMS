// Equipo: tipos y utilidades puras (con tests en team.test.ts). Las llamadas a la API están en teamApi.ts.

export type Role = "owner" | "admin" | "developer" | "qa" | "artist" | "viewer";
export const ROLE_ORDER: Role[] = ["owner", "admin", "developer", "qa", "artist", "viewer"];

export type Member = {
  user_id: string;
  name: string;
  email: string;
  avatar_url?: string | null;
  role: Role;
  expires_at: string | null;
  game_ids: string[] | null;
  games: string[] | null;
  note: string | null;
  title?: string | null;
  task?: string | null;
  presence?: "available" | "busy" | "away" | null;
  deliveries?: number;
  invited_by: string | null;
  joined_at: string;
  status: "active" | "expired";
  you: boolean;
};
export type Invitation = {
  id: string;
  role: Role;
  game_ids: string[] | null;
  games: string[] | null;
  access_until: string | null;
  expires_at: string;
  note: string | null;
  task?: string | null;
  sent_to?: string | null;
  sent_at?: string | null;
  created_by: string | null;
  created_at: string;
  accepted_by: string | null;
  accepted_at: string | null;
  revoked_at: string | null;
  status: "pending" | "accepted" | "revoked" | "expired";
};
export type InvitationCreated = Invitation & {
  token: string;
  path: string;
  email_status?: "sent" | "failed" | "disabled" | "demo" | "none";
};
export type InvitationPreview = {
  studio: string;
  role: Role;
  role_label: string;
  games: string[] | null;
  access_until: string | null;
  expires_at: string;
  invited_by: string | null;
  note: string | null;
  status: Invitation["status"];
  demo: boolean;
};
export type Matrix = {
  roles: { key: Role; label: string; description: string }[];
  permissions: { key: string; group: string; label: string; roles: Role[]; for_passes: boolean }[];
  pass_roles: Role[];
  zones: { key: string; label: string; description: string; permissions: string[] }[];
};

// ---------- Personas y accesos (bloque 6.4) ----------

export type Person = { user_id: string; name: string; avatar_url: string | null };
export type GuardRule = {
  action: string;
  label: string;
  description: string;
  approvals: number;
  configurable: boolean;
  approver_roles: string[];
};
export type PendingApproval = {
  kind: "deploy" | "config";
  action: string;
  id: string;
  title: string;
  detail: string;
  platform: string | null;
  game_id: string;
  game_slug: string | null;
  env: string | null;
  created_at: string;
  requested_by: Person | null;
  approvers: Person[];
  can_approve: boolean;
};
export type Guard = { rules: GuardRule[]; pending: PendingApproval[]; can_edit: boolean };
export type ReviewItem =
  | {
      kind: "unused";
      user_id: string;
      name: string;
      avatar_url: string | null;
      role: Role;
      zones: string[];
      zone_labels: string[];
      suggestion: Role | null;
      suggestion_label: string | null;
    }
  | { kind: "expiring"; user_id: string; name: string; avatar_url: string | null; expires_at: string };
export type AccessReview = { unused: number; expiring: number; items: ReviewItem[] };
export type Kit = {
  role: Role;
  role_label: string;
  zones: { key: string; label: string; state: "open" | "read" | "closed" }[];
  connections: { name: string; detail: string }[];
  steps: { key: string; label: string; detail: string; auto: boolean; done: boolean }[];
  done: number;
  total: number;
  template: boolean;
};
export type Offboarding = {
  user_id: string;
  name: string;
  role: Role;
  assets: { id: string; name: string; review_status: string }[];
  invitations: number;
  pending_approvals: boolean;
  reassign_to: (Person & { role: Role })[];
  keeps: string[];
};
export type StorageUsage = {
  used_bytes: number;
  quota_bytes: number;
  by_type: { key: string; label: string; bytes: number }[];
  measured_at: string;
};
export type Connection = { key: string; label: string; breaks: string; state: "ok" | "down" | "off"; ms: number | null };
export type AuditEntry = {
  seq: number;
  actor_id: string | null;
  actor_name: string | null;
  actor_avatar?: string | null;
  action: string;
  resource_type: string;
  resource_id: string | null;
  data: Record<string, unknown>;
  created_at: string;
  hash: string;
};
export type ChainCheck = { ok: boolean; entries: number; broken_at: number | null; head: string | null };
export type AuditFilters = { action?: string; actor_id?: string; before?: number };

// ---------- Utilidades puras ----------

const DAY = 86_400_000;

/** «hasta el 16 dic» · «caduca mañana» · «caducó hace 3 días» · null si no tiene fecha. */
export function accessLabel(until: string | null, now: Date = new Date()): string | null {
  if (!until) return null;
  const end = new Date(until);
  const days = Math.round((end.getTime() - now.getTime()) / DAY);
  if (end <= now) {
    const ago = Math.max(1, -days);
    return ago === 1 ? "caducó ayer" : `caducó hace ${ago} días`;
  }
  if (days <= 0) return "caduca hoy";
  if (days === 1) return "caduca mañana";
  return `hasta el ${end.toLocaleDateString("es-ES", { day: "numeric", month: "short" }).replace(".", "")}`;
}

/** ¿Puede quien gestiona (con su rol) tocar a este miembro? Las mismas reglas que la API. */
export function canEdit(actor: Role | null, target: Member): boolean {
  if (!actor || target.you) return false;
  if (actor !== "owner" && actor !== "admin") return false;
  return target.role !== "owner" || actor === "owner";
}

/** Roles que se pueden dar: un admin no nombra propietarios; un pase por juegos, solo roles de trabajo. */
export function grantableRoles(actor: Role | null, matrix: Matrix | null, limited: boolean): Role[] {
  const roles = limited && matrix ? matrix.pass_roles : ROLE_ORDER;
  return roles.filter((r) => r !== "owner" || actor === "owner");
}

/** Filtros de la crónica: prefijos de acción. */
export const AUDIT_FILTERS: { label: string; prefix: string }[] = [
  { label: "Todo", prefix: "" },
  { label: "Equipo", prefix: "member." },
  { label: "Invitaciones", prefix: "invitation." },
  { label: "Juegos", prefix: "game." },
  { label: "Builds", prefix: "build." },
  { label: "Despliegues", prefix: "deploy." },
  { label: "LiveOps", prefix: "config." },
  { label: "QA", prefix: "bug." },
  { label: "Assets", prefix: "asset." },
  { label: "Estudio", prefix: "studio." },
];

const ROLE_WORD: Record<string, string> = {
  owner: "propietario",
  admin: "administrador",
  developer: "desarrollo",
  qa: "QA",
  artist: "arte",
  viewer: "lectura",
};

/** Una entrada de la crónica en una frase («invitó a alguien como QA»). Lo desconocido sale con su código. */
export function describe(entry: Pick<AuditEntry, "action" | "data">): string {
  const d = entry.data as Record<string, unknown>;
  const role = typeof d.role === "string" ? ROLE_WORD[d.role] ?? d.role : "";
  const name = typeof d.name === "string" ? d.name : "";
  switch (entry.action) {
    case "studio.created":
      return `creó el estudio «${name}»`;
    case "studio.updated":
      return "cambió el nombre o el identificador del estudio";
    case "game.created":
      return `conectó el juego «${name}»`;
    case "game.renamed":
      return `renombró el juego «${name}»`;
    case "game.archived":
      return `archivó el juego «${name}»`;
    case "game.restored":
      return `recuperó el juego «${name}»`;
    case "api_key.created":
      return `creó una clave de juego${d.environment ? ` para ${d.environment}` : ""}`;
    case "api_key.revoked":
      return "revocó una clave de juego";
    case "member.joined":
      return `entró en el equipo como ${role}${d.games ? " (pase de freelance)" : ""}`;
    case "member.updated": {
      const changes = (d.changes ?? {}) as Record<string, { to: unknown }>;
      const parts = [];
      if (changes.role) parts.push(`ahora es ${ROLE_WORD[String(changes.role.to)] ?? changes.role.to}`);
      if (changes.expires_at) parts.push(changes.expires_at.to ? "nueva fecha de fin" : "sin fecha de fin");
      if (changes.game_ids) parts.push(changes.game_ids.to ? "otros juegos" : "todos los juegos");
      return `cambió el acceso de ${name}${parts.length ? `: ${parts.join(", ")}` : ""}`;
    }
    case "member.removed":
      return `quitó a ${name} del equipo`;
    case "member.left":
      return "salió del equipo";
    case "member.offboarded":
      return `aplicó la salida segura a ${name}${d.assets ? ` (sus ${d.assets} assets pasan a ${d.to})` : ""}`;
    case "member.pass_expired":
      return `caducó el pase de ${name}${d.assets ? `: sus ${d.assets} entregas pasan a ${d.to}` : ""}`;
    case "access.agreed": {
      const accepted = Array.isArray(d.accepted) ? d.accepted.length : 0;
      return accepted
        ? `dio por buenos los accesos de ahora (aceptó ${accepted} ${accepted === 1 ? "cambio" : "cambios"})`
        : "dio por buenos los accesos de ahora";
    }
    case "retention.changed":
      return d.to ? `fijó conservar ${d.to} builds por juego y plataforma` : "quitó la regla de conservación de builds";
    case "storage.cleaned":
      return `liberó ${d.count} ${d.count === 1 ? "build antigua" : "builds antiguas"} (se conservan ${d.keep} por plataforma)`;
    case "guard.rule_changed":
      return `cambió la regla «${d.label ?? d.action}»: ${d.to === 2 ? "doble llave" : "una llave"}`;
    case "deploy.requested":
      return `pidió publicar ${d.version ?? "una versión"} en producción (espera la segunda llave)`;
    case "deploy.approved":
      return `dio la segunda llave a ${d.version ?? "un lanzamiento"} en producción`;
    case "deploy.rejected":
      return `rechazó publicar ${d.version ?? "un lanzamiento"} en producción`;
    case "invitation.created":
      return `creó una invitación como ${role}${d.note ? ` («${d.note}»)` : ""}`;
    case "invitation.revoked":
      return `revocó una invitación como ${role}`;
    case "build.registered":
    case "build.uploaded":
      return `subió la build #${d.number ?? "?"}${d.platform ? ` (${d.platform})` : ""}`;
    case "build.rejected":
      return "rechazó una build (no coincide lo subido)";
    case "deploy.started":
      return "lanzó un despliegue gradual";
    case "deploy.released":
      return "publicó una versión";
    case "bug.reported":
      return "recibió un bug desde el juego";
    case "bug.status_changed":
      return `cambió el estado de un bug${d.to ? ` a «${d.to}»` : ""}`;
    case "bug.transcribed":
      return "transcribió la nota de voz de un bug";
    case "asset_budget.changed":
      return "cambió un presupuesto de assets";
    case "asset_budget.reset":
      return "volvió al presupuesto por defecto";
    case "config.changed":
      return "cambió la configuración en vivo";
    case "config.proposed":
      return "propuso un cambio crítico (espera la segunda llave)";
    case "config.approved":
      return "aprobó un cambio de configuración";
    case "config.reverted":
      return "revirtió la configuración";
    case "asset.created":
      return `subió el asset «${name}»`;
    case "asset.uploaded":
      return `subió una versión nueva de «${name}»`;
    case "asset.processed":
      return `«${name}» quedó procesado`;
    case "asset.commented":
      return `comentó en «${name}»`;
    case "asset.review_status_changed":
      return `cambió la revisión de «${name}»`;
    default:
      return entry.action;
  }
}

/** URL completa del enlace de invitación para copiarla. */
export function invitationUrl(path: string, origin: string = window.location.origin): string {
  return `${origin}${path}`;
}
