import { describe, expect, it } from "vitest";

import anclas from "../../public/escenas/edificio/anclas.json";
import fixture from "../fixtures/permissions.json";
import {
  applyQuad,
  cabinText,
  elevatorTrip,
  floorPaint,
  plaqueWidth,
  rowSpots,
  mixView,
  placePeople,
  quadMatrix,
  signFontSize,
  stopAt,
  buildingRect,
  toScreen,
  viewFor,
  viewGeneral,
  VIEW_GENERAL,
  type Anclas,
  type Punto,
} from "./edificio";

const A = anclas as Anclas;

describe("quadMatrix", () => {
  it("lleva las esquinas del rectángulo a las del cuadrilátero (también en perspectiva)", () => {
    const q: Punto[] = [
      [100, 40],
      [520, 70],
      [500, 160],
      [90, 120],
    ];
    const esquinas: Punto[] = [
      [0, 0],
      [640, 0],
      [640, 90],
      [0, 90],
    ];
    esquinas.forEach(([u, v], k) => {
      const [x, y] = applyQuad(640, 90, q, u, v);
      expect(x).toBeCloseTo(q[k][0], 2);
      expect(y).toBeCloseTo(q[k][1], 2);
    });
    expect(quadMatrix(640, 90, q)).toMatch(/^matrix3d\(/);
  });

  it("un paralelogramo da una transformación afín (sin perspectiva)", () => {
    const m = quadMatrix(10, 10, [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ]);
    expect(m).toBe("matrix3d(1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1)");
  });
});

describe("elevatorTrip", () => {
  it("acelera, va a velocidad de crucero y frena: llega exacto y sin pasarse", () => {
    const viaje = elevatorTrip(4);
    expect(viaje.at(0)).toBe(0);
    expect(viaje.at(viaje.duration)).toBeCloseTo(4, 6);
    let antes = 0;
    for (let t = 0; t <= viaje.duration; t += 0.05) {
      const x = viaje.at(t);
      expect(x).toBeGreaterThanOrEqual(antes - 1e-9);
      expect(x).toBeLessThanOrEqual(4 + 1e-9);
      antes = x;
    }
  });

  it("en un viaje corto no llega a la velocidad máxima (perfil triangular) y baja con signo", () => {
    const corto = elevatorTrip(-1, 2.2, 2.6);
    expect(corto.at(corto.duration)).toBeCloseTo(-1, 6);
    expect(corto.duration).toBeCloseTo(2 * Math.sqrt(1 / 2.2), 6);
    // Velocidad media del primer tramo menor que la del centro: arranca despacio
    expect(Math.abs(corto.at(0.1))).toBeLessThan(Math.abs(corto.at(corto.duration / 2) - corto.at(corto.duration / 2 - 0.1)));
  });
});

describe("stopAt", () => {
  it("entre dos paradas interpola la caja de la cabina; en una parada, la deja igual", () => {
    const s = A.elevator.stops;
    expect(stopAt(s, 2).box).toEqual(s[2].box);
    const medio = stopAt(s, 2.5);
    expect(medio.box[1]).toBeCloseTo((s[2].box[1] + s[3].box[1]) / 2, 6);
    expect(medio.nearest).toBe(3);
    expect(stopAt(s, -3).box).toEqual(s[0].box);
    expect(stopAt(s, 99).box).toEqual(s[s.length - 1].box);
  });
});

describe("vista y zoom", () => {
  it("el plano general pone el render a cubrir el contenedor", () => {
    expect(toScreen([0.5, 0.5], VIEW_GENERAL, 800, 600)).toEqual([400, 300]);
    expect(toScreen([0, 0], VIEW_GENERAL, 800, 600)).toEqual([0, -100]);
  });

  it("el primer plano de cada planta cabe en el contenedor y la acerca", () => {
    for (const f of A.floors) {
      const v = viewFor(f.closeup.rect, 900, 600);
      expect(v.z).toBeGreaterThan(1);
      const [x0, y0] = toScreen([f.closeup.rect[0], f.closeup.rect[1]], v, 900, 600);
      const [x1, y1] = toScreen([f.closeup.rect[2], f.closeup.rect[3]], v, 900, 600);
      expect(x0).toBeGreaterThanOrEqual(-1);
      expect(y0).toBeGreaterThanOrEqual(-1);
      expect(x1).toBeLessThanOrEqual(901);
      expect(y1).toBeLessThanOrEqual(601);
    }
  });

  it("el plano general enseña el edificio entero (con el ascensor) en contenedores anchos y altos", () => {
    for (const [w, h] of [
      [540, 470],
      [900, 500],
      [400, 700],
    ]) {
      const v = viewGeneral(A, w, h);
      const [x0, y0, x1, y1] = buildingRect(A);
      const a = toScreen([x0, y0], v, w, h);
      const b = toScreen([x1, y1], v, w, h);
      expect(a[0]).toBeGreaterThanOrEqual(-1);
      expect(a[1]).toBeGreaterThanOrEqual(-1);
      expect(b[0]).toBeLessThanOrEqual(w + 1);
      expect(b[1]).toBeLessThanOrEqual(h + 1);
    }
  });

  it("la mezcla de vistas empieza y acaba en sus extremos", () => {
    const b = { z: 3, c: [0.2, 0.7] as Punto };
    expect(mixView(VIEW_GENERAL, b, 0)).toEqual(VIEW_GENERAL);
    expect(mixView(VIEW_GENERAL, b, 1).z).toBeCloseTo(3);
  });
});

describe("anclas del render", () => {
  it("traen las plantas de la matriz de permisos, de abajo arriba, con sitios para el equipo", () => {
    // La matriz las da de arriba abajo; el render, de abajo arriba (como el ascensor)
    expect(A.floors.map((f) => f.key)).toEqual(fixture.matrix.zones.map((z) => z.key).reverse());
    for (const f of A.floors) {
      expect(f.outline.length).toBeGreaterThanOrEqual(4);
      expect(f.spots.length).toBeGreaterThan(0);
      for (const [x, y] of [...f.spots, f.plaque]) {
        expect(x).toBeGreaterThan(0);
        expect(x).toBeLessThan(1);
        expect(y).toBeGreaterThan(0);
        expect(y).toBeLessThan(1);
      }
    }
    expect(A.elevator.stops).toHaveLength(A.floors.length);
    expect(A.sign.name).toHaveLength(4);
  });
});

describe("textos y reparto", () => {
  it("pinta cada planta según su estado y la elegida se ilumina", () => {
    expect(floorPaint(null, null, "arte")).toEqual({ modo: 0, luz: 1 });
    expect(floorPaint("open", "arte", "arte")).toEqual({ modo: 1, luz: 1.35 });
    expect(floorPaint("read", "arte", "qa").modo).toBe(2);
    expect(floorPaint("closed", null, "qa").modo).toBe(3);
    expect(floorPaint("reachable", "qa", "arte")).toEqual({ modo: 4, luz: 0.6 });
  });

  it("el nombre cabe en el cartel y la pantallita dice planta y nombre", () => {
    expect(signFontSize("Estudio Noelia")).toBeLessThanOrEqual(65);
    expect(signFontSize("Un estudio con un nombre larguísimo de verdad")).toBeLessThan(30);
    expect(cabinText(2, "Programación")).toBe("2 · Programación");
  });

  it("como mucho 3 burbujas por planta; si hay más gente, la cuarta es «+N»", () => {
    const sitios = rowSpots([400, 200], "Arte");
    expect(sitios).toHaveLength(4);
    expect(placePeople(["a", "b", "c"], sitios)).toEqual({ placed: ["a", "b", "c"].map((person, k) => ({ person, at: sitios[k] })), extra: 0 });
    const r = placePeople(["a", "b", "c", "d", "e"], sitios);
    expect(r.placed.map((p) => p.person)).toEqual(["a", "b", "c"]);
    expect(r.extra).toBe(2);
    expect(placePeople(["a", "b", "c", "d"], sitios).extra).toBe(1);
    // Con menos sitios que el máximo, también deja hueco para «+N»
    const dos: Punto[] = [
      [0, 0],
      [1, 0],
    ];
    expect(placePeople(["a", "b", "c"], dos)).toMatchObject({ extra: 2 });
  });
});

describe("rowSpots", () => {
  it("pone el equipo en fila a la izquierda del letrero, sin tocarlo y sin pisarse", () => {
    const placa: Punto = [400, 200];
    const sitios = rowSpots(placa, "Programación", 4, 32, 4);
    expect(sitios).toHaveLength(4);
    const bordeIzquierdo = 400 - plaqueWidth("Programación") / 2;
    for (const [x, y] of sitios) {
      expect(x + 16).toBeLessThan(bordeIzquierdo);
      expect(y).toBe(216);
    }
    for (let k = 1; k < sitios.length; k++) expect(sitios[k - 1][0] - sitios[k][0]).toBe(36);
  });
});
