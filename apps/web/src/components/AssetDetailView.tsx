import { useEffect, useRef, useState, type RefObject } from "react";

import type { Studio } from "../api";
import { assetsApi } from "../assetsApi";
import {
  change,
  count,
  KINDS,
  LIGHT,
  needsAttribution,
  nonCommercial,
  REVIEW,
  seconds,
  type Anchor,
  type AssetDetail,
  type AssetStats,
  type AssetVariant,
  type AssetVersion,
  type Light,
  type Review,
  type ReviewStatus,
} from "../assets";
import { humanBytes, relativeTime } from "../format";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "../platforms";
import AssetViewer, { type ViewerHandle, type ViewerInfo } from "./AssetViewer";
import { Avatar } from "./Avatar";
import { PlatformLogo } from "./PlatformLogo";
import { can } from "../permissions";

type Notify = (tone: "stable" | "problem" | "info" | "growing", text: string) => void;
type Props = {
  studio: Studio;
  slug: string;
  refreshKey: number;
  onBack: () => void;
  onOpen: (slug: string) => void;
  notify: Notify;
};

/** Ficha de un asset: visor 3D, semáforo por plataforma, antes y después de optimizar, versiones y revisión. */
export default function AssetDetailView({ studio, slug, refreshKey, onBack, onOpen, notify }: Props) {
  const [asset, setAsset] = useState<AssetDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [versionNumber, setVersionNumber] = useState<number | null>(null);
  const [view, setView] = useState<Platform | null>(null); // null = el original
  const [lod, setLod] = useState(0);
  const [wireframe, setWireframe] = useState(false);
  const [animation, setAnimation] = useState<string | null>(null);
  const [frozenAt, setFrozenAt] = useState<number | null>(null);
  const [info, setInfo] = useState<ViewerInfo | null>(null);
  const viewer = useRef<ViewerHandle>(null);

  const load = () =>
    assetsApi
      .get(studio.id, slug)
      .then((a) => (setAsset(a), setError(null)))
      .catch((e) => setError(e.message));

  useEffect(() => {
    setAsset(null);
    setVersionNumber(null);
    setView(null);
    setLod(0);
    setAnimation(null);
    setFrozenAt(null);
    load();
  }, [studio.id, slug, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mientras se procesa una versión, se consulta cada pocos segundos
  useEffect(() => {
    if (!asset?.processing) return;
    const timer = window.setTimeout(load, 3000);
    return () => window.clearTimeout(timer);
  }, [asset]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p className="status problem">{error}</p>;
  if (!asset) return <p className="muted">Cargando el asset…</p>;

  const ready = asset.versions.filter((v) => v.status === "ready");
  const version = asset.versions.find((v) => v.number === (versionNumber ?? asset.current_version)) ?? ready[0] ?? asset.versions[0];
  const variants = new Map(version?.variants.map((v) => [v.platform, v]) ?? []);
  const variant = view ? variants.get(view) : undefined;
  const isCurrent = version?.number === asset.current_version;

  const lookFrom = (review: Review) => {
    const a = review.anchor;
    if (!a) return;
    if (review.version_number !== version?.number) setVersionNumber(review.version_number);
    setView(a.platform && variants.has(a.platform) ? a.platform : null);
    setLod(a.lod ?? 0);
    setAnimation(a.animation ?? null);
    setFrozenAt(a.animation ? (a.time ?? 0) : null);
    // La cámara se mueve cuando el visor ya tiene el modelo: un instante después
    window.setTimeout(() => viewer.current?.lookFrom(a), 50);
  };

  return (
    <div className="asset-detail">
      <div className="asset-detail-head">
        <button className="ghost-button" onClick={onBack}>
          ← Museo
        </button>
        <div className="asset-title">
          <h2>{asset.name}</h2>
          <span className="muted">
            {KINDS[asset.kind]} · {asset.slug} · v{asset.current_version || "—"}
          </span>
        </div>
        <span className={`badge review-${asset.review_status}`}>{REVIEW[asset.review_status]}</span>
      </div>

      <div className="asset-columns">
        <div className="asset-left">
          {version?.status === "ready" ? (
            <>
              <div className="viewer-toolbar">
                <div className="segmented" role="group" aria-label="Qué versión ver">
                  <button className={view === null ? "active" : ""} onClick={() => (setView(null), setLod(0))}>
                    Original
                  </button>
                  {PLATFORM_ORDER.filter((p) => variants.has(p)).map((p) => (
                    <button key={p} className={view === p ? "active" : ""} onClick={() => setView(p)} title={`Optimizado para ${PLATFORMS[p].title}`}>
                      <PlatformLogo platform={p} size={13} /> {PLATFORMS[p].title}
                    </button>
                  ))}
                </div>
                {variant && (
                  <div className="segmented" role="group" aria-label="Nivel de detalle">
                    {variant.lods.map((l) => (
                      <button key={l.level} className={lod === l.level ? "active" : ""} onClick={() => setLod(l.level)} title={`${count(l.triangles)} triángulos`}>
                        LOD{l.level}
                      </button>
                    ))}
                  </div>
                )}
                <label className="toggle">
                  <input type="checkbox" checked={wireframe} onChange={(e) => setWireframe(e.target.checked)} /> Alambre
                </label>
                {info && info.animations.length > 0 && (
                  <select
                    value={animation ?? ""}
                    onChange={(e) => (setAnimation(e.target.value || null), setFrozenAt(null))}
                    aria-label="Animación"
                  >
                    <option value="">Sin animación</option>
                    {info.animations.map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <AssetViewer
                ref={viewer}
                studioId={studio.id}
                slug={asset.slug}
                version={version.number}
                platform={variant ? view : null}
                lod={variant ? lod : 0}
                wireframe={wireframe}
                animation={animation}
                frozenAt={frozenAt}
                onInfo={setInfo}
              />
              <p className="viewer-caption muted">
                {info ? `${count(info.triangles)} triángulos en pantalla` : " "}
                {frozenAt !== null && animation && (
                  <>
                    {" "}
                    · «{animation}» parada en {seconds(frozenAt)}{" "}
                    <button className="link" onClick={() => setFrozenAt(null)}>
                      reanudar
                    </button>
                  </>
                )}
              </p>
              {variant && version.stats && <BeforeAfter version={version} variant={variant} />}
            </>
          ) : (
            <div className="viewer viewer-empty">
              {version?.status === "failed" ? (
                <p className="status problem">No se pudo procesar: {version.error}</p>
              ) : (
                <p className="muted">
                  <span className="spinner" /> GMS está procesando esta versión: ficha técnica, miniatura y versiones optimizadas…
                </p>
              )}
            </div>
          )}
        </div>

        <div className="asset-right">
          <PlatformTable asset={asset} variants={variants} isCurrent={isCurrent} studioId={studio.id} notify={notify} version={version} />
          <CreditsCard asset={asset} />
          {version?.similar.length > 0 && (
            <div className="notice warn">
              <strong>¿Duplicado?</strong> Se ve casi igual que{" "}
              {version.similar.map((s, i) => (
                <span key={s.asset_id}>
                  {i > 0 && ", "}
                  <button className="link" onClick={() => onOpen(s.slug)}>
                    {s.name}
                  </button>{" "}
                  ({Math.round(s.score * 100)} %)
                </span>
              ))}
              . Antes de seguir, mira si ya teníais este modelo.
            </div>
          )}
          {version?.stats && <Facts stats={version.stats} version={version} />}
          <Versions asset={asset} selected={version?.number ?? null} onSelect={(n) => (setVersionNumber(n), setView(null), setLod(0))} />
          <Reviews
            asset={asset}
            studioId={studio.id}
            permissions={studio}
            viewer={viewer}
            onLookFrom={lookFrom}
            onChanged={load}
            notify={notify}
          />
        </div>
      </div>
    </div>
  );
}

function Dot({ light }: { light: Light | undefined }) {
  return <span className={`dot-light ${light ?? "none"}`} title={light ? LIGHT[light] : "Sin datos"} />;
}

function PlatformTable({
  asset,
  variants,
  isCurrent,
  studioId,
  version,
  notify,
}: {
  asset: AssetDetail;
  variants: Map<Platform, AssetVariant>;
  isCurrent: boolean;
  studioId: string;
  version: AssetVersion | undefined;
  notify: Notify;
}) {
  const download = async (platform?: Platform) => {
    try {
      const link = await assetsApi.download(studioId, asset.slug, { version: version?.number, platform });
      window.location.href = link.url;
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  };
  return (
    <section className="asset-card-box">
      <span className="eyebrow">Presupuesto por plataforma{isCurrent ? "" : " (de la versión actual)"}</span>
      <table className="platform-table">
        <tbody>
          {PLATFORM_ORDER.map((p) => {
            const s = asset.platform_status[p];
            const v = variants.get(p);
            const reason = s?.reasons[0]?.message ?? (s?.optimized ? `Antes: ${s.original_reasons?.[0]?.message ?? "se pasaba"}` : "Dentro del presupuesto");
            return (
              <tr key={p}>
                <td>
                  <PlatformLogo platform={p} size={16} /> {PLATFORMS[p].title}
                </td>
                <td className="lights">
                  {s?.optimized ? (
                    <>
                      <Dot light={s.original} /> → <Dot light={s.optimized} />
                    </>
                  ) : (
                    <Dot light={s?.status} />
                  )}
                </td>
                <td className="reason">{s ? reason : "Aún sin procesar"}</td>
                <td>
                  {version?.status === "ready" && (
                    <button className="link" onClick={() => download(v ? p : undefined)} title={v ? `Versión optimizada para ${PLATFORMS[p].title}` : "Ya cabe: el modelo procesado"}>
                      Bajar{v ? ` (${humanBytes(v.glb_bytes)})` : ""}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function BeforeAfter({ version, variant }: { version: AssetVersion; variant: AssetVariant }) {
  const before = version.stats!;
  const after = variant.stats;
  const rows: [string, number, number, (n: number) => string][] = [
    ["Triángulos", before.triangles, after.triangles, count],
    ["Vértices", before.vertices, after.vertices, count],
    ["Materiales", before.materials, after.materials, String],
    ["Memoria de texturas", before.texture_memory, after.texture_memory, humanBytes],
    ["Textura más grande", before.max_texture_size, after.max_texture_size, (n) => `${n} px`],
    ["Tamaño del archivo", before.file_bytes, after.file_bytes, humanBytes],
  ];
  return (
    <section className="asset-card-box before-after">
      <span className="eyebrow">
        Antes y después · <PlatformLogo platform={variant.platform} size={12} /> {PLATFORMS[variant.platform].title}
      </span>
      <div className="before-after-shots">
        <figure>
          {version.thumbnail_url && <img src={version.thumbnail_url} alt="Original" />}
          <figcaption>Original</figcaption>
        </figure>
        <figure>
          {variant.thumbnail_url && <img src={variant.thumbnail_url} alt="Optimizado" />}
          <figcaption>Optimizado</figcaption>
        </figure>
      </div>
      <table className="facts-table">
        <thead>
          <tr>
            <th />
            <th>Original</th>
            <th>Optimizado</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, b, a, fmt]) => (
            <tr key={label}>
              <td className="muted">{label}</td>
              <td>{fmt(b)}</td>
              <td>{fmt(a)}</td>
              <td className={a < b ? "good" : a > b ? "bad" : "muted"}>{change(b, a)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ol className="steps">
        {variant.steps.map((s, i) => (
          <li key={i}>{s.detail}</li>
        ))}
      </ol>
      {variant.warnings.map((w) => (
        <p key={w} className="notice warn">
          {w}
        </p>
      ))}
    </section>
  );
}

function CreditsCard({ asset }: { asset: AssetDetail }) {
  if (!asset.author && !asset.license) return null;
  return (
    <section className="asset-card-box credits-card">
      <span className="eyebrow">Créditos y licencia</span>
      <p>
        {asset.author ?? "Autor desconocido"} ·{" "}
        <span className={needsAttribution(asset.license) ? "license by" : "license"}>{asset.license ?? "sin licencia"}</span>
        {asset.source_url && (
          <>
            {" "}
            ·{" "}
            <a href={asset.source_url} target="_blank" rel="noreferrer">
              fuente
            </a>
          </>
        )}
      </p>
      {needsAttribution(asset.license) && <p className="muted">La licencia obliga a citar al autor allí donde se use el modelo.</p>}
      {nonCommercial(asset.license) && <p className="notice warn">Licencia no comercial: vale para la demo y el portfolio, no para un juego que se venda.</p>}
      {asset.description && <p className="muted">{asset.description}</p>}
      {asset.tags.length > 0 && (
        <p className="tags">
          {asset.tags.map((t) => (
            <span key={t} className="chip">
              {t}
            </span>
          ))}
        </p>
      )}
    </section>
  );
}

function Facts({ stats, version }: { stats: AssetStats; version: AssetVersion }) {
  const size = stats.bbox?.size.map((n) => n.toFixed(2).replace(".", ",")).join(" × ");
  return (
    <section className="asset-card-box">
      <span className="eyebrow">Ficha técnica · v{version.number}</span>
      <dl className="qa-facts">
        <dt>Geometría</dt>
        <dd>
          {count(stats.triangles)} triángulos · {count(stats.vertices)} vértices · {stats.draw_calls} llamadas de dibujo
        </dd>
        <dt>Materiales</dt>
        <dd>
          {stats.materials} · {stats.texture_count} texturas ({humanBytes(stats.texture_memory)} en GPU, hasta {stats.max_texture_size} px)
        </dd>
        <dt>Esqueleto</dt>
        <dd>{stats.bones ? `${stats.bones} huesos` : "sin esqueleto"}</dd>
        <dt>Animaciones</dt>
        <dd>{stats.animations.length ? stats.animations.map((a) => `${a.name} (${seconds(a.duration)})`).join(", ") : "ninguna"}</dd>
        {size && (
          <>
            <dt>Tamaño</dt>
            <dd>{size} m</dd>
          </>
        )}
        <dt>Archivo</dt>
        <dd>
          {version.filename} · {humanBytes(version.original_bytes)} · {version.source_format.toUpperCase()}
        </dd>
        {version.validation && (
          <>
            <dt>Validador Khronos</dt>
            <dd>
              {version.validation.errors} errores · {version.validation.warnings} avisos
            </dd>
          </>
        )}
      </dl>
      <ul className="checks">
        {version.checks.map((c) => (
          <li key={c.code} className={c.ok ? "ok" : "warn"}>
            {c.ok ? "✓" : "!"} {c.message}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Versions({ asset, selected, onSelect }: { asset: AssetDetail; selected: number | null; onSelect: (n: number) => void }) {
  return (
    <section className="asset-card-box">
      <span className="eyebrow">Versiones</span>
      <ol className="versions">
        {asset.versions.map((v) => (
          <li key={v.number} className={v.number === selected ? "active" : ""}>
            <button className="link" onClick={() => onSelect(v.number)} disabled={v.status !== "ready"}>
              v{v.number}
            </button>
            <span className="muted">
              {" "}
              · {v.status === "ready" ? relativeTime(v.created_at) : v.status === "failed" ? "falló" : "procesando…"}
              {v.number === asset.current_version && " · actual"}
            </span>
            {v.note && <p>{v.note}</p>}
            {v.diff.length > 0 && (
              <p className="diff">
                {v.diff.map((d) => (
                  <span key={d.text} className="chip">
                    {d.text}
                  </span>
                ))}
              </p>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

function Reviews({
  asset,
  studioId,
  permissions,
  viewer,
  onLookFrom,
  onChanged,
  notify,
}: {
  asset: AssetDetail;
  studioId: string;
  permissions: Pick<Studio, "permissions">;
  viewer: RefObject<ViewerHandle | null>;
  onLookFrom: (r: Review) => void;
  onChanged: () => void;
  notify: Notify;
}) {
  const [body, setBody] = useState("");
  const [anchored, setAnchored] = useState(true);
  const [busy, setBusy] = useState(false);
  const canComment = can(permissions, "assets.comment");
  const canApprove = can(permissions, "assets.approve");
  const canSubmit = can(permissions, "assets.upload");

  const send = async (to_status?: ReviewStatus) => {
    if (!body.trim() && !to_status) return;
    setBusy(true);
    try {
      const anchor: Anchor | undefined = anchored && body.trim() ? (viewer.current?.anchor() ?? undefined) : undefined;
      await assetsApi.review(studioId, asset.slug, { body: body.trim() || undefined, to_status, anchor });
      setBody("");
      notify("stable", to_status ? `«${asset.name}»: ${REVIEW[to_status].toLowerCase()}` : "Comentario publicado");
      onChanged();
    } catch (e) {
      notify("problem", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="asset-card-box">
      <span className="eyebrow">Revisión</span>
      <ol className="reviews">
        {asset.reviews.map((r) => (
          <li key={r.id}>
            <div className="review-head">
              <Avatar name={r.author_name ?? "?"} photo={r.author_avatar} size={24} />
              <strong>{r.author_name ?? "Alguien"}</strong>
              <span className="muted">
                v{r.version_number} · {relativeTime(r.created_at)}
              </span>
              {r.to_status && <span className={`badge review-${r.to_status}`}>{REVIEW[r.to_status]}</span>}
            </div>
            {r.body && <p>{r.body}</p>}
            {r.anchor && (
              <button className="link" onClick={() => onLookFrom(r)}>
                👁 Ver desde aquí{r.anchor.animation ? ` («${r.anchor.animation}» en ${seconds(r.anchor.time ?? 0)})` : ""}
              </button>
            )}
          </li>
        ))}
        {asset.reviews.length === 0 && <li className="muted">Nadie lo ha revisado todavía.</li>}
      </ol>
      {canComment && (
        <div className="review-form">
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Escribe un comentario: «la capa atraviesa la espada al atacar»…"
            rows={3}
          />
          <label className="toggle">
            <input type="checkbox" checked={anchored} onChange={(e) => setAnchored(e.target.checked)} /> Anclar a la vista actual
            (cámara y fotograma)
          </label>
          <div className="review-actions">
            <button className="secondary small" disabled={busy || !body.trim()} onClick={() => send()}>
              Comentar
            </button>
            {canSubmit && asset.review_status !== "review" && asset.review_status !== "approved" && (
              <button className="secondary small" disabled={busy || asset.current_version === 0} onClick={() => send("review")}>
                Mandar a revisión
              </button>
            )}
            {canApprove && asset.review_status !== "changes_requested" && (
              <button className="ghost-button" disabled={busy || !body.trim()} title="Explica qué hay que cambiar en el comentario" onClick={() => send("changes_requested")}>
                Pedir cambios
              </button>
            )}
            {canApprove && asset.review_status !== "approved" && (
              <button className="primary small" disabled={busy || asset.current_version === 0} onClick={() => send("approved")}>
                Aprobar
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
