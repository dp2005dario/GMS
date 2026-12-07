// Escenario central de la pantalla 7: el museo renderizado en Cycles (vídeo) con el asset de verdad en 3D encima
// (scene/museoEscena.ts) y todo lo que se le superpone: marcas ① ② de los comentarios, el objetivo medido
// («Hoja +21 % ✓ cambio cumplido»), la regla de 1,75 m, la medida entre dos puntos, las etiquetas de los pedestales
// laterales y el deslizador de la vista partida. Se carga en diferido (Three.js no va en la portada).
import { useEffect, useRef, useState, type ReactNode } from "react";

import type { Asset, AssetDetail, GoalResult, Review } from "../../assets";
import { fetchModel } from "../../assetsApi";
import {
  cover,
  goalLabel,
  is3D,
  LIGHTS,
  MUSEO,
  PHASE_COLOR,
  toStage,
  type LightPreset,
  type MuseoAnclas,
} from "../../museo";
import { MuseoStage, type AssetInfo, type Mode } from "../../scene/museoEscena";
import { prefersReducedMotion, webglAvailable } from "../../scene/support";

export type StageTool = "none" | "measure" | "mark";
export type StageProps = {
  studioId: string;
  asset: AssetDetail | null;
  version: number | null;
  /** Versión con la que se compara (silueta o mitad derecha del deslizador). */
  compare: number | null;
  compareMode: "silhouette" | "slider";
  showCompare: boolean;
  /** Vista B: variante optimizada a la derecha (plataforma y LOD). */
  optimize: { platform: "switch" | "web" | "steam" | "playstation"; lod: number } | null;
  light: LightPreset;
  mode: Mode;
  ruler: boolean;
  tool: StageTool;
  sides: Asset[];
  marks: { n: number; review: Review }[];
  goal: GoalResult | null;
  changedPart: string | null;
  flat: boolean;
  onPickSide: (slug: string) => void;
  onInfo: (info: AssetInfo | null) => void;
  onPoint: (point: number[] | null) => void;
  onLook: (review: Review) => void;
  /** Etiquetas del deslizador de la vista partida (izquierda, derecha) y el ahorro que se enseña en medio. */
  splitLabels?: [string, string];
  splitNote?: ReactNode;
  children?: ReactNode;
};

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

const Human = () => (
  <svg viewBox="0 0 40 175" preserveAspectRatio="xMidYMax meet" aria-hidden>
    <circle cx="20" cy="11" r="10" />
    <path d="M9 26h22c3 0 5 2 5 5v52c0 3-2 4-4 4h-2v84h-9V108h-2v63H10V87H8c-2 0-4-1-4-4V31c0-3 2-5 5-5z" />
  </svg>
);

export default function MuseumStage(p: StageProps) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<MuseoStage | null>(null);
  const [anclas, setAnclas] = useState<MuseoAnclas | null>(null);
  const [ready, setReady] = useState(false);
  const [state, setState] = useState<{ loading: boolean; error: string | null }>({ loading: false, error: null });
  const [split, setSplit] = useState(0.5);
  const [measure, setMeasure] = useState<number[][]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const reduced = prefersReducedMotion();
  const sideKeys = useRef<(string | null)[]>([]);
  const gl = !p.flat && webglAvailable();
  const marksRef = useRef<Map<string, HTMLElement>>(new Map());
  const latest = useRef(p);
  latest.current = p;

  // Anclas del render (cámara, pedestal, regla)
  useEffect(() => {
    let alive = true;
    fetch(`${MUSEO}/anclas.json`)
      .then((r) => r.json())
      .then((a: MuseoAnclas) => alive && setAnclas(a))
      .catch(() => alive && setState({ loading: false, error: "No se pudo cargar el museo" }));
    return () => {
      alive = false;
    };
  }, []);

  // Escena: una vez por montaje (o al volver de la vista 2D)
  useEffect(() => {
    if (!anclas || !gl || !canvas.current || !host.current) return;
    const s = new MuseoStage(canvas.current, anclas, reduced);
    stage.current = s;
    const el = host.current;
    const resize = () => {
      s.resize(el.clientWidth, el.clientHeight);
      setSize({ w: el.clientWidth, h: el.clientHeight });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    let video: HTMLVideoElement | null = null;
    Promise.all([load(`${MUSEO}/mascara.png`), load(`${MUSEO}/poster.webp`)])
      .then(([mask, poster]) => {
        s.setMask(mask);
        s.setBackground(poster);
        setReady(true);
        if (reduced) return;
        // El vídeo (8 s en bucle); si falta (Release sin bajar) se queda el póster
        video = document.createElement("video");
        video.muted = true;
        video.loop = true;
        video.playsInline = true;
        video.crossOrigin = "anonymous";
        const webm = video.canPlayType('video/webm; codecs="av01.0.05M.10"') ? `${MUSEO}/museo.webm` : `${MUSEO}/museo.mp4`;
        video.src = webm;
        video.addEventListener("playing", () => s.setBackground(video!), { once: true });
        video.play().catch(() => undefined);
      })
      .catch(() => setState({ loading: false, error: "No se pudo cargar el museo" }));
    s.onFrame = () => placeOverlays(s);
    return () => {
      observer.disconnect();
      video?.pause();
      video?.removeAttribute("src");
      s.dispose();
      stage.current = null;
      sideKeys.current = [];
      setReady(false);
    };
  }, [anclas, gl]); // eslint-disable-line react-hooks/exhaustive-deps

  // Luz
  useEffect(() => {
    const preset = LIGHTS.find((l) => l.key === p.light)!;
    stage.current?.setLight(preset.key, preset.key_light, preset.exposure).catch(() => undefined);
  }, [p.light, ready]);

  // Aros: el central con la fase del asset; los laterales con la de cada uno
  useEffect(() => {
    const s = stage.current;
    if (!s || !anclas) return;
    const colors: Record<number, string> = { 5: p.asset ? PHASE_COLOR[p.asset.review_status] : "#8b7bff" };
    anclas.side.forEach((side, i) => {
      const a = p.sides[i];
      colors[side.index] = a ? PHASE_COLOR[a.review_status] : "#2a3042";
    });
    s.setRings(colors);
  }, [p.asset, p.sides, anclas, ready]);

  // El asset del centro
  const slug = p.asset?.slug;
  const kind = p.asset?.kind;
  useEffect(() => {
    const s = stage.current;
    if (!s || !slug || !kind || p.version === null) return;
    const abort = new AbortController();
    setState({ loading: true, error: null });
    setMeasure([]);
    const studio = p.studioId;
    (async () => {
      const buffer = await fetchModel(studio, slug, { version: p.version! }, abort.signal);
      if (abort.signal.aborted) return;
      let info: AssetInfo;
      if (is3D(kind)) {
        info = await s.setMain(buffer, p.ruler);
        s.spin = true;
      } else {
        info = s.setPicture(kind === "audio" ? await waveform(buffer) : await bitmap(buffer));
        s.spin = false;
        s.yaw = 0;
      }
      if (!abort.signal.aborted) {
        p.onInfo(info);
        setState({ loading: false, error: null });
      }
    })().catch((e: Error) => !abort.signal.aborted && setState({ loading: false, error: e.message }));
    return () => abort.abort();
  }, [slug, kind, p.version, p.ruler, ready, p.studioId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Pedestales laterales: los siguientes assets del estudio, en 3D (la variante ligera de la web si la hay)
  useEffect(() => {
    const s = stage.current;
    if (!s || !anclas) return;
    const abort = new AbortController();
    anclas.side.forEach((_, i) => {
      const a = p.sides[i];
      const key = a ? `${a.slug}@${a.current_version}` : null;
      if (sideKeys.current[i] === key) return;
      sideKeys.current[i] = key;
      if (!a || !a.current_version) {
        void s.setSide(i, null, null);
        return;
      }
      sideSource(p.studioId, a, abort.signal)
        .then((source) => {
          if (!abort.signal.aborted) return s.setSide(i, key, source);
        })
        .catch(() => {
          if (!abort.signal.aborted) sideKeys.current[i] = null;
        });
    });
    return () => abort.abort();
  }, [p.sides, anclas, ready, p.studioId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Otra versión (comparar) y variante optimizada
  useEffect(() => {
    const s = stage.current;
    if (!s || !slug || !kind || !is3D(kind) || state.loading) return;
    const abort = new AbortController();
    const wanted = p.compare;
    (wanted ? fetchModel(p.studioId, slug, { version: wanted }, abort.signal) : Promise.resolve(null))
      .then((buffer) => {
        if (!abort.signal.aborted) return s.setGhost(buffer, p.changedPart);
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [slug, p.compare, p.changedPart, state.loading, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const s = stage.current;
    if (!s || !slug || !kind || !is3D(kind) || state.loading || p.version === null) return;
    const abort = new AbortController();
    const o = p.optimize;
    (o ? fetchModel(p.studioId, slug, { version: p.version, platform: o.platform, lod: o.lod }, abort.signal) : Promise.resolve(null))
      .then((buffer) => {
        if (!abort.signal.aborted) return s.setVariant(buffer);
      })
      .catch(() => undefined);
    return () => abort.abort();
  }, [slug, p.optimize?.platform, p.optimize?.lod, p.version, state.loading, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const s = stage.current;
    if (!s) return;
    s.setMode(p.mode);
    s.showGhost(p.showCompare && p.compareMode === "silhouette");
    const slider = p.optimize ? { at: split, right: "variant" as const } : p.showCompare && p.compareMode === "slider" && p.compare ? { at: split, right: "compare" as const } : null;
    s.setSplit(slider);
  }, [p.mode, p.showCompare, p.compareMode, p.compare, p.optimize, split, state.loading]);

  // Marcas, objetivo, regla y medida: se colocan en cada fotograma sin pasar por React
  function placeOverlays(s: MuseoStage) {
    const q = latest.current;
    for (const { n, review } of q.marks) {
      const el = marksRef.current.get(`mark-${n}`);
      const point = review.anchor?.point;
      if (!el || !point) continue;
      const xy = s.project(point);
      el.style.display = xy ? "" : "none";
      if (xy) el.style.transform = `translate(${xy[0]}px, ${xy[1]}px)`;
    }
    const goalEl = marksRef.current.get("goal");
    const part = q.goal?.part ? q.asset?.versions.find((v) => v.number === q.version)?.stats?.parts?.find((x) => x.name === q.goal!.part) : null;
    if (goalEl && part) {
      const top = s.project([part.center[0], part.center[1] + part.size[1] * 0.45, part.center[2]]);
      if (top) goalEl.style.transform = `translate(${top[0]}px, ${top[1]}px)`;
    }
    const ruler = marksRef.current.get("ruler");
    if (ruler && anclas) {
      const base = s.projectWorld(anclas.ruler);
      const top = s.projectWorld([anclas.ruler[0], anclas.ruler[1] + 1.75 * s.placement.scale * s.zoom, anclas.ruler[2]]);
      ruler.style.transform = `translate(${base[0]}px, ${top[1]}px)`;
      ruler.style.height = `${Math.max(8, base[1] - top[1])}px`;
    }
    const line = marksRef.current.get("measure");
    const pts = measureRef.current;
    if (line && pts.length) {
      const a = s.project(pts[0]);
      const b = s.project(pts[pts.length - 1]);
      if (a && b) {
        line.setAttribute("x1", String(a[0]));
        line.setAttribute("y1", String(a[1]));
        line.setAttribute("x2", String(b[0]));
        line.setAttribute("y2", String(b[1]));
      }
    }
  }
  const measureRef = useRef<number[][]>([]);
  measureRef.current = measure;

  // Arrastrar gira el asset; la rueda lo acerca; con una herramienta, el clic marca un punto
  const drag = useRef<{ x: number; yaw: number; moved: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    const s = stage.current;
    if (!s) return;
    drag.current = { x: e.clientX, yaw: s.yaw, moved: false };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const s = stage.current;
    const d = drag.current;
    if (!s || !d) return;
    if (Math.abs(e.clientX - d.x) > 3) d.moved = true;
    if (d.moved) {
      s.spin = false;
      s.yaw = d.yaw + (e.clientX - d.x) * 0.012;
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = stage.current;
    const d = drag.current;
    drag.current = null;
    if (!s || !d || d.moved) return;
    const rect = host.current!.getBoundingClientRect();
    if (p.tool === "none") {
      // Clic en un asset de un pedestal lateral: pasa al centro
      const i = s.pickSide(e.clientX - rect.left, e.clientY - rect.top);
      if (i !== null && p.sides[i]) p.onPickSide(p.sides[i].slug);
      return;
    }
    const point = s.pick(e.clientX - rect.left, e.clientY - rect.top);
    if (!point) return;
    if (p.tool === "measure") setMeasure((m) => (m.length >= 2 ? [point] : [...m, point]));
    else p.onPoint(point);
  };
  const onWheel = (e: React.WheelEvent) => {
    const s = stage.current;
    if (s) s.zoom = Math.min(1.8, Math.max(0.55, s.zoom * (e.deltaY > 0 ? 0.92 : 1.08)));
  };
  const onKey = (e: React.KeyboardEvent) => {
    const s = stage.current;
    if (!s) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      s.spin = false;
      s.yaw += e.key === "ArrowLeft" ? -0.15 : 0.15;
      e.preventDefault();
    } else if (e.key === "+" || e.key === "-") {
      s.zoom = Math.min(1.8, Math.max(0.55, s.zoom * (e.key === "+" ? 1.1 : 0.9)));
    } else if (e.key === " ") {
      s.spin = !s.spin;
      e.preventDefault();
    }
  };

  const stageCover = stage.current?.stageCover;
  const distance = measure.length === 2 ? Math.hypot(...measure[0].map((v, i) => v - measure[1][i])) : null;
  const goal = p.goal ? goalLabel(p.goal) : null;
  const thumb = p.asset?.versions.find((v) => v.number === p.version)?.thumbnail_url ?? p.asset?.thumbnail_url;
  const name = p.asset ? `${p.asset.name}, versión ${p.version ?? p.asset.current_version}` : "Museo";

  return (
    <div
      className={`museo-stage ${gl ? "" : "flat"}`}
      ref={host}
      tabIndex={0}
      role="img"
      aria-label={`${name}. Arrastra o usa las flechas para girarlo; + y − para acercar; espacio para parar el giro.`}
      onKeyDown={onKey}
    >
      {gl ? (
        <canvas
          ref={canvas}
          className={`museo-canvas ${p.tool !== "none" ? "picking" : ""}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onWheel={onWheel}
        />
      ) : (
        <FlatStage anclas={anclas} thumb={thumb ?? null} sides={p.sides} size={size} onPick={p.onPickSide} />
      )}
      {gl && stageCover && anclas && (
        <div className="museo-sides" aria-label="Otros assets en los pedestales">
          {anclas.side.map((side, i) => {
            const a = p.sides[i];
            if (!a) return null;
            const [x, y] = toStage([(side.box[0] + side.box[2]) / 2, side.box[3]], stageCover);
            if (x < 20 || x > size.w - 20) return null;
            return (
              <button
                key={side.key}
                className="museo-side"
                style={{ left: x, top: y, ["--fase" as string]: PHASE_COLOR[a.review_status] }}
                onClick={() => p.onPickSide(a.slug)}
                title={`Ver ${a.name}`}
              >
                <span className="dot" />
                {a.name}
              </button>
            );
          })}
        </div>
      )}
      {p.marks.map(({ n, review }) =>
        review.anchor?.point ? (
          <div key={n} className="museo-mark" ref={(el) => void (el ? marksRef.current.set(`mark-${n}`, el) : marksRef.current.delete(`mark-${n}`))}>
            <span className="museo-mark-n">{n}</span>
            {review.anchor.camera && (
              <button className="museo-mark-look" onClick={() => p.onLook(review)}>
                <CameraGlyph /> Ver desde
                <br />
                este ángulo
              </button>
            )}
          </div>
        ) : null,
      )}
      {goal && !p.optimize && (
        <div className={`museo-goal ${goal.met ? "met" : goal.met === false ? "missed" : ""}`} ref={(el) => void (el ? marksRef.current.set("goal", el) : marksRef.current.delete("goal"))}>
          <strong>
            {goal.title} {goal.met ? "✓" : goal.met === false ? "✗" : ""}
          </strong>
          <span>{goal.detail}</span>
        </div>
      )}
      {p.ruler && gl && (
        <div className="museo-ruler" ref={(el) => void (el ? marksRef.current.set("ruler", el) : marksRef.current.delete("ruler"))}>
          <span className="museo-ruler-label">1,75 m</span>
          <Human />
        </div>
      )}
      {measure.length > 0 && (
        <svg className="museo-measure" width={size.w} height={size.h} aria-hidden>
          <line ref={(el) => void (el ? marksRef.current.set("measure", el as unknown as HTMLElement) : marksRef.current.delete("measure"))} />
        </svg>
      )}
      {distance !== null && (
        <div className="museo-measure-label" role="status">
          Distancia: {distance.toLocaleString("es-ES", { maximumFractionDigits: 2 })} m
        </div>
      )}
      {(p.optimize || (p.showCompare && p.compareMode === "slider" && p.compare)) && gl && (
        <Divider at={split} onChange={setSplit} labels={p.splitLabels ?? ["", ""]} note={p.splitNote} />
      )}
      {state.loading && (
        <div className="museo-loading" role="status">
          <span className="spinner" /> Cargando el asset…
        </div>
      )}
      {state.error && <div className="museo-loading problem">{state.error}</div>}
      {p.children}
    </div>
  );
}

function Divider({ at, onChange, labels, note }: { at: number; onChange: (v: number) => void; labels: [string, string]; note?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const move = (clientX: number) => {
    const box = ref.current?.parentElement?.getBoundingClientRect();
    if (box) onChange(Math.min(0.85, Math.max(0.15, (clientX - box.left) / box.width)));
  };
  return (
    <div className="museo-divider" ref={ref} style={{ left: `${at * 100}%` }}>
      <span className="museo-split-label left">{labels[0]}</span>
      <span className="museo-split-label right">{labels[1]}</span>
      <button
        className="museo-divider-knob"
        role="slider"
        aria-label="Deslizador de la comparación"
        aria-valuemin={15}
        aria-valuemax={85}
        aria-valuenow={Math.round(at * 100)}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          const up = () => window.removeEventListener("pointermove", mv);
          const mv = (ev: PointerEvent) => move(ev.clientX);
          window.addEventListener("pointermove", mv);
          window.addEventListener("pointerup", up, { once: true });
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") onChange(Math.max(0.15, at - 0.05));
          if (e.key === "ArrowRight") onChange(Math.min(0.85, at + 0.05));
        }}
      >
        ‹›
      </button>
      {note && <div className="museo-split-note">{note}</div>}
    </div>
  );
}

/**
 * Vista 2D (sin WebGL o elegida): el póster del render (pedestales vacíos) con la miniatura del asset del centro y las
 * de los siguientes en los pedestales laterales, encajadas igual que en 3D.
 */
function FlatStage({
  anclas,
  thumb,
  sides,
  size,
  onPick,
}: {
  anclas: MuseoAnclas | null;
  thumb: string | null;
  sides: Asset[];
  size: { w: number; h: number };
  onPick: (slug: string) => void;
}) {
  if (!anclas || !size.w) return <div className="museo-flat" />;
  const c = cover(size.w, size.h, anclas.image.width, anclas.image.height, 0.35);
  const box = (b: number[]) => ({ left: c.x + b[0] * c.width, top: c.y + b[1] * c.height, width: (b[2] - b[0]) * c.width, height: (b[3] - b[1]) * c.height });
  const [cx, cy] = toStage(anclas.pedestal.center, c);
  return (
    <div className="museo-flat">
      <img className="museo-flat-bg" src={`${MUSEO}/poster.webp`} alt="" style={{ left: c.x, top: c.y, width: c.width, height: c.height }} />
      {thumb && <img className="museo-flat-asset" src={thumb} alt="" style={{ left: cx, top: cy, width: c.width * 0.42 }} />}
      {anclas.side.map((side, i) => {
        const a = sides[i];
        if (!a?.thumbnail_url) return null;
        const b = box(side.box);
        const [, top] = toStage(side.top, c);
        return (
          <button key={side.key} className="museo-flat-side" style={{ left: b.left + b.width / 2, top, width: b.width * 0.8 }} onClick={() => onPick(a.slug)} aria-label={`Ver ${a.name}`}>
            <img src={a.thumbnail_url} alt="" />
          </button>
        );
      })}
    </div>
  );
}

export const CameraGlyph = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
    <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
    <circle cx="12" cy="13" r="3.5" />
  </svg>
);

/** Lo que va en un pedestal lateral: el GLB (variante web, LOD 1, si existe) o el cuadro de la imagen o del sonido. */
async function sideSource(studio: string, a: Asset, signal: AbortSignal): Promise<ArrayBuffer | HTMLImageElement | HTMLCanvasElement> {
  const version = a.current_version;
  if (!is3D(a.kind)) {
    const buffer = await fetchModel(studio, a.slug, { version }, signal);
    return a.kind === "audio" ? waveform(buffer) : bitmap(buffer);
  }
  const light = a.platform_status.web?.original === "red";
  try {
    return await fetchModel(studio, a.slug, light ? { version, platform: "web", lod: 1 } : { version }, signal);
  } catch (e) {
    if (!light || signal.aborted) throw e;
    return fetchModel(studio, a.slug, { version }, signal);
  }
}

async function bitmap(buffer: ArrayBuffer): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(new Blob([buffer]));
  try {
    return await load(url);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

/** Forma de onda real del sonido (decodificado en el navegador), dibujada para el cuadro del pedestal. */
async function waveform(buffer: ArrayBuffer): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#0e1220";
  ctx.fillRect(0, 0, 1024, 512);
  try {
    const audio = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buffer.slice(0));
    const data = audio.getChannelData(0);
    const columns = 160;
    const step = Math.max(1, Math.floor(data.length / columns));
    let max = 1e-6;
    const peaks = Array.from({ length: columns }, (_, c) => {
      let m = 0;
      for (let i = c * step; i < Math.min(data.length, (c + 1) * step); i++) m = Math.max(m, Math.abs(data[i]));
      max = Math.max(max, m);
      return m;
    });
    const grad = ctx.createLinearGradient(0, 0, 1024, 0);
    grad.addColorStop(0, "#3ee0ff");
    grad.addColorStop(1, "#8b7bff");
    ctx.fillStyle = grad;
    peaks.forEach((v, c) => {
      const h = Math.max(4, (v / max) * 200);
      ctx.fillRect(c * 6.4 + 1.5, 256 - h, 3.4, h * 2);
    });
  } catch {
    ctx.fillStyle = "#3ee0ff";
    ctx.fillRect(40, 254, 944, 4);
  }
  return canvas;
}
