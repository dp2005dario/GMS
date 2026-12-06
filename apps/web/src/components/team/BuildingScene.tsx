// El edificio del estudio (pantalla 9), renderizado en Blender (ADR 0017): vídeo en bucle de Cycles y, encima, todo
// lo que depende del estudio: el nombre en el cartel (en neón y con su perspectiva), los letreros de las plantas, el
// equipo real en burbujas con su foto y su disponibilidad, los estados (su color, gris, coral del simulacro) y el
// ascensor de cristal. Las personas del vídeo son figurantes: el vídeo es el mismo para todos los estudios.
// Se carga en diferido, como antes el 3D: la portada no lo descarga.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";

import type { FloorState } from "../../building";
import {
  cabinText,
  easeInOut,
  elevatorTrip,
  ESCENA,
  floorPaint,
  rowSpots,
  mixView,
  placePeople,
  quadMatrix,
  signFontSize,
  stageSize,
  stopAt,
  toScreen,
  viewFor,
  VIEW_GENERAL,
  type Anclas,
  type FloorPerson,
  viewGeneral,
  type Punto,
  type View,
} from "../../scene/edificio";
import { crearPintor, type Pintor } from "../../scene/edificioGl";
import { prefersReducedMotion } from "../../scene/support";
import { Avatar } from "../Avatar";
import { LockIcon } from "../Icons";

export type BuildingSceneProps = {
  studio: string;
  floors: { key: string; label: string }[];
  states: Record<string, FloorState> | null;
  people: Record<string, FloorPerson[]>;
  selected: string | null;
  onSelect: (key: string | null) => void;
  summary: string;
};

/** Borde del letrero según el estado; abierta (o sin simulador): el color del departamento */
const PLACA: Record<string, string | undefined> = { read: "#7a8296", closed: "#3a3f4d", reachable: "#ff7a59", open: undefined };
const PRESENCE_CLASS: Record<string, string> = { available: "available", busy: "busy", away: "away" };
const ZOOM_MS = 950;
const PUERTAS_MS = 520;
const FUNDIDO_MS = 420;

function hexRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

function cargarImagen(src: string): HTMLImageElement {
  const img = new Image();
  img.decoding = "async";
  img.src = src;
  return img;
}

function cargarVideo(base: string): HTMLVideoElement {
  const v = document.createElement("video");
  v.muted = true;
  v.loop = true;
  v.playsInline = true;
  v.crossOrigin = "anonymous";
  v.preload = "auto";
  for (const [ext, tipo] of [
    ["webm", 'video/webm; codecs="av01.0.08M.08"'],
    ["mp4", 'video/mp4; codecs="avc1.640028"'],
  ]) {
    const s = document.createElement("source");
    s.src = `${base}.${ext}`;
    s.type = tipo;
    v.appendChild(s);
  }
  return v;
}

export default function BuildingScene({ studio, floors, states, people, selected, onSelect, summary }: BuildingSceneProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [anclas, setAnclas] = useState<Anclas | null>(null);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  const [view, setView] = useState<View>(VIEW_GENERAL);
  const [cabina, setCabina] = useState({ pos: 0, puertas: 0, brillo: 0 });
  const [fade, setFade] = useState(0);
  const [sinGl, setSinGl] = useState(false);
  const reducido = useMemo(() => prefersReducedMotion(), []);
  const pintor = useRef<Pintor | null>(null);
  const fuenteGeneral = useRef<HTMLVideoElement | HTMLImageElement | null>(null);
  const planos = useRef<Record<number, HTMLVideoElement | HTMLImageElement>>({});
  const [cw0, ch0] = size;
  const vistaGeneral = useMemo(() => (anclas && cw0 > 0 ? viewGeneral(anclas, cw0, ch0) : VIEW_GENERAL), [anclas, cw0, ch0]);
  const estado = useRef({ general: VIEW_GENERAL, view, fade, cabina, paint: { modo: [0, 0, 0, 0, 0, 0, 0], luz: [1, 1, 1, 1, 1, 1, 1] }, rect: [0, 0, 1, 1] as Anclas["floors"][0]["closeup"]["rect"] });
  estado.current.view = view;
  estado.current.general = vistaGeneral;
  estado.current.fade = fade;
  estado.current.cabina = cabina;

  useEffect(() => {
    let vivo = true;
    fetch(`${ESCENA}/anclas.json`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((a: Anclas) => vivo && setAnclas(a))
      .catch(() => vivo && setSinGl(true));
    return () => {
      vivo = false;
    };
  }, []);

  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setSize([e.contentRect.width, e.contentRect.height]));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  // Pintor WebGL2 y su bucle de dibujo (vídeo + máscara + estados + zoom)
  useEffect(() => {
    if (!anclas || !canvas.current) return;
    let p: Pintor | null = null;
    try {
      p = crearPintor(canvas.current);
    } catch {
      p = null;
    }
    if (!p) {
      setSinGl(true);
      return;
    }
    pintor.current = p;
    const mascara = cargarImagen(`${ESCENA}/mascara.png`);
    mascara.onload = () => p?.setMask(mascara);
    // El póster mientras el vídeo no llega, si falta o con movimiento reducido
    const poster = cargarImagen(`${ESCENA}/poster.webp`);
    fuenteGeneral.current = poster;
    p.setVideo(poster);
    let video: HTMLVideoElement | null = null;
    if (!reducido) {
      video = cargarVideo(`${ESCENA}/edificio`);
      video.play().catch(() => undefined);
      const v = video;
      v.addEventListener(
        "playing",
        () => {
          fuenteGeneral.current = v;
          p?.setVideo(v);
        },
        { once: true },
      );
    }
    let raf = 0;
    const t0 = performance.now();
    const tint = Array.from({ length: 7 }, (_, i) => (i >= 1 && i <= anclas.floors.length ? hexRgb(anclas.floors[i - 1].color) : ([1, 1, 1] as [number, number, number])));
    const dibujar = () => {
      const el = canvas.current;
      if (el && p) {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.round(el.clientWidth * dpr);
        const h = Math.round(el.clientHeight * dpr);
        const s = estado.current;
        if (w > 0 && h > 0) {
          p.draw({
            width: w,
            height: h,
            stage: stageSize(w, h),
            view: s.view,
            rect: s.rect,
            fade: s.fade,
            modo: s.paint.modo,
            luz: s.paint.luz,
            tint,
            time: reducido ? 0 : (performance.now() - t0) / 1000,
          });
        }
      }
      raf = requestAnimationFrame(dibujar);
    };
    raf = requestAnimationFrame(dibujar);
    return () => {
      cancelAnimationFrame(raf);
      p?.dispose();
      pintor.current = null;
      video?.pause();
      for (const v of Object.values(planos.current)) if (v instanceof HTMLVideoElement) v.pause();
    };
  }, [anclas, reducido]);

  // Estados de cada planta para el shader (índice de la máscara = planta del render + 1)
  useEffect(() => {
    if (!anclas) return;
    const modo = [0, 0, 0, 0, 0, 0, 0];
    const luz = [1, 1, 1, 1, 1, 1, 1];
    anclas.floors.forEach((f, i) => {
      const pinta = floorPaint(states?.[f.key], selected, f.key);
      modo[i + 1] = pinta.modo;
      luz[i + 1] = pinta.luz;
    });
    estado.current.paint = { modo, luz };
  }, [anclas, states, selected]);

  // Ascensor y cámara: viaja a la planta elegida, abre las puertas con un brillo, la cámara se acerca y funde al primer
  // plano. Sin elegir: vuelve al plano general.
  useEffect(() => {
    if (!anclas) return;
    const [cw, ch] = size;
    const destino = selected ? anclas.floors.findIndex((f) => f.key === selected) : -1;
    let cancelado = false;
    let raf = 0;
    const animar = (ms: number, paso: (t: number) => void) =>
      new Promise<void>((fin) => {
        if (reducido || ms <= 0) {
          paso(1);
          fin();
          return;
        }
        const t0 = performance.now();
        const tick = () => {
          if (cancelado) return fin();
          const t = Math.min(1, (performance.now() - t0) / ms);
          paso(t);
          if (t < 1) raf = requestAnimationFrame(tick);
          else fin();
        };
        raf = requestAnimationFrame(tick);
      });

    const ir = async () => {
      const desde = estado.current.view;
      const fadeDesde = estado.current.fade;
      // 1. Fuera del primer plano y de vuelta al general
      if (fadeDesde > 0) await animar(FUNDIDO_MS * fadeDesde, (t) => setFade(fadeDesde * (1 - t)));
      if (cancelado) return;
      const general = estado.current.general;
      if (Math.abs(desde.z - general.z) > 0.01) await animar(ZOOM_MS * 0.7, (t) => setView(mixView(desde, general, easeInOut(t))));
      if (cancelado || destino < 0) {
        if (!cancelado) await animar(PUERTAS_MS, (t) => setCabina((c) => ({ ...c, puertas: c.puertas * (1 - t), brillo: 0 })));
        return;
      }
      // 2. Puertas cerradas y viaje con aceleración y frenada limitadas
      const c0 = estado.current.cabina;
      if (c0.puertas > 0) await animar(PUERTAS_MS * c0.puertas, (t) => setCabina((c) => ({ ...c, puertas: c0.puertas * (1 - t) })));
      if (cancelado) return;
      const viaje = elevatorTrip(destino - c0.pos);
      await animar(viaje.duration * 1000, (t) => setCabina((c) => ({ ...c, pos: c0.pos + viaje.at(t * viaje.duration), brillo: 0 })));
      if (cancelado) return;
      // 3. Llega: brillo y puertas
      await animar(PUERTAS_MS, (t) => setCabina((c) => ({ ...c, pos: destino, puertas: t, brillo: Math.sin(Math.PI * t) })));
      if (cancelado) return;
      // 4. La cámara se acerca a esa planta
      const f = anclas.floors[destino];
      estado.current.rect = f.closeup.rect;
      const objetivo = cw > 0 ? viewFor(f.closeup.rect, cw, ch) : general;
      await animar(ZOOM_MS, (t) => setView(mixView(general, objetivo, easeInOut(t))));
      if (cancelado) return;
      // 5. Funde al primer plano (más resolución), sincronizado con el general
      const plano = primerPlano(destino);
      pintor.current?.setClose(plano);
      // Si el primer plano no llega (falta el vídeo o va lento), se queda el general acercado
      const listo = (el: HTMLElement, evento: string) =>
        new Promise<void>((r) => {
          el.addEventListener(evento, () => r(), { once: true });
          el.addEventListener("error", () => r(), { once: true });
          setTimeout(r, 5000);
        });
      if (plano instanceof HTMLVideoElement) {
        const g = fuenteGeneral.current;
        if (g instanceof HTMLVideoElement && plano.duration) plano.currentTime = g.currentTime % plano.duration;
        await plano.play().catch(() => undefined);
        if (plano.readyState < 2) await listo(plano, "playing");
        if (plano.readyState < 2) return;
      } else if (!plano.complete) await listo(plano, "load");
      if (cancelado || (plano instanceof HTMLImageElement && !plano.naturalWidth)) return;
      await animar(FUNDIDO_MS, (t) => setFade(t));
    };
    void ir();
    return () => {
      cancelado = true;
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anclas, selected, reducido]);

  // Al cambiar el tamaño, la vista se recoloca sin animación (general, o el primer plano si ya se acercó)
  useEffect(() => {
    if (!anclas) return;
    const f = selected ? anclas.floors.find((x) => x.key === selected) : null;
    setView(f && estado.current.fade > 0 ? viewFor(f.closeup.rect, size[0], size[1]) : vistaGeneral);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vistaGeneral]);

  const primerPlano = (i: number) => {
    const ya = planos.current[i];
    if (ya) return ya;
    const nuevo = reducido ? cargarImagen(`${ESCENA}/plano-${i}.webp`) : cargarVideo(`${ESCENA}/plano-${i}`);
    planos.current[i] = nuevo;
    return nuevo;
  };

  // Imágenes de la cabina (cada parada con sus fotogramas de puertas), precargadas
  const cabinas = useMemo(() => {
    if (!anclas) return [];
    return anclas.elevator.stops.map((s) =>
      Array.from({ length: anclas.elevator.door_frames }, (_, f) => `${ESCENA}/ascensor/parada-${s.floor}-${f}.webp`),
    );
  }, [anclas]);
  useEffect(() => {
    cabinas.flat().forEach((src) => cargarImagen(src));
  }, [cabinas]);

  const [cw, ch] = size;
  const S = stageSize(cw, ch);
  const enPantalla = (p: Punto) => toScreen(p, view, cw, ch);
  const origen = enPantalla([0, 0]);
  const mundo: CSSProperties = {
    width: S,
    height: S,
    transform: `translate(${origen[0]}px, ${origen[1]}px) scale(${view.z})`,
  };
  const labelOf = (key: string) => floors.find((f) => f.key === key)?.label ?? key;

  let capaCabina = null;
  if (anclas && S > 0) {
    const parada = stopAt(anclas.elevator.stops, cabina.pos);
    const quieta = Math.abs(cabina.pos - Math.round(cabina.pos)) < 1e-3;
    const f = quieta ? Math.round(cabina.puertas * (anclas.elevator.door_frames - 1)) : 0;
    const [x0, y0, x1, y1] = parada.box;
    const planta = anclas.floors[parada.nearest];
    capaCabina = (
      <>
        <img
          className="shell-scene-cabin"
          src={cabinas[parada.nearest]?.[f]}
          alt=""
          style={{ left: x0 * S, top: y0 * S, width: (x1 - x0) * S, height: (y1 - y0) * S }}
        />
        <div
          className="shell-scene-cabin-glow"
          style={{ left: x0 * S, top: y0 * S, width: (x1 - x0) * S, height: (y1 - y0) * S, opacity: cabina.brillo }}
        />
        <div
          className="shell-scene-cabin-screen"
          style={{ transform: quadMatrix(160, 72, parada.screen.map(([x, y]) => [x * S, y * S] as Punto)) }}
        >
          {cabinText(parada.nearest, labelOf(planta.key))}
        </div>
      </>
    );
  }

  return (
    <div className="shell-building-canvas shell-scene" ref={box} role="img" aria-label={summary}>
      {sinGl ? (
        <img className="shell-scene-poster" src={`${ESCENA}/poster.webp`} alt="" />
      ) : (
        <canvas ref={canvas} className="shell-scene-gl" />
      )}
      {anclas && S > 0 && (
        <>
          <div className="shell-scene-world" style={mundo} aria-hidden>
            {sinGl && <img className="shell-scene-poster-world" src={`${ESCENA}/poster.webp`} alt="" />}
            <div
              className="shell-scene-sign"
              style={{
                transform: quadMatrix(640, 90, anclas.sign.name.map(([x, y]) => [x * S, y * S] as Punto)),
                fontSize: signFontSize(studio),
              }}
            >
              <span className={reducido ? "" : "flicker"}>{studio}</span>
            </div>
            {capaCabina}
            <svg className="shell-scene-hits" viewBox="0 0 1 1" preserveAspectRatio="none">
              {anclas.floors.map((f) => (
                <polygon
                  key={f.key}
                  points={f.outline.map((p) => p.join(",")).join(" ")}
                  className={`${sinGl ? states?.[f.key] ?? "" : ""} ${selected === f.key ? "active" : ""} ${sinGl ? "tinted" : ""}`}
                  onClick={() => onSelect(selected === f.key ? null : f.key)}
                />
              ))}
            </svg>
          </div>
          <div className="shell-scene-labels" aria-hidden>
            {anclas.floors.map((f) => {
              const st = states?.[f.key];
              const [x, y] = enPantalla(f.plaque);
              return (
                <div
                  key={f.key}
                  className={`shell-scene-plaque ${st ?? ""} ${selected === f.key ? "active" : ""}`}
                  style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)`, ["--dep" as string]: PLACA[st ?? "open"] ?? f.color }}
                  onClick={() => onSelect(selected === f.key ? null : f.key)}
                >
                  <LockIcon size={15} open={st === "open" || st === "reachable"} />
                  <span>{labelOf(f.key)}</span>
                </div>
              );
            })}
            {anclas.floors.map((f) => {
              // En fila junto a su letrero (los figurantes del vídeo no son el equipo: no van en sus puestos)
              const libres = rowSpots(enPantalla(f.plaque), labelOf(f.key));
              const { placed, extra } = placePeople(people[f.key] ?? [], libres);
              const ultimo = libres[placed.length];
              return (
                <div key={f.key} className="shell-scene-people">
                  {placed.map(({ person, at }) => {
                    const [x, y] = at;
                    return (
                      <div key={person.id} className="shell-scene-bubble" title={person.name} style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -100%)`, ["--persona" as string]: person.color }}>
                        <Avatar name={person.name} photo={person.photo} size={26} />
                        {person.presence && <i className={`shell-scene-presence ${PRESENCE_CLASS[person.presence] ?? ""}`} />}
                      </div>
                    );
                  })}
                  {extra > 0 && ultimo && (
                    <div
                      className="shell-scene-bubble more"
                      style={{ transform: `translate(${ultimo[0]}px, ${ultimo[1]}px) translate(-50%, -100%)` }}
                    >
                      +{extra}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
