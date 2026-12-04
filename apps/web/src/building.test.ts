import { describe, expect, it } from "vitest";

import { compareRoles, elevatorKey, formatBytes, peopleByFloor, selectionAccess, zoneStates } from "./building";
import fixture from "./fixtures/permissions.json";
import type { Matrix, Member, Role } from "./team";

// Generado por la API (services/api/tests/test_access.py, que comprueba que está al día)
const matrix = fixture.matrix as Matrix;
const expected = fixture.zone_states as Record<Role, Record<"full" | "pass", Record<string, string>>>;

const member = (name: string, role: Role, extra: Partial<Member> = {}): Member => ({
  user_id: name,
  name,
  email: `${name}@demo.gms`,
  role,
  expires_at: null,
  game_ids: null,
  games: null,
  note: null,
  invited_by: null,
  joined_at: "2026-11-01T00:00:00Z",
  status: "active",
  you: false,
  ...extra,
});

describe("edificio del estudio", () => {
  it("el simulador ilumina exactamente lo que calcula la API, rol a rol, también con pase", () => {
    for (const role of matrix.roles.map((r) => r.key)) {
      expect(zoneStates(matrix, role, false)).toEqual(expected[role].full);
      expect(zoneStates(matrix, role, true)).toEqual(expected[role].pass);
    }
  });

  it("las plantas van de arriba abajo como en la imagen", () => {
    expect(matrix.zones.map((z) => z.label)).toEqual(["Producción", "LiveOps", "Programación", "Arte", "QA"]);
  });

  it("compara dos roles: lo que se gana y lo que se pierde", () => {
    const up = compareRoles(matrix, "artist", "admin");
    expect(up.gained).toContain("Aprobar assets o pedir cambios");
    expect(up.lost).toEqual([]);
    const down = compareRoles(matrix, "developer", "viewer");
    expect(down.gained).toEqual([]);
    expect(down.lost).toContain("Subir builds");
  });

  it("cada persona en la planta de su rol; quien solo lee o tiene el pase caducado no ocupa sala", () => {
    const floors = peopleByFloor(
      [
        member("Lucía", "owner"),
        member("Marcos", "developer"),
        member("Sara", "artist", { game_ids: ["g1"] }),
        member("Paula", "qa", { status: "expired" }),
        member("Inversor", "viewer"),
      ],
      matrix.zones,
    );
    expect(floors.produccion.map((m) => m.name)).toEqual(["Lucía"]);
    expect(floors.arte.map((m) => m.name)).toEqual(["Sara"]);
    expect(floors.qa).toEqual([]);
    expect(Object.values(floors).flat()).toHaveLength(3);
  });

  it("un pase se simula con lo que da un pase, no con todo el rol", () => {
    expect(selectionAccess({ kind: "person", member: member("Sara", "artist", { game_ids: ["g1"] }) })).toEqual({
      role: "artist",
      limited: true,
    });
  });

  it("el ascensor se maneja con el teclado", () => {
    const keys = matrix.zones.map((z) => z.key);
    expect(elevatorKey(keys, null, "ArrowDown")).toBe("produccion");
    expect(elevatorKey(keys, "liveops", "ArrowUp")).toBe("produccion");
    expect(elevatorKey(keys, "produccion", "ArrowUp")).toBe("produccion");
    expect(elevatorKey(keys, "arte", "ArrowDown")).toBe("qa");
    expect(elevatorKey(keys, "qa", "ArrowDown")).toBe("qa");
    expect(elevatorKey(keys, "arte", "Home")).toBe("produccion");
    expect(elevatorKey(keys, "arte", "End")).toBe("qa");
    expect(elevatorKey(keys, "arte", "x")).toBeNull();
  });

  it("escribe tamaños a la española", () => {
    expect(formatBytes(18.4 * 1024 ** 3)).toBe("18,4 GB");
    expect(formatBytes(918)).toBe("918 B");
    expect(formatBytes(126_035_422)).toBe("120 MB");
    expect(formatBytes(12_603_542)).toBe("12 MB");
  });
});
