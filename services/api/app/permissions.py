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
    Permission(
        "deploys.approve", "Despliegues", "Dar la segunda llave a un lanzamiento en producción (guardián)", _LEADS
    ),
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
    Permission(
        "studio.rules", "Estudio", "Cambiar las reglas del guardián de producción", ("owner",), for_passes=False
    ),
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

# Lo que se puede hacer sin cambiar nada: con solo esto, una zona del edificio se ve pero no se abre
READ_ONLY = frozenset({"games.view", "team.view", "audit.view"})


@dataclass(frozen=True)
class Zone:
    """Una planta del edificio del estudio (pantalla 9). Se abre con cualquiera de sus permisos."""

    key: str
    label: str
    description: str
    permissions: tuple[str, ...]


# De arriba abajo, como las plantas del edificio. Cada permiso que cambia algo está en una sola zona.
ZONES: tuple[Zone, ...] = (
    Zone(
        "produccion",
        "Producción",
        "Publicar en producción, aprobar lo crítico y llevar el estudio",
        (
            "deploys.promote",
            "deploys.approve",
            "liveops.approve",
            "liveops.keys",
            "assets.approve",
            "assets.budgets",
            "games.manage",
            "studio.edit",
            "studio.rules",
            "audit.verify",
            "team.invite",
            "team.manage",
        ),
    ),
    Zone("liveops", "LiveOps", "Parámetros y eventos en vivo", ("liveops.change",)),
    Zone("programacion", "Programación", "Builds y despliegues graduales", ("builds.upload", "deploys.operate")),
    Zone("arte", "Arte", "Museo de assets: subir modelos y revisarlos", ("assets.upload", "assets.comment")),
    Zone("qa", "QA", "Clasificar y reproducir bugs", ("qa.triage",)),
)

# Qué permiso usa cada acción de la crónica (para saber si un acceso se usa: «Limpieza de permisos»)
ACTION_PERMISSION: dict[str, str] = {
    "game.created": "games.manage",
    "game.renamed": "games.manage",
    "game.archived": "games.manage",
    "game.restored": "games.manage",
    "studio.updated": "studio.edit",
    "guard.rule_changed": "studio.rules",
    "api_key.created": "liveops.keys",
    "api_key.revoked": "liveops.keys",
    "build.registered": "builds.upload",
    "build.uploaded": "builds.upload",
    "deploy.started": "deploys.operate",
    "deploy.released": "deploys.operate",
    "deploy.requested": "deploys.operate",
    "deploy.paused": "deploys.operate",
    "deploy.resumed": "deploys.operate",
    "deploy.rolled_back": "deploys.operate",
    # Con una persona detrás («Promover»); las del controlador no tienen autor y no cuentan
    "deploy.advanced": "deploys.promote",
    "deploy.completed": "deploys.promote",
    "deploy.approved": "deploys.approve",
    "deploy.rejected": "deploys.approve",
    "config.changed": "liveops.change",
    "config.proposed": "liveops.change",
    "config.reverted": "liveops.change",
    "config.approved": "liveops.approve",
    "config.rejected": "liveops.approve",
    "config.parameters_defined": "liveops.approve",
    "bug.status_changed": "qa.triage",
    "asset.created": "assets.upload",
    "asset.uploaded": "assets.upload",
    "asset.updated": "assets.upload",
    "asset.commented": "assets.comment",
    "asset.review_status_changed": "assets.approve",
    "asset.reprocess_requested": "assets.upload",
    "asset.stage_advanced": "assets.approve",
    "asset.stage_changed": "assets.approve",
    "asset.pipeline_changed": "assets.budgets",
    "asset.dependency_added": "assets.upload",
    "asset.dependency_removed": "assets.upload",
    "asset.set_created": "assets.upload",
    "asset.set_deleted": "assets.upload",
    "asset.in_game": "assets.approve",
    "asset.sent_to_arena": "liveops.change",
    "asset.removed_from_arena": "liveops.change",
    "asset_budget.changed": "assets.budgets",
    "asset_budget.reset": "assets.budgets",
    "invitation.created": "team.invite",
    "invitation.revoked": "team.invite",
    "member.updated": "team.manage",
    "member.removed": "team.manage",
    "member.offboarded": "team.manage",
    "access.agreed": "studio.rules",
    "retention.changed": "studio.edit",
    "storage.cleaned": "studio.edit",
}


def roles_for(key: str) -> tuple[str, ...]:
    return _BY_KEY[key].roles


def allowed(key: str, role: str, *, limited: bool = False) -> bool:
    """¿Puede este rol hacerlo? `limited`: es un pase restringido a algunos juegos."""
    permission = _BY_KEY[key]
    return role in permission.roles and (permission.for_passes or not limited)


def granted(role: str, *, limited: bool = False) -> list[str]:
    """Las claves de permiso que tiene este rol (la web oculta lo demás en vez de dejar que choque con un 403)."""
    return [p.key for p in PERMISSIONS if allowed(p.key, role, limited=limited)]


def zone_state(zone: Zone, role: str, *, limited: bool = False) -> str:
    """open: la abre · read: la ve sin cambiar nada · closed: ni la ve (zonas sin acceso, en gris)."""
    if any(allowed(k, role, limited=limited) for k in zone.permissions):
        return "open"
    return "read" if allowed("games.view", role, limited=limited) else "closed"


def matrix() -> dict:
    return {
        "roles": [{"key": r, "label": ROLE_INFO[r][0], "description": ROLE_INFO[r][1]} for r in ROLES],
        "permissions": [
            {"key": p.key, "group": p.group, "label": p.label, "roles": list(p.roles), "for_passes": p.for_passes}
            for p in PERMISSIONS
        ],
        "pass_roles": list(PASS_ROLES),
        "zones": [
            {"key": z.key, "label": z.label, "description": z.description, "permissions": list(z.permissions)}
            for z in ZONES
        ],
    }
