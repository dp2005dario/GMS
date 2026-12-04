import { accessToken, isDemo, renewDemo } from "./auth";
import type { Platform } from "./platforms";

export type Studio = {
  id: string;
  name: string;
  slug: string;
  role: string | null;
  /** Si es un pase de freelance: hasta cuándo y para qué juegos (null = sin límite). */
  access_until?: string | null;
  game_ids?: string[] | null;
  /** Lo que puedes hacer aquí (claves de permiso); ver permissions.ts. */
  permissions?: string[];
};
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
  /** purged: liberada por una regla de conservación (el archivo ya no está; sigue en el historial) */
  status: "pending_upload" | "uploaded" | "failed" | "purged";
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
export type BugReport = {
  id: string;
  game_id: string;
  number: number;
  title: string;
  description: string | null;
  severity: "low" | "medium" | "high" | "critical";
  status: "open" | "resolved" | "wont_fix";
  environment: string;
  reporter: string | null;
  config_version: number | null;
  game_kind: string | null;
  frames: number;
  replay_hash: string;
  client: Record<string, string | number | boolean>;
  created_at: string;
  closed_at: string | null;
  screenshot_url: string | null;
  voice_url: string | null;
  voice_seconds: number | null;
  transcript: string | null;
  transcript_lang: string | null;
  transcript_status: "none" | "pending" | "done" | "failed";
};
export type DeployBuild = { id: string; number: number; version: string | null; platform: Platform; label: string };
export type VersionHealth = {
  version: string;
  sessions: number;
  errors: number;
  events: number;
  fps: number | null;
  error_rate: number | null;
};
export type RolloutCheck = {
  at: string;
  stage: number;
  percent: number;
  canary: VersionHealth;
  baseline: VersionHealth | Record<string, never>;
  verdict: "healthy" | "unhealthy" | "insufficient";
  action: "none" | "advance" | "complete" | "rollback";
  reasons: string[];
};
export type Rollout = {
  id: string;
  platform: Platform;
  /** awaiting: lanzamiento a prod esperando la segunda llave (guardián de producción) */
  status: "awaiting" | "running" | "paused" | "completed" | "rolled_back" | "cancelled";
  stages: number[];
  stage: number;
  percent: number;
  bake_seconds: number;
  thresholds: Record<string, number>;
  stage_started_at: string;
  reason: string | null;
  created_at: string;
  finished_at: string | null;
  build: DeployBuild;
  baseline: DeployBuild | null;
  checks?: RolloutCheck[];
  created_by?: string | null;
  approved_by?: string | null;
};
export type DeployOverview = {
  env: string;
  platforms: { platform: Platform; stable: DeployBuild | null; rollout: Rollout | null }[];
  history: Rollout[];
};
export type RolloutHealth = {
  canary: VersionHealth;
  baseline: VersionHealth | null;
  verdict: RolloutCheck["verdict"];
  reasons: string[];
};

export type TelemetryPoint = {
  minute: string;
  players: number;
  events: number;
  fps: number | null;
  low_fps: number;
  deaths: number;
  errors: number;
};
export type Telemetry = {
  env: string;
  minutes: number;
  players_now: number;
  players_window: number;
  events_window: number;
  fps_avg: number | null;
  by_type: Record<string, number>;
  series: TelemetryPoint[];
};
export type Me = {
  id: string;
  email: string;
  display_name: string;
  /** Foto de perfil servida por la API (null: iniciales sobre su color de persona) */
  avatar_url: string | null;
  avatar_source: "provider" | "upload" | "none" | null;
  /** El visitante de la demo: cuenta compartida, sin foto propia ni borrado */
  demo: boolean;
  created_at: string;
};
export type StudioRef = { id: string; name: string };
export type DeletionPlan = { studios_deleted: StudioRef[]; studios_left: StudioRef[]; blockers: StudioRef[] };
export type Health = { ok: boolean; services: Record<string, { ok: boolean; ms: number }> };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const token = await accessToken();
  const response = await fetch(`/api${path}`, {
    method,
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  // En la demo, un 401 suele ser un pase emitido antes de reiniciar la API: se pide otro y se reintenta
  if (response.status === 401 && !retried && isDemo()) {
    if (await renewDemo()) return request<T>(method, path, body, true);
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const detail = typeof payload.detail === "string" ? payload.detail : "Algo ha fallado, inténtalo de nuevo";
    throw new ApiError(response.status, detail);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  me: () => request<Me>("GET", "/v1/me"),
  removeAvatar: () => request<Me>("DELETE", "/v1/me/avatar"),
  deletionPlan: () => request<DeletionPlan>("GET", "/v1/me/deletion"),
  deleteAccount: () => request<void>("DELETE", "/v1/me"),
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
  reports: (s: string, g: string, status?: BugReport["status"]) =>
    request<BugReport[]>("GET", `/v1/studios/${s}/games/${g}/reports${status ? `?status=${status}` : ""}`),
  report: (s: string, g: string, n: number) => request<BugReport>("GET", `/v1/studios/${s}/games/${g}/reports/${n}`),
  replay: <T,>(s: string, g: string, n: number) => request<T>("GET", `/v1/studios/${s}/games/${g}/reports/${n}/replay`),
  updateReport: (s: string, g: string, n: number, status: BugReport["status"]) =>
    request<BugReport>("PATCH", `/v1/studios/${s}/games/${g}/reports/${n}`, { status }),
  deploys: (s: string, g: string, env: string) =>
    request<DeployOverview>("GET", `/v1/studios/${s}/games/${g}/environments/${env}/deploys`),
  startRollout: (
    s: string,
    g: string,
    env: string,
    body: { build_number: number; stages: number[]; bake_seconds: number; reason?: string },
  ) => request<Rollout>("POST", `/v1/studios/${s}/games/${g}/environments/${env}/deploys/rollouts`, body),
  rolloutAction: (s: string, g: string, env: string, id: string, action: "pause" | "resume" | "promote" | "rollback") =>
    request<Rollout>("POST", `/v1/studios/${s}/games/${g}/environments/${env}/deploys/rollouts/${id}/${action}`),
  rolloutHealth: (s: string, g: string, env: string, id: string) =>
    request<RolloutHealth>("GET", `/v1/studios/${s}/games/${g}/environments/${env}/deploys/rollouts/${id}/health`),
  telemetry: (s: string, g: string, env: string, minutes = 60) =>
    request<Telemetry>("GET", `/v1/studios/${s}/games/${g}/telemetry?env=${env}&minutes=${minutes}`),
  build: (studioId: string, gameId: string, buildId: string) =>
    request<Build>("GET", `/v1/studios/${studioId}/games/${gameId}/builds/${buildId}`),
};
