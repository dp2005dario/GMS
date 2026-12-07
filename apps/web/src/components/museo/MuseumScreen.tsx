// Pantalla 7 · Assets y revisiones (fase 6, bloques 6.6 y 6.7), réplica de 07-assets-a-revision y
// 07-assets-b-optimizacion: lista de assets a la izquierda, el museo en el centro (render de Cycles con el asset en 3D
// de verdad encima) y la ficha a la derecha. «?vista=optimizacion» abre el estado B.
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import type { Game, Studio } from "../../api";
import { assetsApi, fetchModel } from "../../assetsApi";
import { REVIEW, type Asset, type AssetDetail, type AssetGroup, type ReviewStatus } from "../../assets";
import { relativeTime } from "../../format";
import {
  budgetLines,
  changedPart,
  count,
  GROUPS,
  goalText,
  is3D,
  LIGHTS,
  memorySaving,
  mb,
  originLabel,
  parseGoal,
  PHASE_COLOR,
  platformMatrix,
  setLine,
  sidePedestals,
  textureLabel,
  tour,
  triangleLimits,
  unblocksLabel,
  type LightPreset,
} from "../../museo";
import { can } from "../../permissions";
import { PLATFORM_ORDER, PLATFORMS, type Platform } from "../../platforms";
import type { AssetInfo } from "../../scene/museoEscena";
import { Avatar } from "../Avatar";
import { CheckIcon, ChevronIcon, CubeIcon, GamepadIcon, LinkIcon, MoreIcon, SearchIcon } from "../Icons";
import { PlatformLogo } from "../PlatformLogo";
import { CameraGlyph, type StageTool } from "./MuseumStage";
import { BlenderLogo, GroupIcon, LightIcon, StageIcon } from "./museoIcons";

const MuseumStage = lazy(() => import("./MuseumStage"));
const AssetDetailView = lazy(() => import("../AssetDetailView"));

type Notify = (tone: "stable" | "problem" | "info" | "growing", text: string) => void;
type Props = { studio: Studio; game: Game; refreshKey: number; notify: Notify };

const FILTERS: { key: string; label: string; status?: ReviewStatus }[] = [
  { key: "", label: "Todos los assets" },
  { key: "review", label: "En revisión", status: "review" },
  { key: "changes_requested", label: "Cambios pedidos", status: "changes_requested" },
  { key: "wip", label: "En progreso", status: "wip" },
  { key: "approved", label: "Aprobados", status: "approved" },
  { key: "in_game", label: "En el juego", status: "in_game" },
];

export default function MuseumScreen({ studio, game, refreshKey, notify }: Props) {
  const [search, setSearch] = useSearchParams();
  const selected = search.get("asset");
  const optimizeView = search.get("vista") === "optimizacion";
  const [group, setGroup] = useState<AssetGroup>("models");
  const [filter, setFilter] = useState("");
  const [query, setQuery] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const [items, setItems] = useState<Asset[] | null>(null);
  const [asset, setAsset] = useState<AssetDetail | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [compare, setCompare] = useState<number | null>(null);
  const [showCompare, setShowCompare] = useState(true);
  const [compareMode, setCompareMode] = useState<"silhouette" | "slider">("silhouette");
  const [light, setLight] = useState<LightPreset>("mazmorra");
  const [density, setDensity] = useState(false);
  const [xray, setXray] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [ruler, setRuler] = useState(false);
  const [tool, setTool] = useState<StageTool>("none");
  const [flat, setFlat] = useState(false);
  const [lod, setLod] = useState(1);
  const [info, setInfo] = useState<AssetInfo | null>(null);
  const [point, setPoint] = useState<number[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [full, setFull] = useState(false);
  const [touring, setTouring] = useState(false);
  const [options, setOptions] = useState({ textures: true, lods: true, compress: true, all: true });
  const [context, setContext] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  // Ocupa el alto que queda bajo la barra superior (como la imagen: sin scroll de página a 1440×810)
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const fit = () => el.style.setProperty("--museo-h", `${Math.max(640, window.innerHeight - el.getBoundingClientRect().top - window.scrollY - 14)}px`);
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const select = useCallback(
    (slug: string | null, extra: Record<string, string> = {}) => {
      const next = new URLSearchParams(search);
      if (slug) next.set("asset", slug);
      else next.delete("asset");
      for (const [k, v] of Object.entries(extra)) (v ? next.set(k, v) : next.delete(k));
      setSearch(next, { replace: true });
    },
    [search, setSearch],
  );
  const setView = (b: boolean) => select(selected, { vista: b ? "optimizacion" : "" });

  // Lista: por prioridad (lo que necesita decisión y lo que más gente desbloquea, primero)
  const status = FILTERS.find((f) => f.key === filter)?.status;
  useEffect(() => {
    let alive = true;
    const load = query
      ? assetsApi.search(studio.id, query, {}).then((p) => p.items.filter((a) => groupOf(a) === group))
      : assetsApi.list(studio.id, { group, sort: "priority", status }).then((p) => p.items);
    load.then((list) => alive && setItems(list)).catch((e) => alive && (setItems([]), notify("problem", e.message)));
    return () => {
      alive = false;
    };
  }, [studio.id, group, status, query, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sin asset elegido: el primero de la lista (el que más prisa corre)
  const current = selected ?? items?.[0]?.slug ?? null;
  const loadDetail = useCallback(() => {
    if (!current) return Promise.resolve();
    return assetsApi.get(studio.id, current).then((a) => {
      setAsset(a);
      const ready = a.versions.filter((v) => v.status === "ready").map((v) => v.number);
      setVersion((v) => (v && ready.includes(v) && a.slug === asset?.slug ? v : (ready[0] ?? null)));
      const previous = ready.find((n) => n < (ready[0] ?? 0)) ?? null;
      setCompare((c) => (c && ready.includes(c) && a.slug === asset?.slug ? c : previous));
    });
  }, [studio.id, current]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setPoint(null);
    setInfo(null);
    loadDetail().catch((e) => notify("problem", e.message));
  }, [current, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Recorrido: pasa por lo que necesita decisión hoy, un asset cada 7 s
  const stops = useMemo(() => tour(items ?? []), [items]);
  useEffect(() => {
    if (!touring || stops.length === 0) return;
    const timer = window.setInterval(() => {
      const i = stops.findIndex((a) => a.slug === current);
      select(stops[(i + 1) % stops.length].slug);
    }, 7000);
    return () => window.clearInterval(timer);
  }, [touring, stops, current, select]);

  const sides = useMemo(() => sidePedestals(items ?? [], current), [items, current]);
  const v = asset?.versions.find((x) => x.number === version) ?? null;
  const goal = asset?.goals?.length ? asset.goals[asset.goals.length - 1] : null;
  const showGoal = goal && goal.to_version === version ? goal : goal && goal.to_version === null ? goal : null;
  const commented = (asset?.reviews ?? []).filter((r) => r.body).slice(-3);
  const marks = commented.map((review, i) => ({ n: i + 1, review }));
  const canApprove = can(studio, "assets.approve");
  const canComment = can(studio, "assets.comment");
  const canUpload = can(studio, "assets.upload");
  const canArena = can(studio, "liveops.change");
  const switchVariant = v?.variants.find((x) => x.platform === "switch");
  const saving = memorySaving(v?.stats ?? null, switchVariant?.stats ?? null);
  const threeD = asset ? is3D(asset.kind) : false;

  const approve = async () => {
    if (!asset) return;
    try {
      await assetsApi.review(studio.id, asset.slug, { to_status: "approved" });
      const next = asset.pipeline?.stages[(asset.pipeline?.current ?? 0) + 1];
      notify("stable", next ? `Aprobado: pasa a ${next.name}${next.owner ? ` y se avisa a ${next.owner.name}` : ""}` : "Aprobado");
      await loadDetail();
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  };
  const arena = async () => {
    if (!asset) return;
    try {
      await assetsApi.arena(studio.id, asset.slug, !asset.arena_at);
      notify("growing", asset.arena_at ? "Retirado de la arena de LiveOps" : `«${asset.name}» v${asset.current_version} ya está en la arena de LiveOps`);
      await loadDetail();
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  };
  const generate = async () => {
    if (!asset || !v) return;
    try {
      await assetsApi.reprocess(studio.id, asset.slug, v.number, {
        textures: options.textures,
        lods: options.lods,
        compress: options.compress,
        platforms: options.all ? null : ["switch"],
      });
      notify("info", `Generando la versión optimizada de «${asset.name}»: se avisa al terminar`);
      await loadDetail();
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  };

  return (
    <div className={`museo ${optimizeView ? "b" : "a"}`} ref={root}>
      <h1 className="visually-hidden">Assets y revisiones de {game.name}</h1>
      {/* ---------- Izquierda: lista ---------- */}
      <section className="museo-list" aria-label="Assets del juego">
        <h2>Assets del juego</h2>
        <div className="museo-groups" role="tablist" aria-label="Tipo de asset">
          {GROUPS.map((g) => (
            <button key={g.key} role="tab" aria-selected={group === g.key} className={group === g.key ? "active" : ""} onClick={() => (setGroup(g.key), select(null))}>
              <GroupIcon group={g.key} />
              {g.label}
            </button>
          ))}
        </div>
        <div className="museo-filter">
          <label className="museo-select">
            <span className="visually-hidden">Filtrar</span>
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              {FILTERS.map((f) => (
                <option key={f.key} value={f.key}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
          <form
            className="museo-search"
            onSubmit={(e) => {
              e.preventDefault();
              setQuery(typed.trim().length >= 2 ? typed.trim() : null);
            }}
          >
            <SearchIcon size={14} />
            <input value={typed} onChange={(e) => (setTyped(e.target.value), e.target.value === "" && setQuery(null))} placeholder="«espada medieval azul»" aria-label="Buscar por descripción" />
          </form>
        </div>
        <ul className="museo-items" tabIndex={0}>
          {items === null && <li className="muted">Cargando…</li>}
          {items?.length === 0 && (
            <li className="museo-empty">
              {query ? `Nada parecido a «${query}»` : "Aún no hay nada aquí."}
              <code>gms asset push archivo --kind …</code>
            </li>
          )}
          {items?.map((a) => (
            <li key={a.id}>
              <button className={`museo-item ${a.slug === current ? "active" : ""}`} onClick={() => select(a.slug)} aria-current={a.slug === current}>
                <span className="museo-thumb">{a.thumbnail_url ? <img src={a.thumbnail_url} alt="" loading="lazy" /> : <span className="spinner" />}</span>
                <span className="museo-item-body">
                  <strong>{a.name}</strong>
                  <span className="museo-item-row">
                    <span className="muted">v{a.current_version || 1}</span>
                    <span className="museo-phase" style={{ ["--fase" as string]: PHASE_COLOR[a.review_status] }}>
                      {REVIEW[a.review_status]}
                    </span>
                  </span>
                  {unblocksLabel(a.unblocks) && (
                    <span className="museo-unblocks" title={a.blocks?.length ? `Esperan: ${a.blocks.join(", ")}` : undefined}>
                      <LinkIcon size={11} /> {unblocksLabel(a.unblocks)}
                    </span>
                  )}
                  <span className="museo-logos">
                    {PLATFORM_ORDER.map((p) => {
                      const s = a.platform_status[p];
                      return (
                        <span key={p} className={`museo-logo ${s?.status ?? "none"}`} title={`${PLATFORMS[p].title}: ${s ? (s.status === "red" ? "se pasa" : s.original === "red" ? "cabe la versión optimizada" : "cabe") : "sin procesar"}`}>
                          <PlatformLogo platform={p} size={13} />
                        </span>
                      );
                    })}
                  </span>
                </span>
                <MoreIcon />
              </button>
            </li>
          ))}
        </ul>
      </section>

      {/* ---------- Centro: el museo ---------- */}
      <section className="museo-center" aria-label="Museo">
        <Suspense fallback={<div className="museo-stage" />}>
          <MuseumStage
            studioId={studio.id}
            asset={asset}
            version={version}
            compare={threeD ? compare : null}
            compareMode={compareMode}
            showCompare={showCompare && !optimizeView}
            optimize={optimizeView && threeD && switchVariant ? { platform: "switch", lod: Math.min(lod, (switchVariant.lods.length || 1) - 1) } : null}
            light={light}
            mode={{ density, xray, wireframe }}
            ruler={ruler}
            tool={tool}
            sides={sides}
            marks={optimizeView ? [] : marks}
            goal={optimizeView ? null : showGoal}
            changedPart={asset ? changedPart(asset) : null}
            flat={flat}
            onPickSide={(slug) => select(slug)}
            onInfo={setInfo}
            onPoint={(pt) => (setPoint(pt), setTool("none"), setAsking(true))}
            onLook={(r) => r.anchor && notify("info", `Mirando desde el ángulo de ${r.author_name ?? "la revisión"}`)}
            splitLabels={[`Textura ${textureLabel(v?.stats?.max_texture_size ?? 0)}`, `Textura ${textureLabel(switchVariant?.stats.max_texture_size ?? 0)} · Switch`]}
            splitNote={
              saving && (
                <>
                  <strong>{saving.text}</strong> de memoria
                  <br />
                  {saving.legible ? "el detalle sigue legible ✓" : "revisa el detalle: la textura baja de 1K"}
                </>
              )
            }
          >
            <div className="museo-top">
              {optimizeView ? (
                <div className="museo-title">
                  <span className="museo-cube">
                    <CubeIcon size={22} />
                  </span>
                  <strong>{asset?.name ?? "…"}</strong>
                  <span className="muted">· v{version ?? "—"}</span>
                </div>
              ) : (
                threeD &&
                asset && (
                  <div className="museo-compare">
                    <button className={`museo-chip ${compareMode === "slider" ? "on" : ""}`} onClick={() => setCompareMode(compareMode === "slider" ? "silhouette" : "slider")} aria-pressed={compareMode === "slider"}>
                      <CubeIcon size={14} /> Comparar versiones
                    </button>
                    {asset.versions
                      .filter((x) => x.status === "ready")
                      .slice(0, 3)
                      .reverse()
                      .map((x) => (
                        <button
                          key={x.number}
                          className={`museo-chip ${x.number === version ? "current" : x.number === compare ? "on" : ""}`}
                          onClick={() => (x.number === version ? undefined : setCompare(x.number === compare ? null : x.number))}
                          aria-pressed={x.number === compare}
                          title={x.number === version ? "Versión que se ve" : `Comparar con la v${x.number}`}
                        >
                          v{x.number}
                        </button>
                      ))}
                    <button className={`museo-chip eye ${showCompare ? "on" : ""}`} onClick={() => setShowCompare(!showCompare)} aria-pressed={showCompare} aria-label="Ver la silueta de la otra versión">
                      <EyeGlyph />
                    </button>
                  </div>
                )
              )}
              <div className="museo-views" role="group" aria-label="Vista">
                <button className={!optimizeView ? "on" : ""} onClick={() => setView(false)} aria-pressed={!optimizeView}>
                  Revisión
                </button>
                <button className={optimizeView ? "on" : ""} onClick={() => setView(true)} aria-pressed={optimizeView}>
                  Optimización
                </button>
              </div>
            </div>
            <div className="museo-tools" role="toolbar" aria-label="Herramientas del museo">
              <Tool on={ruler} onClick={() => setRuler(!ruler)} label="Regla: persona de 1,75 m" icon="ruler" />
              <Tool on={tool === "measure"} onClick={() => setTool(tool === "measure" ? "none" : "measure")} label="Medir entre dos puntos" icon="measure" />
              <Tool on={xray} onClick={() => setXray(!xray)} label="Rayos X: agarre y colisión" icon="xray" />
              <Tool on={wireframe} onClick={() => setWireframe(!wireframe)} label="Malla" icon="mesh" />
              <Tool on={touring} onClick={() => setTouring(!touring)} label={`Recorrido: ${stops.length} por decidir`} icon="tour" />
              <Tool on={false} onClick={() => enterVR(notify)} label="Ver en VR (WebXR)" icon="vr" />
              <Tool on={flat} onClick={() => setFlat(!flat)} label="Vista 2D" icon="flat" />
              <Tool on={full} onClick={() => setFull(true)} label="Ficha técnica completa" icon="sheet" />
            </div>
            {optimizeView && threeD && (
              <div className="museo-density">
                <label>
                  Mapa de densidad
                  <input type="checkbox" role="switch" checked={density} onChange={(e) => setDensity(e.target.checked)} />
                </label>
                <div className="museo-density-scale" aria-hidden>
                  <span className="ramp" />
                  <span>Alta</span>
                  <span>Media</span>
                  <span>Baja</span>
                </div>
              </div>
            )}
            {!optimizeView && threeD && (
              <div className="museo-lights" role="group" aria-label="Ajustes de iluminación">
                <span className="museo-card-title">Ajustes de iluminación</span>
                <div>
                  {LIGHTS.map((l) => (
                    <button key={l.key} className={light === l.key ? "on" : ""} onClick={() => setLight(l.key)} aria-pressed={light === l.key}>
                      <LightIcon preset={l.key} /> {l.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {optimizeView && threeD && (
              <div className="museo-generate">
                <div className="museo-lods" role="group" aria-label="Nivel de detalle">
                  {[0, 1, 2].map((n) => (
                    <button key={n} className={lod === n ? "on" : ""} onClick={() => setLod(n)} aria-pressed={lod === n} disabled={!switchVariant || n >= (switchVariant.lods.length || 1)}>
                      LOD {n}
                      {switchVariant?.lods[n] && <small>{count(switchVariant.lods[n].triangles)}</small>}
                    </button>
                  ))}
                </div>
                {canUpload && (
                  <button className="museo-primary" onClick={generate} disabled={asset?.processing}>
                    <SparkGlyph /> {asset?.processing ? "Generando…" : "Generar versión optimizada"}
                  </button>
                )}
              </div>
            )}
            {tool === "mark" && <div className="museo-hint">Haz clic en el modelo donde va el comentario</div>}
            {tool === "measure" && <div className="museo-hint">Haz clic en dos puntos del modelo</div>}
            {asset?.kind === "audio" && <AudioPlayer studio={studio.id} slug={asset.slug} version={version} />}
          </MuseumStage>
        </Suspense>

        {/* Tarjetas de abajo */}
        {optimizeView ? (
          <div className="museo-cards b">
            <SetCard asset={asset} />
            {canArena && (
              <button className="museo-card museo-arena" onClick={arena}>
                <GamepadIcon size={28} />
                <span>{asset?.arena_at ? "Retirar de la arena de LiveOps" : "Usar en la arena de LiveOps"}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="museo-cards a">
            <div className="museo-card">
              <span className="museo-card-title">Comentarios de revisión</span>
              {marks.length === 0 && <p className="muted">Sin comentarios todavía.</p>}
              <ol className="museo-comments">
                {marks.map(({ n, review }) => (
                  <li key={review.id}>
                    <span className="museo-mark-n small">{n}</span>
                    <span>
                      <span className="museo-comment-body">{review.body}</span>
                      <span className="museo-comment-meta">
                        <Avatar name={review.author_name ?? "?"} photo={review.author_avatar} size={16} />@{(review.author_name ?? "alguien").split(" ")[0]} · {relativeTime(review.created_at)}
                      </span>
                    </span>
                    <ChevronIcon />
                  </li>
                ))}
              </ol>
            </div>
            <ChainCard asset={asset} />
            <div className="museo-card">
              <span className="museo-card-title">
                <CheckIcon /> Revisión automática
              </span>
              <ul className="museo-checks">
                {(v?.checks ?? []).slice(0, 4).map((c) => (
                  <li key={c.code + c.message} className={c.ok ? "ok" : "bad"} title={c.message}>
                    {CHECK_NAMES[c.code] ?? c.code} <span>{c.ok ? "✓" : "✗"}</span>
                  </li>
                ))}
                {v && v.checks.length === 0 && <li className="muted">Sin comprobaciones</li>}
              </ul>
            </div>
          </div>
        )}
      </section>

      {/* ---------- Derecha: ficha ---------- */}
      <aside className="museo-side-panel" aria-label="Ficha del asset">
        {!asset ? (
          <p className="muted">{items?.length === 0 ? "Elige un tipo con assets." : "Cargando la ficha…"}</p>
        ) : optimizeView ? (
          <>
            <div className="museo-card">
              <h2>Optimización por plataforma</h2>
              <table className="museo-matrix">
                <thead>
                  <tr>
                    <th scope="col">Plataforma</th>
                    <th scope="col">Polígonos</th>
                    <th scope="col">Texturas</th>
                    <th scope="col">Tamaño</th>
                  </tr>
                </thead>
                <tbody>
                  {v &&
                    platformMatrix(asset, v, triangleLimits(asset)).map((row) => (
                      <tr key={row.platform} className={row.status === "red" ? "red" : ""}>
                        <th scope="row">
                          <PlatformLogo platform={row.platform} size={20} /> {PLATFORMS[row.platform].title}
                        </th>
                        <td className={row.trianglesOk ? "ok" : "bad"}>
                          {count(row.triangles)} {row.trianglesOk ? "✓" : "✗"}
                          {row.limit !== null && <small>de {count(row.limit)}</small>}
                        </td>
                        <td>{row.texture}</td>
                        <td>{mb(row.bytes)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              <p className="museo-note">Los polígonos son los mismos en todas; cambia el límite de cada plataforma. Textura y tamaño: los de la versión optimizada.</p>
            </div>
            <div className="museo-card">
              <div className="museo-card-head">
                <h2>Configuración de optimización</h2>
                <label className="museo-switch">
                  Aplicar a todas
                  <input type="checkbox" role="switch" checked={options.all} onChange={(e) => setOptions({ ...options, all: e.target.checked })} />
                </label>
              </div>
              <label className="museo-check">
                <input type="checkbox" checked={options.textures} onChange={(e) => setOptions({ ...options, textures: e.target.checked })} />
                Reducir texturas ({textureLabel(v?.stats?.max_texture_size ?? 0)} → {textureLabel(switchVariant?.stats.max_texture_size ?? 1024)})
              </label>
              <label className="museo-check">
                <input type="checkbox" checked={options.lods} onChange={(e) => setOptions({ ...options, lods: e.target.checked })} />
                Optimizar mallas (LOD)
              </label>
              <label className="museo-check">
                <input type="checkbox" checked={options.compress} onChange={(e) => setOptions({ ...options, compress: e.target.checked })} />
                Comprimir texturas (ASTC/BC)
              </label>
              <p className="museo-note">ⓘ Mantiene la calidad visual y mejora el rendimiento. {options.all ? "Para cada plataforma que no cumple." : "Solo para Nintendo Switch."}</p>
            </div>
            <div className="museo-card museo-preview">
              <div className="museo-card-head">
                <h2>Vista previa</h2>
                <button className="museo-ghost-button" onClick={() => setContext(!context)} aria-pressed={context}>
                  ⛶ Ver en contexto
                </button>
              </div>
              <div className="museo-preview-pair">
                {v?.thumbnail_url && <img src={v.thumbnail_url} alt={`${asset.name} original`} />}
                {switchVariant?.thumbnail_url && <img src={switchVariant.thumbnail_url} alt={`${asset.name} en Switch`} />}
              </div>
              {context && <ContextView asset={asset} />}
            </div>
          </>
        ) : (
          <>
            <header className="museo-head">
              <span className="museo-cube">
                <CubeIcon size={22} />
              </span>
              <h2>
                {asset.name} <span className="muted">· v{version ?? asset.current_version}</span>
              </h2>
            </header>
            {threeD && (
              <div className="museo-card">
                <span className="museo-card-title">Versiones</span>
                <div className="museo-versions">
                  {asset.versions
                    .slice(0, 3)
                    .reverse()
                    .map((x) => (
                      <button key={x.number} className={x.number === version ? "on" : ""} onClick={() => x.status === "ready" && setVersion(x.number)} disabled={x.status !== "ready"} aria-pressed={x.number === version}>
                        {x.thumbnail_url ? <img src={x.thumbnail_url} alt="" /> : <span className="spinner" />}
                        <span>v{x.number}</span>
                      </button>
                    ))}
                </div>
                <button className="museo-row-button" onClick={() => (setCompareMode("slider"), setShowCompare(true))}>
                  <CubeIcon size={14} /> Comparar versiones
                </button>
              </div>
            )}
            <div className="museo-card">
              <span className="museo-card-title">Presupuesto técnico</span>
              {budgetLines(asset, v?.stats ?? null).map((l) => (
                <div key={l.key} className={`museo-budget ${l.status}`}>
                  <span className="museo-budget-icon">{l.status === "red" ? "!" : "✓"}</span>
                  <span className="museo-budget-text">
                    {l.title}
                    <strong>
                      {l.value}
                      {l.limit && <span className="muted"> / {l.limit}</span>}
                    </strong>
                    {l.fill !== undefined && (
                      <span className="museo-bar">
                        <span style={{ width: `${l.fill * 100}%` }} />
                      </span>
                    )}
                  </span>
                  {l.platform ? <PlatformLogo platform={l.platform as Platform} size={22} /> : l.status === "green" && <span className="ok">✓</span>}
                </div>
              ))}
              {v?.stats?.audio && (
                <p className="museo-note">
                  {v.stats.audio.channels === 1 ? "Mono" : "Estéreo"} · {mb(v.stats.file_bytes)}
                </p>
              )}
            </div>
            <div className="museo-card">
              <span className="museo-card-title">
                <LinkIcon size={14} /> Dependencias
              </span>
              {(asset.dependencies?.blocks ?? []).length === 0 && (asset.dependencies?.blocked_by ?? []).length === 0 && <p className="muted">No bloquea a nada.</p>}
              {asset.dependencies?.blocks.map((d) => (
                <button key={d.slug} className="museo-row-button" onClick={() => select(d.slug)}>
                  <StageIcon name="dep" />
                  <span>
                    <small className="muted">Bloquea:</small>
                    <br />
                    {d.name}
                  </span>
                  <ChevronIcon />
                </button>
              ))}
              {asset.dependencies?.blocked_by.map((d) => (
                <button key={d.slug} className="museo-row-button" onClick={() => select(d.slug)}>
                  <StageIcon name="dep" />
                  <span>
                    <small className="muted">Espera a:</small>
                    <br />
                    {d.name}
                  </span>
                  <ChevronIcon />
                </button>
              ))}
            </div>
            <div className="museo-card">
              <span className="museo-card-title">
                <CubeIcon size={14} /> Origen
              </span>
              <div className="museo-row-button static">
                {v?.origin === "blender" ? <BlenderLogo /> : <CubeIcon size={22} />}
                <span>
                  <small className="muted">Subido desde</small>
                  <br />
                  <strong>{originLabel(v?.origin)}</strong>
                </span>
              </div>
              {asset.in_game_build && (
                <p className="museo-note">
                  En el juego: build #{asset.in_game_build.number} ({asset.in_game_build.platform}
                  {asset.in_game_build.version ? ` · ${asset.in_game_build.version}` : ""})
                </p>
              )}
            </div>
            <div className="museo-actions">
              {canApprove ? (
                <>
                  <button className="museo-primary" onClick={approve} disabled={asset.review_status === "approved" || asset.review_status === "in_game"}>
                    <CheckIcon /> {asset.review_status === "approved" || asset.review_status === "in_game" ? REVIEW[asset.review_status] : "Aprobar"}
                  </button>
                  <button className="museo-danger" onClick={() => setAsking(true)}>
                    ↻ Pedir cambios
                  </button>
                </>
              ) : (
                <p className="museo-note">Aprobar y pedir cambios es cosa de quien dirige el estudio.</p>
              )}
              {canArena && (
                <button className="museo-outline" onClick={arena}>
                  <GamepadIcon size={18} /> {asset.arena_at ? "En la arena · retirar" : "Usar en la arena de LiveOps"}
                </button>
              )}
            </div>
          </>
        )}
      </aside>

      {asking && asset && (
        <RequestChanges
          studio={studio}
          asset={asset}
          parts={[...(v?.stats?.parts?.map((x) => x.name) ?? []), ...(info?.parts ?? [])]}
          point={point}
          canDecide={canApprove}
          canComment={canComment}
          onMark={() => (setAsking(false), setTool("mark"))}
          onClose={(done) => {
            setAsking(false);
            setPoint(null);
            if (done) loadDetail();
          }}
          notify={notify}
        />
      )}
      {full && asset && (
        <div className="museo-sheet" role="dialog" aria-modal="true" aria-label={`Ficha técnica de ${asset.name}`}>
          <Suspense fallback={<p className="muted">Abriendo la ficha…</p>}>
            <AssetDetailView studio={studio} slug={asset.slug} refreshKey={refreshKey} onBack={() => setFull(false)} onOpen={(s) => (setFull(false), select(s))} notify={notify} />
          </Suspense>
        </div>
      )}
    </div>
  );
}

const CHECK_NAMES: Record<string, string> = {
  pivot: "Pivote",
  scale: "Escala",
  names: "Nombres",
  transforms: "Transformaciones",
  validation: "Validador",
  animation: "Animaciones",
  power_of_two: "Potencia de dos",
  alpha: "Transparencia",
  format: "Formato",
  sample_rate: "Frecuencia",
  clipping: "Saturación",
  silence: "Silencio inicial",
};

function groupOf(a: Asset): AssetGroup {
  return ["character", "prop", "environment", "vehicle", "weapon"].includes(a.kind) ? "models" : (a.kind as AssetGroup);
}

function ChainCard({ asset }: { asset: AssetDetail | null }) {
  const p = asset?.pipeline;
  return (
    <div className="museo-card">
      <span className="museo-card-title">Cadena de entrega</span>
      {p && (
        <>
          <ol className="museo-chain">
            {p.stages.map((s) => (
              <li key={s.index} className={s.state} title={s.owner ? `${s.name}: ${s.owner.name}` : s.name}>
                <span className="museo-chain-dot">{s.state === "done" ? "✓" : s.state === "current" ? "●" : <StageIcon name={s.name} />}</span>
                <span>{s.name}</span>
              </li>
            ))}
          </ol>
          {p.responsible && (
            <p className="museo-responsible">
              <Avatar name={p.responsible.name} photo={p.responsible.avatar} size={20} /> Responsable: <strong>{p.responsible.name.split(" ")[0]}</strong>
            </p>
          )}
        </>
      )}
    </div>
  );
}

function SetCard({ asset }: { asset: AssetDetail | null }) {
  const set = asset?.sets?.[0];
  if (!set) {
    return (
      <div className="museo-card museo-set">
        <span className="museo-card-title">Conjunto</span>
        <p className="muted">Este asset no está en ningún conjunto.</p>
      </div>
    );
  }
  const line = setLine(set);
  return (
    <div className="museo-card museo-set">
      <span className="museo-card-title">Conjunto</span>
      <div className="museo-set-body">
        <span className="museo-set-thumbs">
          {set.members.slice(0, 3).map((m) => (m.thumbnail_url ? <img key={m.slug} src={m.thumbnail_url} alt={m.name} /> : null))}
        </span>
        <span>
          <strong>{set.name}</strong>
          <span className={line.ok ? "ok" : "bad"}>
            {line.text} {line.ok ? "✓" : "✗"}
          </span>
          <PlatformLogo platform="switch" size={16} />
        </span>
      </div>
    </div>
  );
}

/** «Ver en contexto»: las piezas del conjunto a la vez, a escala real, junto a la persona de 1,75 m. */
function ContextView({ asset }: { asset: AssetDetail }) {
  const set = asset.sets?.[0];
  return (
    <div className="museo-context">
      {set ? (
        <>
          <p className="museo-note">«{set.name}», a la vez en pantalla:</p>
          <ul>
            {set.members.map((m) => (
              <li key={m.slug}>
                {m.thumbnail_url && <img src={m.thumbnail_url} alt="" />}
                {m.name} · {count(m.triangles)} polígonos
              </li>
            ))}
          </ul>
          {PLATFORM_ORDER.map((p) => (
            <p key={p} className={`museo-note ${set.totals[p].status}`}>
              <PlatformLogo platform={p} size={12} /> {count(set.totals[p].triangles)} / {count(set.totals[p].limit)}
            </p>
          ))}
        </>
      ) : (
        <p className="muted">Mételo en un conjunto para verlo junto a lo que sale con él en pantalla.</p>
      )}
    </div>
  );
}

function RequestChanges({
  studio,
  asset,
  parts,
  point,
  canDecide,
  canComment,
  onMark,
  onClose,
  notify,
}: {
  studio: Studio;
  asset: AssetDetail;
  parts: string[];
  point: number[] | null;
  canDecide: boolean;
  canComment: boolean;
  onMark: () => void;
  onClose: (done: boolean) => void;
  notify: Notify;
}) {
  const [text, setText] = useState("");
  const [measured, setMeasured] = useState(true);
  const goal = parseGoal(text, [...new Set(parts)]);
  const send = async () => {
    try {
      await assetsApi.review(studio.id, asset.slug, {
        body: text,
        to_status: canDecide ? "changes_requested" : undefined,
        goal: goal && measured ? goal : undefined,
        anchor: point ? { camera: { position: [0, 1, 3], target: [0, 1, 0] }, point } : undefined,
      });
      notify("info", goal && measured ? `Cambios pedidos, con un objetivo medible: ${goalText(goal)}` : "Cambios pedidos");
      onClose(true);
    } catch (e) {
      notify("problem", (e as Error).message);
    }
  };
  if (!canComment) return null;
  return (
    <div className="museo-dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose(false)}>
      <div className="museo-dialog" role="dialog" aria-modal="true" aria-labelledby="museo-ask">
        <h2 id="museo-ask">{canDecide ? "Pedir cambios" : "Comentar"}</h2>
        <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="Escribe lo que hay que cambiar: «La hoja tiene que ser un 20 % más larga»" rows={4} />
        {goal ? (
          <label className="museo-check">
            <input type="checkbox" checked={measured} onChange={(e) => setMeasured(e.target.checked)} />
            Medirlo en la versión siguiente: <strong>{goalText(goal)}</strong>
          </label>
        ) : (
          <p className="museo-note">Si escribes un porcentaje («un 20 % más larga»), GMS lo medirá solo en la versión siguiente.</p>
        )}
        <p className="museo-note">
          {point ? "Con una marca en el modelo ✓" : "Sin marca en el modelo."}{" "}
          <button className="museo-link" onClick={onMark}>
            <CameraGlyph /> {point ? "Cambiar la marca" : "Marcar un punto"}
          </button>
        </p>
        <div className="museo-dialog-actions">
          <button className="museo-ghost-button" onClick={() => onClose(false)}>
            Cancelar
          </button>
          <button className="museo-primary" disabled={!text.trim()} onClick={send}>
            {canDecide ? "Pedir cambios" : "Comentar"}
          </button>
        </div>
      </div>
    </div>
  );
}

function AudioPlayer({ studio, slug, version }: { studio: string; slug: string; version: number | null }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (version === null) return;
    const abort = new AbortController();
    let made: string | null = null;
    fetchModel(studio, slug, { version }, abort.signal)
      .then((b) => setUrl((made = URL.createObjectURL(new Blob([b], { type: "audio/wav" })))))
      .catch(() => undefined);
    return () => {
      abort.abort();
      if (made) URL.revokeObjectURL(made);
    };
  }, [studio, slug, version]);
  return url ? <audio className="museo-audio" controls src={url} aria-label="Escuchar el sonido" /> : null;
}

function Tool({ on, onClick, label, icon }: { on: boolean; onClick: () => void; label: string; icon: string }) {
  return (
    <button className={on ? "on" : ""} onClick={onClick} aria-pressed={on} aria-label={label} title={label}>
      <StageIcon name={icon} />
    </button>
  );
}

const EyeGlyph = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
    <path d="M2 12s3.6-6 10-6 10 6 10 6-3.6 6-10 6S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

const SparkGlyph = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3" />
  </svg>
);

/** Modo VR con WebXR (Meta Quest y navegadores con visor): sin instalar nada. */
async function enterVR(notify: Notify) {
  const xr = (navigator as Navigator & { xr?: { isSessionSupported(m: string): Promise<boolean> } }).xr;
  const ok = xr ? await xr.isSessionSupported("immersive-vr").catch(() => false) : false;
  if (!ok) {
    notify("info", "Este navegador no tiene un visor de realidad virtual. Abre GMS en el navegador de unas Meta Quest y pulsa de nuevo.");
    return;
  }
  notify("info", "Ponte el visor: el asset aparece delante de ti, a escala real.");
  document.dispatchEvent(new CustomEvent("gms:museo-vr"));
}
