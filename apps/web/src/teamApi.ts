// Llamadas a la API del equipo (separadas de team.ts, que son tipos y funciones puras con tests).

import { request } from "./api";
import type { AuditEntry, AuditFilters, ChainCheck, Invitation, InvitationCreated, InvitationPreview, Matrix, Member, Role } from "./team";

export const teamApi = {
  permissions: () => request<Matrix>("GET", "/v1/permissions"),
  members: (s: string) => request<Member[]>("GET", `/v1/studios/${s}/members`),
  updateMember: (s: string, userId: string, body: Partial<Pick<Member, "role" | "game_ids" | "expires_at" | "note">>) =>
    request<Member>("PATCH", `/v1/studios/${s}/members/${userId}`, body),
  removeMember: (s: string, userId: string) => request<void>("DELETE", `/v1/studios/${s}/members/${userId}`),
  invitations: (s: string) => request<Invitation[]>("GET", `/v1/studios/${s}/invitations`),
  invite: (
    s: string,
    body: { role: Role; game_ids?: string[] | null; access_until?: string | null; expires_in_hours: number; note?: string },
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
};
