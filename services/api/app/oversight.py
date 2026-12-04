"""Supervisión del estudio (pantalla 9 · B): simulacro de cuenta comprometida, desviaciones de los accesos acordados y
plan de limpieza del almacenamiento. Funciones puras: los routers les pasan los datos y se prueban sin base.
"""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from app import people
from app.models import ROLES
from app.permissions import PERMISSIONS, ROLE_INFO, ZONES, allowed, granted, zone_state

# Lo que se haría con cada permiso, dicho corto (el simulacro lo enumera por planta)
_LABEL = {p.key: p.label for p in PERMISSIONS} | {
    "games.manage": "Crear y archivar juegos",
    "builds.upload": "Subir builds",
    "deploys.operate": "Lanzar despliegues",
    "deploys.promote": "Acelerar despliegues ya aprobados",
    "deploys.approve": "Dar la segunda llave a un lanzamiento",
    "liveops.change": "Cambiar la configuración",
    "liveops.approve": "Aprobar cambios críticos de LiveOps",
    "liveops.keys": "Crear claves de API de los juegos",
    "qa.triage": "Clasificar bugs",
    "assets.upload": "Subir assets",
    "assets.comment": "Comentar en la revisión",
    "assets.approve": "Aprobar assets",
    "assets.budgets": "Cambiar los presupuestos de assets",
    "studio.edit": "Editar el estudio",
    "studio.rules": "Cambiar las reglas del guardián",
    "team.invite": "Invitar a gente",
    "team.manage": "Cambiar roles y quitar gente",
}
# Permisos de su planta que no cambian nada (verificar la crónica solo la lee)
_NO_CHANGE = {"audit.verify"}

# ---------- Simulacro: ¿qué podría hacer alguien con esta cuenta, sin nadie más? ----------

# Permisos que una sola cuenta no puede usar para cambiar nada: necesitan que otra persona lo pida antes
NEEDS_SOMEONE_ELSE = {
    "deploys.approve": "Solo da la segunda llave a lo que pide otra persona",
    "liveops.approve": "Solo aprueba lo que propone otra persona",
}


def drill(role: str, *, limited: bool, games: list[str] | None, approvals: dict[str, int]) -> dict:
    """Simulacro de cuenta comprometida. No cambia nada: calcula, con la matriz de permisos y las reglas del guardián,
    lo que esa cuenta alcanzaría sola.

    - `reachable`: la cuenta sola puede cambiar algo en esa planta (candado abierto, en coral).
    - `guarded`: tiene el permiso, pero cada cambio necesita la llave de otra persona.
    - `read` / `closed`: la ve sin tocar nada / ni la ve.
    """
    prod_two_keys = people.approvals_for("deploys.production", approvals) >= 2
    scope = f"solo en {', '.join(games)}" if limited and games else None
    zones = []
    for zone in ZONES:
        state = zone_state(zone, role, limited=limited)
        alone: list[str] = []
        guarded: list[str] = []
        for key in zone.permissions:
            if not allowed(key, role, limited=limited) or key in _NO_CHANGE:
                continue
            label = _LABEL[key]
            if key in NEEDS_SOMEONE_ELSE:
                guarded.append(f"{label} ({NEEDS_SOMEONE_ELSE[key].lower()})")
            elif key == "deploys.operate":
                alone.append(f"{label} en dev y qa" if prod_two_keys else f"{label}, también en prod")
            elif key == "liveops.change":
                alone.append(f"{label}, dentro del corredor seguro")
                guarded.append("Cambios críticos en LiveOps (doble llave)")
            else:
                alone.append(label)
        if state == "open":
            state = "reachable" if alone else "guarded"
        zones.append(
            {
                "key": zone.key,
                "label": zone.label,
                "state": state,
                "can": alone,
                "guarded": guarded,
                "scope": scope if state == "reachable" else None,
            }
        )

    # Producción: lo que tocaría en el entorno prod sin la llave de nadie
    has = set(granted(role, limited=limited))
    prod_alone: list[str] = []
    prod_guarded: list[str] = []
    bounded: list[str] = []
    if "deploys.operate" in has:
        (prod_guarded if prod_two_keys else prod_alone).append("Publicar builds en producción")
    if "liveops.change" in has:
        bounded.append("Ajustar la configuración de prod dentro del corredor seguro")
        prod_guarded.append("Cambios críticos de la configuración de prod")
    # Invitar a otra cuenta salta cualquier doble llave: con ella se daría la segunda llave a sí mismo
    escalation = "team.invite" in has
    if escalation:
        prod_alone.append("Invitar a otra cuenta y darse con ella la segunda llave")
    reachable = [z for z in zones if z["state"] == "reachable"]
    return {
        "role": role,
        "role_label": ROLE_INFO[role][0],
        "limited": limited,
        "games": games,
        "zones": zones,
        "reachable": len(reachable),
        "production": {
            "alone": prod_alone,
            "bounded": bounded,
            "guarded": prod_guarded,
            "double_key": prod_two_keys,
        },
        "escalation": escalation,
    }


# ---------- Desviaciones: lo que cambió desde la foto de accesos acordada ----------


def _weight(role: str) -> int:
    return len(granted(role))


def snapshot(members: list[dict], rules: dict[str, int]) -> dict:
    """La foto de los accesos: rol, juegos y fin de cada miembro activo, y las llaves de cada regla."""
    return {
        "members": {
            str(m["user_id"]): {
                "name": m["name"],
                "role": m["role"],
                "game_ids": sorted(str(g) for g in m["game_ids"]) if m["game_ids"] else None,
                "expires_at": m["expires_at"].isoformat() if m["expires_at"] else None,
            }
            for m in members
        },
        "rules": {g.key: people.approvals_for(g.key, rules) for g in people.GUARD_ACTIONS},
    }


def _date(iso: str | None) -> str:
    if not iso:
        return "sin fecha"
    d = datetime.fromisoformat(iso)
    months = ("ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic")
    return f"{d.day} {months[d.month - 1]}"


def drift(agreed: dict, current: dict) -> list[dict]:
    """Diferencias entre la foto acordada y la de ahora. `wider`: da más acceso que lo acordado (lo que se mira
    primero); lo que lo reduce también se enseña, porque tampoco estaba acordado."""
    items: list[dict] = []
    before, now = agreed.get("members", {}), current["members"]
    role_name = {r: ROLE_INFO[r][0] for r in ROLES}
    for uid, m in now.items():
        old = before.get(uid)
        if old is None:
            items.append(
                {
                    "kind": "member_added",
                    "user_id": uid,
                    "name": m["name"],
                    "text": f"{m['name']} entró como {role_name[m['role']].lower()}",
                    "wider": True,
                }
            )
            continue
        if old["role"] != m["role"]:
            items.append(
                {
                    "kind": "role_changed",
                    "user_id": uid,
                    "name": m["name"],
                    "text": f"{m['name']}: de {role_name[old['role']].lower()} a {role_name[m['role']].lower()}",
                    "wider": _weight(m["role"]) > _weight(old["role"]),
                }
            )
        if old["game_ids"] != m["game_ids"]:
            wider = m["game_ids"] is None or (old["game_ids"] is not None and len(m["game_ids"]) > len(old["game_ids"]))
            items.append(
                {
                    "kind": "games_changed",
                    "user_id": uid,
                    "name": m["name"],
                    "text": f"{m['name']}: cambian sus juegos"
                    + (" (ahora todos)" if m["game_ids"] is None else f" ({len(m['game_ids'])})"),
                    "wider": wider,
                }
            )
        if old["expires_at"] != m["expires_at"]:
            wider = m["expires_at"] is None or (old["expires_at"] is not None and m["expires_at"] > old["expires_at"])
            items.append(
                {
                    "kind": "expires_changed",
                    "user_id": uid,
                    "name": m["name"],
                    "text": f"Pase de {m['name']}: {_date(old['expires_at'])} → {_date(m['expires_at'])}",
                    "wider": wider,
                }
            )
    for uid, old in before.items():
        if uid not in now:
            items.append(
                {
                    "kind": "member_removed",
                    "user_id": uid,
                    "name": old["name"],
                    "text": f"{old['name']} ya no está en el estudio",
                    "wider": False,
                }
            )
    labels = {g.key: g.label for g in people.GUARD_ACTIONS}
    for action, n in current["rules"].items():
        was = agreed.get("rules", {}).get(action)
        if was is not None and was != n:
            items.append(
                {
                    "kind": "rule_changed",
                    "user_id": None,
                    "name": None,
                    "text": f"{labels[action]}: de {was} a {n} {'llave' if n == 1 else 'llaves'}",
                    "wider": n < was,
                }
            )
    items.sort(key=lambda i: (not i["wider"], i["text"]))
    return items


# ---------- Limpieza del almacenamiento: qué builds libera una regla de conservación ----------


@dataclass(frozen=True)
class StoredBuild:
    id: UUID
    game_id: UUID
    platform: str
    number: int
    size_bytes: int
    status: str


def cleanup_plan(builds: list[StoredBuild], keep: int, protected: set[UUID]) -> list[StoredBuild]:
    """Builds que se liberarían conservando las `keep` más recientes de cada juego y plataforma. Nunca las protegidas
    (publicadas en algún entorno o en un despliegue en curso), aunque sean antiguas."""
    groups: dict[tuple[UUID, str], list[StoredBuild]] = {}
    for b in builds:
        if b.status == "uploaded":
            groups.setdefault((b.game_id, b.platform), []).append(b)
    out: list[StoredBuild] = []
    for group in groups.values():
        group.sort(key=lambda b: b.number, reverse=True)
        out.extend(b for b in group[keep:] if b.id not in protected)
    return sorted(out, key=lambda b: (str(b.game_id), b.platform, b.number))
