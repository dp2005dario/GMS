// Edificio del estudio: la escena renderizada en Blender (diferida, ADR 0017) o su Vista 2D accesible, con el ascensor
// de departamentos.
import { lazy, Suspense, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { elevatorKey, PRESENCE_LABEL, type FloorState, type Zone } from "../../building";
import { webglAvailable } from "../../scene/support";
import { personColor } from "../../shell";
import type { Member } from "../../team";
import { Avatar } from "../Avatar";
import { LockIcon } from "../Icons";

const BuildingScene = lazy(() => import("./BuildingScene"));

export type FloorMode = "normal" | "simulate";

const STATE_TEXT: Record<FloorState, string> = {
  open: "La abre",
  read: "Solo la ve",
  closed: "Cerrada",
  reachable: "Alcanzable",
};

export function StudioBuilding({
  studio,
  zones,
  states,
  byFloor,
  selected,
  onSelect,
  drill = false,
}: {
  drill?: boolean;
  studio: string;
  zones: Zone[];
  states: Record<string, FloorState> | null;
  byFloor: Record<string, Member[]>;
  selected: string | null;
  onSelect: (key: string | null) => void;
}) {
  const [view, setView] = useState<"3d" | "2d">(() => (webglAvailable() ? "3d" : "2d"));
  const canGo3d = useMemo(() => webglAvailable(), []);
  const floors = useMemo(() => zones.map((z) => ({ key: z.key, label: z.label })), [zones]);
  const people = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(byFloor).map(([k, list]) => [
          k,
          list.map((m) => ({
            id: m.user_id,
            name: m.name,
            photo: m.avatar_url ?? null,
            color: personColor(m.name),
            presence: m.presence ?? null,
          })),
        ]),
      ),
    [byFloor],
  );
  const sign = studio.replace(/\s*\(demo\)$/i, "");
  const summary =
    `Edificio de ${sign}, ${zones.length} plantas: ` +
    zones
      .map((z) => `${z.label}${states ? ` (${STATE_TEXT[states[z.key]].toLowerCase()})` : ""}, ${byFloor[z.key]?.length ?? 0} personas`)
      .join("; ");

  return (
    <div className="shell-building">
      <div className="shell-building-stage">
      {view === "3d" ? (
        <Suspense fallback={<div className="shell-building-canvas shell-building-loading">Levantando el edificio…</div>}>
          <BuildingScene
            studio={sign}
            floors={floors}
            states={states}
            people={people}
            selected={selected}
            onSelect={onSelect}
            summary={summary}
          />
        </Suspense>
      ) : (
        <Building2D zones={zones} states={states} byFloor={byFloor} selected={selected} onSelect={onSelect} sign={sign} />
      )}
      <div className="shell-building-tools">
        {canGo3d && (
          <button className="shell-chip-button" onClick={() => setView(view === "3d" ? "2d" : "3d")} aria-pressed={view === "2d"}>
            {view === "3d" ? "Vista 2D" : "Edificio"}
          </button>
        )}
        {states && !drill && (
          <span className="shell-building-legend" aria-hidden>
            <i className="open" /> La abre (en su color) <i className="read" /> Solo la ve <i className="closed" /> Cerrada
          </span>
        )}
        {states && drill && (
          <span className="shell-building-legend" aria-hidden>
            <i className="reachable" /> Alcanzable <i className="read" /> Protegida o solo lectura
          </span>
        )}
      </div>
      </div>
      {/* «Departamentos» en su propia columna, a la derecha de la escena (como en 09-a): no tapa el edificio */}
      <Elevator zones={zones} states={states} selected={selected} onSelect={onSelect} />
    </div>
  );
}

/** Ascensor: elegir planta (también con ↑ ↓ Inicio y Fin). */
function Elevator({
  zones,
  states,
  selected,
  onSelect,
}: {
  zones: Zone[];
  states: Record<string, FloorState> | null;
  selected: string | null;
  onSelect: (key: string | null) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const keys = zones.map((z) => z.key);
  const onKey = (e: KeyboardEvent) => {
    const next = elevatorKey(keys, selected, e.key);
    if (next) {
      e.preventDefault();
      onSelect(next);
      list.current?.querySelector<HTMLButtonElement>(`[data-zone="${next}"]`)?.focus();
    } else if (e.key === "Escape") onSelect(null);
  };
  return (
    <nav className="shell-elevator" aria-label="Departamentos (ascensor)">
      <h2>Departamentos</h2>
      <div ref={list} onKeyDown={onKey}>
        {zones.map((z) => {
          const state = states?.[z.key];
          return (
            <button
              key={z.key}
              data-zone={z.key}
              className={`shell-elevator-floor ${selected === z.key ? "active" : ""} ${state ?? ""}`}
              aria-pressed={selected === z.key}
              tabIndex={selected ? (selected === z.key ? 0 : -1) : z.key === keys[0] ? 0 : -1}
              onClick={() => onSelect(selected === z.key ? null : z.key)}
              title={z.description}
            >
              <LockIcon size={16} open={state === "open" || state === "reachable"} />
              <span>{z.label}</span>
              {state && <span className="visually-hidden">: {STATE_TEXT[state]}</span>}
            </button>
          );
        })}
      </div>
    </nav>
  );
}

/** Vista 2D: la misma información que el edificio, en una lista que leen los lectores de pantalla. */
function Building2D({
  zones,
  states,
  byFloor,
  selected,
  onSelect,
  sign,
}: {
  zones: Zone[];
  states: Record<string, FloorState> | null;
  byFloor: Record<string, Member[]>;
  selected: string | null;
  onSelect: (key: string | null) => void;
  sign: string;
}) {
  return (
    <div className="shell-building-2d">
      <div className="shell-building-2d-sign" aria-hidden>
        <b>GMS</b> {sign}
      </div>
      <ol aria-label={`Plantas de ${sign}, de arriba abajo`}>
        {zones.map((z) => {
          const state = states?.[z.key];
          const people = byFloor[z.key] ?? [];
          return (
            <li key={z.key} className={`${state ?? ""} ${selected === z.key ? "active" : ""}`}>
              <button className="shell-floor-2d" onClick={() => onSelect(selected === z.key ? null : z.key)} aria-pressed={selected === z.key}>
                <span className="shell-floor-2d-name">
                  <LockIcon size={16} open={state === "open" || state === "reachable"} /> {z.label}
                  {state && <span className={`shell-floor-state ${state}`}>{STATE_TEXT[state]}</span>}
                </span>
                <span className="muted small">{z.description}</span>
              </button>
              <ul className="shell-floor-2d-people" aria-label={`Personas en ${z.label}`}>
                {people.length === 0 && <li className="muted small">Nadie en esta planta</li>}
                {people.map((m) => (
                  <li key={m.user_id} title={m.name}>
                    <Avatar name={m.name} photo={m.avatar_url} size={26} />
                    <span className="visually-hidden">
                      {m.name}
                      {m.presence ? `, ${PRESENCE_LABEL[m.presence].toLowerCase()}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
