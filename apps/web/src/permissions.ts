// Qué puede hacer la persona en un estudio. La lista llega de la API (`permissions` de cada estudio), calculada con
// la misma tabla que aplica (services/api/app/permissions.py): la web no repite listas de roles.

export const PERMISSIONS = [
  "games.view",
  "games.manage",
  "builds.upload",
  "deploys.operate",
  "deploys.promote",
  "deploys.approve",
  "liveops.change",
  "liveops.approve",
  "liveops.keys",
  "qa.triage",
  "assets.upload",
  "assets.comment",
  "assets.approve",
  "assets.budgets",
  "studio.edit",
  "studio.rules",
  "audit.view",
  "audit.verify",
  "team.view",
  "team.invite",
  "team.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export function can(studio: { permissions?: string[] } | null | undefined, permission: Permission): boolean {
  return Boolean(studio?.permissions?.includes(permission));
}
