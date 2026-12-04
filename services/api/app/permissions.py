"""Qué puede hacer cada rol: la única fuente de verdad.

Los routers piden permiso con `require("assets.upload")` (o leen `roles_for(...)`), y la web pinta la matriz con
`GET /v1/permissions`, que sale de esta misma tabla: lo que se enseña es exactamente lo que se aplica.
"""

from dataclasses import dataclass

from app.models import ROLES

ROLE_INFO: dict[str, tuple[str, str]] = {
    "owner": ("Propietario", "Todo. Es el único que puede nombrar o quitar a otros propietarios."),
    "admin": ("Administrador", "Gestiona el estudio, el equipo, los juegos y aprueba los cambios críticos."),
    "developer": ("Desarrollo", "Sube builds, lanza despliegues, propone cambios en LiveOps y trabaja con assets."),
    "qa": ("QA", "Clasifica los bugs y comenta en la revisión de assets."),
    "artist": ("Arte", "Sube modelos 3D al museo y los manda a revisión."),
    "viewer": ("Lectura", "Lo ve todo y no cambia nada."),
}

# Roles que puede tener un pase limitado a algunos juegos: nada que gestione el estudio entero
PASS_ROLES = ("developer", "qa", "artist", "viewer")

_ALL = ROLES
_LEADS = ("owner", "admin")
_DEV = ("owner", "admin", "developer")


@dataclass(frozen=True)
class Permission:
    key: str
    group: str
    label: str
    roles: tuple[str, ...]
    # Si un pase limitado a algunos juegos puede hacerlo (lo del estudio entero, no)
    for_passes: bool = True


PERMISSIONS: tuple[Permission, ...] = (
    Permission("games.view", "Juegos", "Ver sus juegos: builds, despliegues, LiveOps, QA, telemetría y assets", _ALL),
    Permission("games.manage", "Juegos", "Crear, renombrar y archivar juegos", _LEADS, for_passes=False),
    Permission("builds.upload", "Builds", "Subir builds", _DEV),
    Permission("deploys.operate", "Despliegues", "Lanzar, pausar, reanudar y revertir despliegues graduales", _DEV),
    Permission("deploys.promote", "Despliegues", "Saltarse la espera de una etapa del despliegue", _LEADS),
    Permission("liveops.change", "LiveOps", "Proponer cambios de configuración y revertir configuración", _DEV),
    Permission(
        "liveops.approve", "LiveOps", "Aprobar o rechazar cambios críticos (segunda llave) y definir parámetros", _LEADS
    ),
    Permission("liveops.keys", "LiveOps", "Crear, ver y revocar las claves de los juegos", _LEADS),
    Permission("qa.triage", "QA", "Resolver, descartar y reabrir bugs", ("owner", "admin", "developer", "qa")),
    Permission(
        "assets.upload",
        "Assets",
        "Subir modelos y versiones, editar su ficha y mandarlos a revisión",
        ("owner", "admin", "developer", "artist"),
    ),
    Permission(
        "assets.comment", "Assets", "Comentar en la revisión de assets", ("owner", "admin", "developer", "artist", "qa")
    ),
    Permission("assets.approve", "Assets", "Aprobar assets o pedir cambios", _LEADS),
    Permission("assets.budgets", "Assets", "Cambiar los presupuestos por plataforma", _LEADS, for_passes=False),
    Permission("studio.edit", "Estudio", "Cambiar el nombre y el identificador del estudio", _LEADS, for_passes=False),
    Permission("audit.view", "Estudio", "Ver la crónica del estudio (quién hizo qué)", _ALL, for_passes=False),
    Permission(
        "audit.verify", "Estudio", "Verificar la cadena de hashes de la crónica entera", _LEADS, for_passes=False
    ),
    Permission("team.view", "Equipo", "Ver quién está en el equipo y con qué rol", _ALL, for_passes=False),
    Permission("team.invite", "Equipo", "Invitar por enlace y crear pases de freelance", _LEADS, for_passes=False),
    Permission(
        "team.manage",
        "Equipo",
        "Cambiar roles y quitar miembros (a un propietario solo lo toca otro propietario)",
        _LEADS,
        for_passes=False,
    ),
)

_BY_KEY = {p.key: p for p in PERMISSIONS}


def roles_for(key: str) -> tuple[str, ...]:
    return _BY_KEY[key].roles


def allowed(key: str, role: str, *, limited: bool = False) -> bool:
    """¿Puede este rol hacerlo? `limited`: es un pase restringido a algunos juegos."""
    permission = _BY_KEY[key]
    return role in permission.roles and (permission.for_passes or not limited)


def granted(role: str, *, limited: bool = False) -> list[str]:
    """Las claves de permiso que tiene este rol (la web oculta lo demás en vez de dejar que choque con un 403)."""
    return [p.key for p in PERMISSIONS if allowed(p.key, role, limited=limited)]


def matrix() -> dict:
    return {
        "roles": [{"key": r, "label": ROLE_INFO[r][0], "description": ROLE_INFO[r][1]} for r in ROLES],
        "permissions": [
            {"key": p.key, "group": p.group, "label": p.label, "roles": list(p.roles), "for_passes": p.for_passes}
            for p in PERMISSIONS
        ],
        "pass_roles": list(PASS_ROLES),
    }
