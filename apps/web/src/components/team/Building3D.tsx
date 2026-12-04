// El edificio en 3D. Se carga en diferido (con Three.js): quien no abre Equipo no lo descarga.
import { useEffect, useRef } from "react";

import { createBuilding, BUILDING_VIEW, type Building, type FloorPerson, type FloorState } from "../../scene/building";
import { createEngine, type Engine } from "../../scene/engine";

export type Building3DProps = {
  studio: string;
  floors: { key: string; label: string }[];
  states: Record<string, FloorState> | null;
  people: Record<string, FloorPerson[]>;
  selected: string | null;
  onSelect: (key: string | null) => void;
  summary: string;
};

export default function Building3D({ studio, floors, states, people, selected, onSelect, summary }: Building3DProps) {
  const box = useRef<HTMLDivElement>(null);
  const engine = useRef<Engine | null>(null);
  const building = useRef<Building | null>(null);
  const select = useRef(onSelect);
  select.current = onSelect;
  const floorKeys = floors.map((f) => f.key).join(",");

  useEffect(() => {
    if (!box.current) return;
    const e = createEngine(box.current, {
      position: BUILDING_VIEW.position,
      target: BUILDING_VIEW.target,
      fov: 32,
      minDistance: 18,
      maxDistance: 70,
      maxPolarAngle: Math.PI * 0.47,
      autoRotate: 0.35,
      bloom: { strength: 0.85, radius: 0.55, threshold: 0.55 },
    });
    const b = createBuilding(e, floors, studio);
    b.onPick((k) => select.current(k));
    engine.current = e;
    building.current = b;
    return () => {
      b.dispose();
      e.dispose();
      engine.current = null;
      building.current = null;
    };
    // Las plantas solo cambian si cambia la matriz: se reconstruye entero
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floorKeys, studio]);

  useEffect(() => building.current?.setPeople(people), [people, floorKeys]);
  useEffect(() => building.current?.setFloors(states), [states, floorKeys]);
  useEffect(() => building.current?.select(selected), [selected, floorKeys]);

  return <div className="shell-building-canvas" ref={box} role="img" aria-label={summary} />;
}
