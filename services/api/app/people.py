"""Personas y accesos (pantalla 9): presencia voluntaria, kit de bienvenida, limpieza de permisos y guardián.

Todo son funciones puras sobre datos ya leídos: los routers consultan la base y esto decide. Así se prueba sin
PostgreSQL y la web enseña exactamente lo que se calcula aquí.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta

from app.models import ROLES
from app.permissions import PASS_ROLES, ROLE_INFO, ZONES, allowed, zone_state

# ---------- Presencia (voluntaria) ----------

PRESENCE = {"available": "Disponible", "busy": "Ocupado", "away": "Ausente"}
PRESENCE_HOURS = 8  # se apaga sola: nadie se queda «Disponible» para siempre por olvido


def presence_of(status: str | None, until: datetime | None, now: datetime) -> str | None:
    """Lo que la persona compartió, si sigue en vigor. GMS no deduce la presencia de la actividad de nadie."""
    if status in PRESENCE and until is not None and until > now:
        return status
    return None


# ---------- Kit de bienvenida ----------


@dataclass(frozen=True)
class Step:
    key: str
    label: str
    detail: str
    # Qué lo marca solo: un permiso usado («builds.upload») o «avatar». None: se marca a mano.
    auto: str | None = None


_CLI = Step("cli.login", "Instala la CLI y entra", "go install ./cmd/gms · gms login")
_PHOTO = Step("perfil.foto", "Pon tu foto de perfil", "Mi perfil → Subir foto (o la de tu proveedor)", "avatar")
_PRESENCE = Step(
    "perfil.disponibilidad", "Decide si compartes tu disponibilidad", "Equipo → Personas. Es voluntario y caduca sola"
)
_LEAD = (
    Step("team.invite", "Invita a alguien al estudio", "Equipo → Invitar por email", "team.invite"),
    Step("guard.review", "Revisa las reglas del guardián", "Equipo → Accesos → Reglas de acceso"),
    Step("audit.verify", "Verifica la crónica del estudio", "Equipo → Auditoría → Verificar la cadena"),
)

KIT_STEPS: dict[str, tuple[Step, ...]] = {
    "owner": (_PHOTO, _PRESENCE, *_LEAD),
    "admin": (_PHOTO, _PRESENCE, *_LEAD),
    "developer": (
        _PHOTO,
        _PRESENCE,
        _CLI,
        Step("builds.upload", "Sube tu primera build", "gms build push --platform web dist/", "builds.upload"),
        Step("deploys.operate", "Lanza un despliegue gradual", "Despliegues → Lanzar, o gms deploy", "deploys.operate"),
        Step("liveops.change", "Cambia un parámetro en dev", "LiveOps → entorno dev", "liveops.change"),
    ),
    "artist": (
        _PHOTO,
        _PRESENCE,
        _CLI,
        Step("assets.upload", "Sube tu primer modelo al museo", "gms asset push modelo.glb", "assets.upload"),
        Step("assets.comment", "Comenta en una revisión", "Assets → un modelo → Revisión", "assets.comment"),
    ),
    "qa": (
        _PHOTO,
        _PRESENCE,
        Step("qa.play", "Juega la build de QA y reporta con F8", "El reporte lleva la repetición exacta"),
        Step("qa.triage", "Clasifica un bug", "Time-Travel QA → Resolver o descartar", "qa.triage"),
        Step("qa.reproduce", "Reproduce un bug en tu PC", "gms reproduce <número>"),
    ),
    "viewer": (
        _PHOTO,
        _PRESENCE,
        Step("tour", "Recorre las pantallas de un juego", "G + B, D, L, Q, T o A para saltar entre ellas"),
    ),
}

KIT_CONNECTIONS: dict[str, tuple[tuple[str, str], ...]] = {
    "owner": (("Web", "Todo el estudio"),),
    "admin": (("Web", "Todo el estudio"),),
    "developer": (
        ("CLI", "gms build · deploy · rollout"),
        ("SDK", "@gms/sdk: configuración en vivo y telemetría"),
    ),
    "artist": (("CLI", "gms asset push · pull · search"),),
    "qa": (("CLI", "gms bugs · gms reproduce"),),
    "viewer": (("Web", "Solo lectura"),),
}


def kit(role: str, *, limited: bool, done: set[str], used: set[str], has_photo: bool) -> dict:
    """Kit de bienvenida de un rol: accesos (zonas), conexiones y pasos, con los que ya están hechos."""
    steps = []
    for step in KIT_STEPS[role]:
        if step.auto == "avatar":
            is_done = has_photo
        elif step.auto:
            is_done = step.auto in used
        else:
            is_done = step.key in done
        steps.append(
            {
                "key": step.key,
                "label": step.label,
                "detail": step.detail,
                "auto": step.auto is not None,
                "done": is_done,
            }
        )
    return {
        "role": role,
        "role_label": ROLE_INFO[role][0],
        "zones": [{"key": z.key, "label": z.label, "state": zone_state(z, role, limited=limited)} for z in ZONES],
        "connections": [{"name": n, "detail": d} for n, d in KIT_CONNECTIONS[role]],
        "steps": steps,
        "done": sum(1 for s in steps if s["done"]),
        "total": len(steps),
    }


def manual_steps(role: str) -> set[str]:
    return {s.key for s in KIT_STEPS[role] if s.auto is None}


# ---------- Limpieza de permisos ----------

UNUSED_DAYS = 30
EXPIRING_DAYS = 7


@dataclass(frozen=True)
class MemberAccess:
    user_id: str
    name: str
    role: str
    limited: bool
    joined_at: datetime
    expires_at: datetime | None
    reviewed_at: datetime | None
    # Último uso de cada permiso
    uses: dict[str, datetime]


def open_zones(role: str, limited: bool) -> list[str]:
    return [z.key for z in ZONES if zone_state(z, role, limited=limited) == "open"]


def lighter_role(role: str, limited: bool, needed: set[str]) -> str | None:
    """El rol con menos zonas abiertas que sigue abriendo las que usa. None si no hay uno más ligero."""
    current = len(open_zones(role, limited))
    candidates = [
        r for r in ROLES if r != "owner" and (not limited or r in PASS_ROLES) and needed <= set(open_zones(r, limited))
    ]
    best = min(candidates, key=lambda r: (len(open_zones(r, limited)), -ROLES.index(r)), default=None)
    if best is None or len(open_zones(best, limited)) >= current:
        return None
    return best


def access_review(members: list[MemberAccess], now: datetime) -> dict:
    """Accesos sin usar en 30 días y pases a punto de caducar. Solo mira si se usó cada permiso, nunca la actividad."""
    since = now - timedelta(days=UNUSED_DAYS)
    items = []
    for m in members:
        if m.expires_at is not None and m.expires_at <= now:
            continue  # un pase caducado ya no abre nada
        if m.expires_at is not None and m.expires_at <= now + timedelta(days=EXPIRING_DAYS):
            items.append({"kind": "expiring", "user_id": m.user_id, "name": m.name, "expires_at": m.expires_at})
        if m.joined_at > since or (m.reviewed_at is not None and m.reviewed_at > since) or m.role == "owner":
            continue  # recién llegado, revisado hace poco, o el propietario (no se baja a sí mismo)
        used, unused = set(), []
        for z in ZONES:
            if zone_state(z, m.role, limited=m.limited) != "open":
                continue
            last = max(
                (m.uses[p] for p in z.permissions if p in m.uses and allowed(p, m.role, limited=m.limited)),
                default=None,
            )
            if last is not None and last > since:
                used.add(z.key)
            else:
                unused.append(z.key)
        if unused:
            items.append(
                {
                    "kind": "unused",
                    "user_id": m.user_id,
                    "name": m.name,
                    "role": m.role,
                    "zones": unused,
                    "suggestion": lighter_role(m.role, m.limited, used),
                }
            )
    return {
        "unused": sum(len(i["zones"]) for i in items if i["kind"] == "unused"),
        "expiring": sum(1 for i in items if i["kind"] == "expiring"),
        "items": items,
    }


# ---------- Guardián de producción ----------


@dataclass(frozen=True)
class GuardAction:
    key: str
    label: str
    description: str
    default: int
    # La doble llave de LiveOps para lo crítico no se puede quitar
    configurable: bool
    approver_permission: str


GUARD_ACTIONS: tuple[GuardAction, ...] = (
    GuardAction(
        "deploys.production",
        "Publicar en producción",
        "Lanzar una build en el entorno prod",
        1,
        True,
        "deploys.approve",
    ),
    GuardAction(
        "liveops.critical",
        "Cambios críticos en LiveOps",
        "Parámetros críticos o fuera del corredor seguro",
        2,
        False,
        "liveops.approve",
    ),
)
GUARD_BY_KEY = {g.key: g for g in GUARD_ACTIONS}


def approvals_for(action: str, stored: dict[str, int]) -> int:
    g = GUARD_BY_KEY[action]
    return stored.get(action, g.default) if g.configurable else g.default


def approvers(action: str) -> list[str]:
    """Roles que pueden dar la segunda llave (de la matriz de permisos)."""
    permission = GUARD_BY_KEY[action].approver_permission
    return [r for r in ROLES if allowed(permission, r)]
