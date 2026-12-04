import { describe as group, expect, it } from "vitest";

import { accessLabel, canEdit, describe, grantableRoles, invitationUrl, type Matrix, type Member } from "./team";

const NOW = new Date("2026-12-04T10:00:00Z");
const member = (over: Partial<Member>): Member => ({
  user_id: "u",
  name: "Iván",
  email: "ivan@x",
  role: "artist",
  expires_at: null,
  game_ids: null,
  games: null,
  note: null,
  invited_by: null,
  joined_at: NOW.toISOString(),
  status: "active",
  you: false,
  ...over,
});
const MATRIX = { roles: [], permissions: [], zones: [], pass_roles: ["developer", "qa", "artist", "viewer"] } as Matrix;

group("accessLabel", () => {
  it("sin fecha no dice nada", () => expect(accessLabel(null, NOW)).toBeNull());
  it("futuro: hasta el día", () => expect(accessLabel("2026-12-16T10:00:00Z", NOW)).toBe("hasta el 16 dic"));
  it("mañana y hoy", () => {
    expect(accessLabel("2026-12-05T10:00:00Z", NOW)).toBe("caduca mañana");
    expect(accessLabel("2026-12-04T15:00:00Z", NOW)).toBe("caduca hoy");
  });
  it("pasado: cuánto hace", () => {
    expect(accessLabel("2026-12-01T10:00:00Z", NOW)).toBe("caducó hace 3 días");
    expect(accessLabel("2026-12-04T09:00:00Z", NOW)).toBe("caducó ayer");
  });
});

group("canEdit (las mismas reglas que la API)", () => {
  it("nadie se toca a sí mismo", () => expect(canEdit("owner", member({ you: true }))).toBe(false));
  it("un admin no toca a un propietario; un propietario sí", () => {
    expect(canEdit("admin", member({ role: "owner" }))).toBe(false);
    expect(canEdit("owner", member({ role: "owner" }))).toBe(true);
    expect(canEdit("admin", member({ role: "qa" }))).toBe(true);
  });
  it("sin rol de gestión, nada", () => expect(canEdit("developer", member({}))).toBe(false));
});

group("grantableRoles", () => {
  it("un admin no nombra propietarios", () => expect(grantableRoles("admin", MATRIX, false)).not.toContain("owner"));
  it("un pase solo lleva roles de trabajo", () =>
    expect(grantableRoles("owner", MATRIX, true)).toEqual(["developer", "qa", "artist", "viewer"]));
  it("el propietario puede dar cualquiera", () => expect(grantableRoles("owner", MATRIX, false)[0]).toBe("owner"));
});

group("describe (la crónica en frases)", () => {
  it("invitaciones y miembros", () => {
    expect(describe({ action: "invitation.created", data: { role: "qa", note: "Noelia" } })).toBe(
      "creó una invitación como QA («Noelia»)",
    );
    expect(describe({ action: "member.joined", data: { role: "artist", games: ["Cripta"] } })).toBe(
      "entró en el equipo como arte (pase de freelance)",
    );
    expect(
      describe({ action: "member.updated", data: { name: "Paula", changes: { role: { to: "viewer" }, expires_at: { to: null } } } }),
    ).toBe("cambió el acceso de Paula: ahora es lectura, sin fecha de fin");
  });
  it("lo desconocido sale con su código", () => expect(describe({ action: "algo.nuevo", data: {} })).toBe("algo.nuevo"));
});

it("invitationUrl junta el origen y la ruta con el secreto en el fragmento", () =>
  expect(invitationUrl("/invitacion#t=gmsinv_abc", "https://gms.dev")).toBe("https://gms.dev/invitacion#t=gmsinv_abc"));
