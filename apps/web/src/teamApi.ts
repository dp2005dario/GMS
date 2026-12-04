// Llamadas a la API del equipo (separadas de team.ts, que son tipos y funciones puras con tests).

import { request } from "./api";
import type {
  AccessReview,
  AuditEntry,
  AuditFilters,
  ChainCheck,
  Connection,
  Guard,
  Invitation,
  InvitationCreated,
  InvitationPreview,
  Kit,
  Matrix,
  Member,
  Offboarding,
  Role,
  StorageUsage,
} from "./team";

export const teamApi = {
  permissions: () => request<Matrix>("GET", "/v1/permissions"),
  members: (s: string) => request<Member[]>("GET", `/v1/studios/${s}/members`),
  updateMember: (
    s: string,
    userId: string,
    body: Partial<Pick<Member, "role" | "game_ids" | "expires_at" | "note" | "title" | "task">>,
  ) =>
    request<Member>("PATCH", `/v1/studios/${s}/members/${userId}`, body),
  removeMember: (s: string, userId: string) => request<void>("DELETE", `/v1/studios/${s}/members/${userId}`),
  invitations: (s: string) => request<Invitation[]>("GET", `/v1/studios/${s}/invitations`),
  invite: (
    s: string,
    body: {
      role: Role;
      game_ids?: string[] | null;
      access_until?: string | null;
      expires_in_hours: number;
      note?: string;
      task?: string;
      email?: string;
    },
  ) => request<InvitationCreated>("POST", `/v1/studios/${s}/invitations`, body),
  revoke: (s: string, id: string) => request<Invitation>("DELETE", `/v1/studios/${s}/invitations/${id}`),
  preview: (token: string) => request<InvitationPreview>("POST", "/v1/invitations/preview", { token }),
  accept: (token: string) => request<{ id: string; slug: string; name: string; role: Role }>("POST", "/v1/invitations/accept", { token }),
  audit: (s: string, filters: AuditFilters) => {
    const params = new URLSearchParams({ limit: "50" });
    for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== "") params.set(k, String(v));
    return request<AuditEntry[]>("GET", `/v1/studios/${s}/audit?${params}`);
  },
  verify: (s: string) => request<ChainCheck>("GET", `/v1/studios/${s}/audit/verify`),
  // Personas y accesos (bloque 6.4)
  presence: () => request<{ presence: string | null; until: string | null }>("GET", "/v1/me/presence"),
  setPresence: (status: string | null) =>
    request<{ presence: string | null; until: string | null }>("PUT", "/v1/me/presence", { status }),
  kit: (s: string, role?: Role) => request<Kit>("GET", `/v1/studios/${s}/kit${role ? `?role=${role}` : ""}`),
  markStep: (s: string, step: string, done: boolean) => request<Kit>("PUT", `/v1/studios/${s}/kit/${step}`, { done }),
  review: (s: string) => request<AccessReview>("GET", `/v1/studios/${s}/access-review`),
  reviewed: (s: string, userId: string) => request<void>("POST", `/v1/studios/${s}/members/${userId}/reviewed`),
  offboarding: (s: string, userId: string) => request<Offboarding>("GET", `/v1/studios/${s}/members/${userId}/offboarding`),
  offboard: (s: string, userId: string, reassignTo: string | null) =>
    request<void>("POST", `/v1/studios/${s}/members/${userId}/offboarding`, { reassign_to: reassignTo }),
  guard: (s: string) => request<Guard>("GET", `/v1/studios/${s}/guard`),
  setRule: (s: string, action: string, approvals: number) =>
    request<{ action: string; approvals: number }>("PUT", `/v1/studios/${s}/guard/${action}`, { approvals }),
  approveDeploy: (s: string, gameId: string, env: string, rolloutId: string, approve: boolean) =>
    request<unknown>("POST", `/v1/studios/${s}/games/${gameId}/environments/${env}/deploys/rollouts/${rolloutId}/approval`, {
      approve,
    }),
  approveConfig: (s: string, gameId: string, versionId: string, approve: boolean) =>
    request<unknown>("POST", `/v1/studios/${s}/games/${gameId}/config/${versionId}/${approve ? "approve" : "reject"}`),
  storage: (s: string) => request<StorageUsage>("GET", `/v1/studios/${s}/storage`),
  connections: (s: string) => request<{ connections: Connection[] }>("GET", `/v1/studios/${s}/connections`),
};
