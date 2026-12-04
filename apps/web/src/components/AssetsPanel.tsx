import { lazy, Suspense, useEffect, useState } from "react";

import type { Game, Studio } from "../api";
import { assetsApi } from "../assetsApi";
import {
  credits,
  fixedByOptimization,
  KINDS,
  needsAttribution,
  REVIEW,
  type Asset,
  type AssetFilters,
  type AssetKind,
  type ReviewStatus,
} from "../assets";
import { relativeTime } from "../format";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "../platforms";
import { PlatformLogo } from "./PlatformLogo";

// La ficha lleva el visor 3D (Three.js): se descarga solo al abrir un asset
const AssetDetailView = lazy(() => import("./AssetDetailView"));

type Notify = (tone: "stable" | "problem" | "info" | "growing", text: string) => void;
type Props = {
  studio: Studio;
  game: Game;
  refreshKey: number;
  selected: string | null;
  onSelect: (slug: string | null) => void;
  notify: Notify;
};

/** Museo de assets: los modelos 3D del estudio con su semáforo por plataforma. (Interfaz provisional, fase 6.) */
export function AssetsPanel({ studio, game, refreshKey, selected, onSelect, notify }: Props) {
  const [scope, setScope] = useState<"game" | "studio">("game");
  const [kind, setKind] = useState<AssetKind | "">("");
  const [status, setStatus] = useState<ReviewStatus | "">("");
  const [red, setRed] = useState<Platform | "">("");
  const [text, setText] = useState("");
  const [search, setSearch] = useState<string | null>(null);
  const [page, setPage] = useState<{ items: Asset[]; total: number; next: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filters: AssetFilters = {
    kind: kind || undefined,
    status: status || undefined,
    red: red || undefined,
    game_id: scope === "game" ? game.id : undefined,
  };
  const key = JSON.stringify([filters, search]);

  useEffect(() => {
    let alive = true;
    const load = search ? assetsApi.search(studio.id, search, filters) : assetsApi.list(studio.id, filters);
    load
      .then((p) => alive && (setPage({ items: p.items, total: p.total, next: p.next_cursor }), setError(null)))
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [studio.id, key, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mientras haya algo procesándose, se refresca solo (el worker tarda de segundos a un minuto)
  const processing = page?.items.some((a) => a.processing) ?? false;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!processing) return;
    const timer = window.setTimeout(() => setTick((t) => t + 1), 4000);
    return () => window.clearTimeout(timer);
  }, [processing, tick]);
  useEffect(() => {
    if (tick === 0) return;
    const load = search ? assetsApi.search(studio.id, search, filters) : assetsApi.list(studio.id, filters);
    load.then((p) => setPage({ items: p.items, total: p.total, next: p.next_cursor })).catch(() => undefined);
  }, [tick]); // eslint-disable-line react-hooks/exhaustive-deps

  const more = async () => {
    if (!page?.next) return;
    const next = await assetsApi.list(studio.id, filters, page.next);
    setPage({ items: [...page.items, ...next.items], total: next.total, next: next.next_cursor });
  };

  if (selected) {
    return (
      <Suspense fallback={<p className="muted">Abriendo el visor 3D…</p>}>
        <AssetDetailView studio={studio} slug={selected} refreshKey={refreshKey} onBack={() => onSelect(null)} onOpen={onSelect} notify={notify} />
      </Suspense>
    );
  }

  const list = page?.items ?? [];
  return (
    <div className="museum">
      <div className="museum-toolbar">
        <div className="segmented">
          <button className={scope === "game" ? "active" : ""} onClick={() => setScope("game")}>
            {game.name}
          </button>
          <button className={scope === "studio" ? "active" : ""} onClick={() => setScope("studio")}>
            Todo el estudio
          </button>
        </div>
        <form
          className="museum-search"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(text.trim().length >= 2 ? text.trim() : null);
          }}
        >
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Busca como lo dirías: «cofre del tesoro dorado», «soldado con casco»…"
            aria-label="Buscar assets en lenguaje natural"
          />
          {search ? (
            <button type="button" className="ghost-button" onClick={() => (setSearch(null), setText(""))}>
              Quitar búsqueda
            </button>
          ) : (
            <button type="submit" className="primary small">
              Buscar con IA
            </button>
          )}
        </form>
      </div>
      <div className="museum-filters">
        <select value={kind} onChange={(e) => setKind(e.target.value as AssetKind | "")} aria-label="Tipo">
          <option value="">Todos los tipos</option>
          {Object.entries(KINDS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value as ReviewStatus | "")} aria-label="Revisión" disabled={!!search}>
          <option value="">Cualquier revisión</option>
          {Object.entries(REVIEW).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <span className="muted">Se pasa en</span>
        <div className="segmented">
          {PLATFORM_ORDER.map((p) => (
            <button
              key={p}
              className={red === p ? "active red-filter" : ""}
              disabled={!!search}
              title={`Solo los que siguen en rojo en ${PLATFORMS[p].title}`}
              onClick={() => setRed(red === p ? "" : p)}
            >
              <PlatformLogo platform={p} size={14} />
            </button>
          ))}
        </div>
        {page && (
          <span className="muted museum-count">
            {search ? `${list.length} resultados para «${search}»` : `${page.total} assets`}
          </span>
        )}
      </div>

      {error && <p className="status problem">{error}</p>}
      {page === null && !error && <p className="muted">Cargando el museo…</p>}
      {page && list.length === 0 && (
        <div className="empty">
          <strong>{search || kind || status || red ? "Nada con esos filtros" : "El museo está vacío"}</strong>
          <p className="muted">
            Sube un modelo desde la terminal: <code>gms asset push modelo.glb --kind character</code>
          </p>
        </div>
      )}
      <div className="museum-grid">
        {list.map((a) => (
          <AssetCard key={a.id} asset={a} onOpen={() => onSelect(a.slug)} />
        ))}
      </div>
      {page?.next && !search && (
        <button className="ghost-button museum-more" onClick={more}>
          Ver más
        </button>
      )}
      <Credits items={list} />
    </div>
  );
}

function AssetCard({ asset, onOpen }: { asset: Asset; onOpen: () => void }) {
  const fixed = fixedByOptimization(asset);
  return (
    <button className="asset-card" onClick={onOpen}>
      <span className="asset-thumb">
        {asset.thumbnail_url ? <img src={asset.thumbnail_url} alt="" loading="lazy" /> : <span className="asset-thumb-empty" />}
        {asset.processing && (
          <span className="asset-processing">
            <span className="spinner" /> Procesando
          </span>
        )}
        {asset.score !== null && <span className="asset-score">{Math.round(asset.score * 100)}</span>}
      </span>
      <span className="asset-body">
        <strong>{asset.name}</strong>
        <span className="muted">
          {KINDS[asset.kind]} · v{asset.current_version || 1} · {relativeTime(asset.updated_at)}
        </span>
        <span className="asset-lights">
          {PLATFORM_ORDER.map((p) => {
            const s = asset.platform_status[p];
            return (
              <span key={p} className={`asset-light ${s?.status ?? "none"}`} title={lightTitle(p, asset)}>
                <PlatformLogo platform={p} size={13} />
              </span>
            );
          })}
        </span>
        <span className="asset-tags">
          <span className={`badge review-${asset.review_status}`}>{REVIEW[asset.review_status]}</span>
          {fixed.length > 0 && <span className="badge optimized">Optimizado</span>}
        </span>
      </span>
    </button>
  );
}

function lightTitle(p: Platform, asset: Asset): string {
  const s = asset.platform_status[p];
  if (!s) return `${PLATFORMS[p].title}: aún sin procesar`;
  const reason = s.reasons[0]?.message;
  if (s.original === "red" && s.optimized && s.optimized !== "red") return `${PLATFORMS[p].title}: se pasaba; la versión optimizada cabe`;
  return `${PLATFORMS[p].title}: ${reason ?? "dentro del presupuesto"}`;
}

/** Créditos de los modelos que se ven: CC BY obliga a citar al autor, y se cita a todos. */
function Credits({ items }: { items: Asset[] }) {
  const list = credits(items);
  if (list.length === 0) return null;
  return (
    <footer className="museum-credits">
      <span className="eyebrow">Créditos de los modelos</span>
      <p>
        {list.map((c, i) => (
          <span key={`${c.author}${c.license}`}>
            {i > 0 && " · "}
            {c.source ? (
              <a href={c.source} target="_blank" rel="noreferrer">
                {c.author}
              </a>
            ) : (
              c.author
            )}{" "}
            <span className={needsAttribution(c.license) ? "license by" : "license"}>{c.license}</span>
            {c.count > 1 && <span className="muted"> ×{c.count}</span>}
          </span>
        ))}
      </p>
    </footer>
  );
}
