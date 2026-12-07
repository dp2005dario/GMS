// Llamadas a la API del museo de assets (separadas de assets.ts, que son tipos y funciones puras con tests).

import { ApiError, request } from "./api";
import {
  assetQuery,
  type Anchor,
  type Asset,
  type AssetDetail,
  type AssetFilters,
  type AssetPage,
  type AssetRef,
  type AssetSet,
  type Goal,
  type Review,
  type ReviewStatus,
} from "./assets";
import { accessToken } from "./auth";
import type { Platform } from "./platforms";

export const assetsApi = {
  list: (studio: string, filters: AssetFilters, cursor?: string) =>
    request<AssetPage>("GET", `/v1/studios/${studio}/assets${assetQuery(filters, { limit: "48", ...(cursor ? { cursor } : {}) })}`),
  search: (studio: string, q: string, filters: AssetFilters) =>
    request<AssetPage>("GET", `/v1/studios/${studio}/assets/search${assetQuery({ kind: filters.kind, game_id: filters.game_id }, { q, limit: "48" })}`),
  get: (studio: string, ref: string) => request<AssetDetail>("GET", `/v1/studios/${studio}/assets/${ref}`),
  similar: (studio: string, ref: string) => request<AssetPage>("GET", `/v1/studios/${studio}/assets/${ref}/similar`),
  review: (studio: string, ref: string, body: { body?: string; to_status?: ReviewStatus; anchor?: Anchor; goal?: Goal }) =>
    request<Review>("POST", `/v1/studios/${studio}/assets/${ref}/reviews`, body),
  sets: (studio: string, game?: string) =>
    request<AssetSet[]>("GET", `/v1/studios/${studio}/asset-sets${game ? `?game_id=${game}` : ""}`),
  addDependency: (studio: string, ref: string, blocks: string) =>
    request<{ blocks: AssetRef[]; blocked_by: AssetRef[] }>("POST", `/v1/studios/${studio}/assets/${ref}/dependencies`, { blocks }),
  reprocess: (
    studio: string,
    ref: string,
    version: number,
    options: { textures: boolean; lods: boolean; compress: boolean; platforms: Platform[] | null },
  ) => request<unknown>("POST", `/v1/studios/${studio}/assets/${ref}/versions/${version}/reprocess`, options),
  arena: (studio: string, ref: string, on: boolean) =>
    request<Asset>(on ? "POST" : "DELETE", `/v1/studios/${studio}/assets/${ref}/arena`),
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
