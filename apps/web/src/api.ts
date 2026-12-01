import { userManager } from "./auth";
import type { Platform } from "./platforms";

export type Studio = { id: string; name: string; slug: string; role: string | null };
export type Environment = { id: string; name: "dev" | "qa" | "prod" };
export type Game = {
  id: string;
  studio_id: string;
  name: string;
  slug: string;
  engine: string | null;
  platforms: Platform[];
  environments: Environment[];
  archived_at: string | null;
};
export type Build = {
  id: string;
  number: number;
  platform: Platform;
  version: string | null;
  commit_sha: string | null;
  branch: string | null;
  status: "pending_upload" | "uploaded" | "failed";
  size_bytes: number;
  created_at: string;
  uploaded_at: string | null;
  download_url: string | null;
};
export type Parameter = {
  key: string;
  label: string;
  type: "number" | "boolean";
  unit: string | null;
  min_value: number | null;
  max_value: number | null;
  safe_min: number | null;
  safe_max: number | null;
  default_value: number | boolean;
  critical: boolean;
  description: string | null;
};
export type ConfigValues = Record<string, number | boolean>;
export type ConfigVersion = {
  id: string;
  number: number;
  values: ConfigValues;
  changes: Record<string, { from: number | boolean | null; to: number | boolean }>;
  reason: string | null;
  status: "active" | "pending" | "superseded" | "rejected";
  needs_approval_because: string | null;
  created_by: string | null;
  reviewed_by: string | null;
  created_at: string;
  activated_at: string | null;
};
export type EnvironmentConfig = {
  environment: string;
  active: ConfigVersion | null;
  values: ConfigValues;
  parameters: Parameter[];
  pending: ConfigVersion[];
};
export type Me = { id: string; email: string; display_name: string };
export type Health = { ok: boolean; services: Record<string, { ok: boolean; ms: number }> };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const user = await userManager.getUser();
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(user ? { Authorization: `Bearer ${user.access_token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const detail = typeof payload.detail === "string" ? payload.detail : "Algo ha fallado, inténtalo de nuevo";
    throw new ApiError(response.status, detail);
  }
  return response.json() as Promise<T>;
}

export const api = {
  me: () => request<Me>("GET", "/v1/me"),
  health: () => request<Health>("GET", "/health"),
  studios: () => request<Studio[]>("GET", "/v1/studios"),
  createStudio: (name: string) => request<Studio>("POST", "/v1/studios", { name }),
  games: (studioId: string, includeArchived = false) =>
    request<Game[]>("GET", `/v1/studios/${studioId}/games${includeArchived ? "?include_archived=true" : ""}`),
  updateStudio: (studioId: string, body: { name?: string; slug?: string }) =>
    request<Studio>("PATCH", `/v1/studios/${studioId}`, body),
  updateGame: (studioId: string, gameId: string, body: { name?: string; archived?: boolean }) =>
    request<Game>("PATCH", `/v1/studios/${studioId}/games/${gameId}`, body),
  createGame: (studioId: string, body: { name: string; engine?: string; platforms: Platform[] }) =>
    request<Game>("POST", `/v1/studios/${studioId}/games`, body),
  builds: (studioId: string, gameId: string) =>
    request<Build[]>("GET", `/v1/studios/${studioId}/games/${gameId}/builds?limit=50`),
  config: (s: string, g: string, env: string) =>
    request<EnvironmentConfig>("GET", `/v1/studios/${s}/games/${g}/environments/${env}/config`),
  configHistory: (s: string, g: string, env: string) =>
    request<ConfigVersion[]>("GET", `/v1/studios/${s}/games/${g}/environments/${env}/config/history`),
  changeConfig: (s: string, g: string, env: string, changes: ConfigValues, reason?: string) =>
    request<ConfigVersion>("POST", `/v1/studios/${s}/games/${g}/environments/${env}/config`, { changes, reason }),
  approveConfig: (s: string, g: string, id: string) =>
    request<ConfigVersion>("POST", `/v1/studios/${s}/games/${g}/config/${id}/approve`),
  rejectConfig: (s: string, g: string, id: string) =>
    request<ConfigVersion>("POST", `/v1/studios/${s}/games/${g}/config/${id}/reject`),
  revertConfig: (s: string, g: string, env: string, toNumber: number) =>
    request<ConfigVersion>("POST", `/v1/studios/${s}/games/${g}/environments/${env}/config/revert`, {
      to_number: toNumber,
    }),
  defineParameters: (s: string, g: string, parameters: (Omit<Parameter, "unit" | "description"> & { unit?: string | null })[]) =>
    request<Parameter[]>("PUT", `/v1/studios/${s}/games/${g}/parameters`, parameters),
  createKey: (s: string, g: string, env: string, label: string) =>
    request<{ id: string; key: string }>("POST", `/v1/studios/${s}/games/${g}/environments/${env}/keys`, { label }),
  build: (studioId: string, gameId: string, buildId: string) =>
    request<Build>("GET", `/v1/studios/${studioId}/games/${gameId}/builds/${buildId}`),
};
