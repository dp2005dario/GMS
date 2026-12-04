// Llamadas a la API del museo de assets (separadas de assets.ts, que son tipos y funciones puras con tests).

import { ApiError } from "./api";
import { assetQuery, type Anchor, type AssetDetail, type AssetFilters, type AssetPage, type Review, type ReviewStatus } from "./assets";
import { accessToken, isDemo, renewDemo } from "./auth";
import type { Platform } from "./platforms";

async function request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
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
  if (response.status === 401 && !retried && isDemo() && (await renewDemo())) return request(method, path, body, true);
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new ApiError(response.status, typeof payload.detail === "string" ? payload.detail : "Algo ha fallado, inténtalo de nuevo");
  }
  return response.json() as Promise<T>;
}

export const assetsApi = {
  list: (studio: string, filters: AssetFilters, cursor?: string) =>
    request<AssetPage>("GET", `/v1/studios/${studio}/assets${assetQuery(filters, { limit: "48", ...(cursor ? { cursor } : {}) })}`),
  search: (studio: string, q: string, filters: AssetFilters) =>
    request<AssetPage>("GET", `/v1/studios/${studio}/assets/search${assetQuery({ kind: filters.kind, game_id: filters.game_id }, { q, limit: "48" })}`),
  get: (studio: string, ref: string) => request<AssetDetail>("GET", `/v1/studios/${studio}/assets/${ref}`),
  similar: (studio: string, ref: string) => request<AssetPage>("GET", `/v1/studios/${studio}/assets/${ref}/similar`),
  review: (studio: string, ref: string, body: { body?: string; to_status?: ReviewStatus; anchor?: Anchor }) =>
    request<Review>("POST", `/v1/studios/${studio}/assets/${ref}/reviews`, body),
  download: (studio: string, ref: string, opts: { version?: number; platform?: Platform; original?: boolean }) =>
    request<{ url: string; filename: string; bytes: number; kind: string; version: number }>(
      "GET",
      `/v1/studios/${studio}/assets/${ref}/download${assetQuery({}, Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined && v !== false).map(([k, v]) => [k, String(v)])))}`,
    ),
};

/** Descarga el GLB para el visor (pasa por la API, con el token: el almacenamiento no necesita CORS). */
export async function fetchModel(
  studio: string,
  ref: string,
  opts: { version: number; platform?: Platform | null; lod?: number },
  signal?: AbortSignal,
): Promise<ArrayBuffer> {
  const params: Record<string, string> = { version: String(opts.version) };
  if (opts.platform) {
    params.platform = opts.platform;
    params.lod = String(opts.lod ?? 0);
  }
  const token = await accessToken();
  const response = await fetch(`/api/v1/studios/${studio}/assets/${ref}/model${assetQuery({}, params)}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal,
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new ApiError(response.status, typeof payload.detail === "string" ? payload.detail : "No se pudo cargar el modelo");
  }
  return response.arrayBuffer();
}
