import re
import unicodedata
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.permissions import granted

Platform = Literal["steam", "playstation", "switch", "web"]
Engine = Literal["unity", "unreal", "godot", "web", "custom"]
SLUG = r"^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$"


def slugify(value: str) -> str:
    # «Ecos del Vacío» → «ecos-del-vacio»: quitamos tildes antes de limpiar.
    ascii_value = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_value.lower()).strip("-")
    return slug[:40].strip("-")


class StudioCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80, examples=["Estudio Cronos"])
    slug: str | None = Field(
        default=None, pattern=SLUG, examples=[None], description="Opcional: si no se indica, sale del nombre"
    )


class StudioUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80, examples=["Estudio Cronos"])
    slug: str | None = Field(
        default=None,
        pattern=SLUG,
        examples=["estudio-cronos"],
        description="Cambia la dirección del estudio. Los enlaces antiguos dejarán de funcionar.",
    )


class StudioOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str
    slug: str
    created_at: datetime
    role: str | None = None
    # Si es un pase: hasta cuándo y para qué juegos (None = sin límite)
    access_until: datetime | None = None
    game_ids: list[UUID] | None = None
    # Lo que puedes hacer aquí (claves de app/permissions.py), calculado con la misma tabla que aplica la API
    permissions: list[str] = []


def studio_out(studio: Any, role: str, game_ids: list | None = None, access_until: datetime | None = None) -> StudioOut:
    """El estudio visto por un miembro: su rol, su pase (si lo es) y sus permisos."""
    return StudioOut.model_validate(studio).model_copy(
        update={
            "role": role,
            "access_until": access_until,
            "game_ids": game_ids,
            "permissions": granted(role, limited=game_ids is not None),
        }
    )


class GameCreate(BaseModel):
    name: str = Field(min_length=2, max_length=80, examples=["Ecos del Vacío"])
    slug: str | None = Field(
        default=None, pattern=SLUG, examples=[None], description="Opcional: si no se indica, sale del nombre"
    )
    engine: Engine | None = Field(default=None, examples=["godot"])
    repo_url: str | None = Field(default=None, max_length=300, examples=[None])
    platforms: list[Platform] = Field(min_length=1, examples=[["steam", "playstation", "switch", "web"]])

    @field_validator("platforms")
    @classmethod
    def unique_platforms(cls, value: list[str]) -> list[str]:
        return sorted(set(value))


class GameUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80, examples=["Ecos del Vacío"])
    archived: bool | None = Field(
        default=None, description="true para archivar (deja de verse, nada se borra); false para restaurar"
    )


class EnvironmentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    name: str


class GameOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    studio_id: UUID
    name: str
    slug: str
    engine: str | None
    repo_url: str | None
    created_at: datetime
    archived_at: datetime | None = None
    platforms: list[str]
    environments: list[EnvironmentOut]

    @field_validator("platforms", mode="before")
    @classmethod
    def platform_names(cls, value):
        return [p if isinstance(p, str) else p.platform for p in value]


class AuditEntryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    seq: int
    actor_id: UUID | None
    actor_name: str | None = None
    action: str
    resource_type: str
    resource_id: UUID | None
    data: dict
    created_at: datetime
    hash: str


class ChainVerification(BaseModel):
    ok: bool
    entries: int
    broken_at: int | None
    head: str | None = None


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    email: str
    display_name: str


class BuildCreate(BaseModel):
    platform: Platform
    size_bytes: int = Field(gt=0, le=8 * 1024**3, description="Tamaño exacto del archivo en bytes", examples=[25])
    sha256: str = Field(
        pattern=r"^[0-9a-fA-F]{64}$",
        description="Hash SHA-256 del archivo. En Windows: (Get-FileHash archivo -Algorithm SHA256).Hash",
        examples=["bf3232c9303418699c907630a92a8798ef93776b21f72c89e173cb9ec7a8bc67"],
    )
    version: str | None = Field(default=None, max_length=40, examples=["0.1.0"])
    commit_sha: str | None = Field(default=None, pattern=r"^[0-9a-fA-F]{7,40}$", examples=[None])
    branch: str | None = Field(default=None, max_length=100, examples=[None])

    @field_validator("sha256", "commit_sha")
    @classmethod
    def lowercase_hex(cls, value: str | None) -> str | None:
        # Get-FileHash de Windows lo da en mayúsculas.
        return value.lower() if value else value


class BuildOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    game_id: UUID
    number: int
    platform: str
    version: str | None
    commit_sha: str | None
    branch: str | None
    status: str
    size_bytes: int
    sha256: str
    created_at: datetime
    uploaded_at: datetime | None
    download_url: str | None = None


class BuildUploadTicket(BaseModel):
    build: BuildOut
    upload_url: str
    method: str
    expires_in: int


# ---------- LiveOps ----------

EnvName = Literal["dev", "qa", "prod"]
ParamKey = r"^[a-z][a-z0-9_]{0,59}$"


class ParameterIn(BaseModel):
    key: str = Field(pattern=ParamKey, examples=["boss_damage"])
    label: str = Field(min_length=1, max_length=80, examples=["Daño del jefe"])
    type: Literal["number", "boolean"] = "number"
    unit: str | None = Field(default=None, max_length=20, examples=["pts"])
    min_value: float | None = Field(default=None, examples=[0])
    max_value: float | None = Field(default=None, examples=[200])
    safe_min: float | None = Field(default=None, examples=[30], description="Inicio del corredor seguro")
    safe_max: float | None = Field(default=None, examples=[80], description="Fin del corredor seguro")
    default_value: float | bool = Field(examples=[40])
    critical: bool = Field(default=False, description="Cualquier cambio necesita doble llave")
    description: str | None = Field(default=None, max_length=300)

    @field_validator("default_value")
    @classmethod
    def default_matches_type(cls, value, info):
        expected_bool = info.data.get("type") == "boolean"
        if expected_bool != isinstance(value, bool):
            raise ValueError("el valor por defecto no coincide con el tipo")
        return value


class ParameterOut(ParameterIn):
    model_config = ConfigDict(from_attributes=True)


class ConfigChange(BaseModel):
    changes: dict[str, float | bool] = Field(min_length=1, examples=[{"boss_damage": 55}])
    reason: str | None = Field(default=None, max_length=300, examples=["El jefe es demasiado fácil"])


class ConfigRevert(BaseModel):
    to_number: int = Field(ge=1)
    reason: str | None = Field(default=None, max_length=300)


class ConfigVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    number: int
    values: dict
    changes: dict
    reason: str | None
    status: str
    needs_approval_because: str | None
    created_by: UUID | None
    reviewed_by: UUID | None
    created_at: datetime
    activated_at: datetime | None


class EnvironmentConfig(BaseModel):
    environment: str
    active: ConfigVersionOut | None
    values: dict
    parameters: list[ParameterOut]
    pending: list[ConfigVersionOut]


class ApiKeyCreate(BaseModel):
    label: str = Field(min_length=1, max_length=60, examples=["Build web de la demo"])


class ApiKeyOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    label: str
    prefix: str
    created_at: datetime
    last_used_at: datetime | None
    revoked_at: datetime | None


class ApiKeyCreated(ApiKeyOut):
    key: str = Field(description="Se muestra una sola vez: guárdala en el juego o en tu bóveda de secretos")


class RuntimeConfig(BaseModel):
    game: str
    environment: str
    version: int
    values: dict


Severity = Literal["low", "medium", "high", "critical"]
ReportStatus = Literal["open", "resolved", "wont_fix"]


class BugReportIn(BaseModel):
    """Lo que envía el juego al pulsar «Reportar bug»."""

    title: str = Field(min_length=3, max_length=120, examples=["El turbo no se recarga tras chocar"])
    description: str | None = Field(default=None, max_length=2000)
    severity: Severity = "medium"
    reporter: str | None = Field(default=None, max_length=60, examples=["Elena (QA)"])
    config_version: int | None = Field(default=None, ge=0)
    replay: dict = Field(description="Repetición exacta de los últimos segundos (formato v1 de las demos)")
    screenshot: str | None = Field(default=None, max_length=3_000_000, description="JPEG o PNG en base64")
    client: dict = Field(default_factory=dict, description="Navegador, pantalla, FPS…")
    voice: str | None = Field(default=None, max_length=2_000_000, description="Nota de voz (webm/ogg/mp4) en base64")
    voice_seconds: float | None = Field(default=None, ge=0, le=90)


class BugReportCreated(BaseModel):
    id: UUID
    number: int


class BugReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    game_id: UUID
    number: int
    title: str
    description: str | None
    severity: str
    status: str
    environment: str = ""
    reporter: str | None
    config_version: int | None
    game_kind: str | None
    frames: int
    replay_hash: str
    client: dict
    created_at: datetime
    closed_at: datetime | None
    screenshot_url: str | None = None
    voice_url: str | None = None
    voice_seconds: float | None = None
    transcript: str | None = None
    transcript_lang: str | None = None
    transcript_status: str = "none"


class BugReportUpdate(BaseModel):
    status: ReportStatus


# ---------- Assets ----------

AssetKind = Literal["character", "prop", "environment", "vehicle", "weapon"]
ReviewStatus = Literal["wip", "review", "approved", "changes_requested"]
SourceFormat = Literal["glb", "gltf", "fbx"]
Sha256 = Field(
    pattern=r"^[0-9a-fA-F]{64}$",
    description="Hash SHA-256 del archivo (sirve también para no guardar dos veces el mismo)",
    examples=["bf3232c9303418699c907630a92a8798ef93776b21f72c89e173cb9ec7a8bc67"],
)
MAX_ASSET_BYTES = 512 * 1024**2


def _tags(value: list[str]) -> list[str]:
    clean = []
    for tag in value:
        tag = tag.strip().lower()[:40]
        if tag and tag not in clean:
            clean.append(tag)
    return clean[:20]


class AssetFileIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200, examples=["caballero.glb"])
    size_bytes: int = Field(gt=0, le=MAX_ASSET_BYTES, examples=[680116])
    sha256: str = Sha256
    note: str | None = Field(default=None, max_length=500, examples=["Primera versión"])

    @field_validator("sha256")
    @classmethod
    def lowercase(cls, value: str) -> str:
        return value.lower()

    @property
    def source_format(self) -> str:
        extension = self.filename.rsplit(".", 1)[-1].lower() if "." in self.filename else ""
        if extension not in ("glb", "gltf", "fbx"):
            raise ValueError("formato no admitido")
        return extension


class AssetCreate(AssetFileIn):
    name: str = Field(min_length=2, max_length=80, examples=["Caballero"])
    kind: AssetKind = Field(examples=["character"])
    game_id: UUID | None = Field(default=None, description="Vacío: el asset es de todo el estudio")
    tags: list[str] = Field(default_factory=list, max_length=20, examples=[["caballero", "mazmorra"]])
    description: str | None = Field(default=None, max_length=500)
    license: str | None = Field(default=None, max_length=60, examples=["CC0"])
    author: str | None = Field(default=None, max_length=200)
    source_url: str | None = Field(default=None, max_length=300)

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, value: list[str]) -> list[str]:
        return _tags(value)


class AssetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    tags: list[str] | None = Field(default=None, max_length=20)
    description: str | None = Field(default=None, max_length=500)
    license: str | None = Field(default=None, max_length=60)
    author: str | None = Field(default=None, max_length=200)
    source_url: str | None = Field(default=None, max_length=300)

    @field_validator("tags")
    @classmethod
    def clean_tags(cls, value: list[str] | None) -> list[str] | None:
        return _tags(value) if value is not None else None


class AssetVariantOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    platform: str
    glb_bytes: int
    stats: dict
    lods: list[dict]
    steps: list[dict]
    warnings: list[str]
    thumbnail_url: str | None = None


class AssetVersionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    number: int
    status: str
    source_format: str
    filename: str
    original_bytes: int
    sha256: str
    note: str | None
    glb_bytes: int | None
    stats: dict | None
    validation: dict | None
    checks: list[dict]
    diff: list[dict]
    similar: list[dict]
    error: str | None
    uploaded_by: UUID | None
    created_at: datetime
    uploaded_at: datetime | None
    processed_at: datetime | None
    thumbnail_url: str | None = None
    variants: list[AssetVariantOut] = []


class AssetOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    game_id: UUID | None
    name: str
    slug: str
    kind: str
    tags: list[str]
    description: str | None
    license: str | None
    author: str | None
    source_url: str | None
    review_status: str
    current_version: int
    platform_status: dict
    created_by: UUID | None
    created_at: datetime
    updated_at: datetime
    thumbnail_url: str | None = None
    processing: bool = False
    score: float | None = None


class AssetPage(BaseModel):
    items: list[AssetOut]
    next_cursor: str | None
    total: int


class AssetReviewIn(BaseModel):
    body: str | None = Field(default=None, min_length=1, max_length=2000, examples=["La capa atraviesa la espada"])
    to_status: ReviewStatus | None = Field(default=None, examples=["changes_requested"])
    anchor: dict | None = Field(
        default=None,
        description="Ángulo de cámara, fotograma y punto del comentario: {camera:{position,target}, frame, point}",
        examples=[{"camera": {"position": [2, 1.6, 3], "target": [0, 1, 0]}, "animation": "Idle", "time": 0.5}],
    )


class AssetReviewOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    version_number: int
    author_id: UUID | None
    author_name: str | None = None
    body: str | None
    from_status: str | None
    to_status: str | None
    anchor: dict | None
    created_at: datetime


class AssetDetail(AssetOut):
    versions: list[AssetVersionOut]
    reviews: list[AssetReviewOut]


class AssetUploadTicket(BaseModel):
    asset: AssetOut
    version: AssetVersionOut
    upload_url: str
    method: str
    expires_in: int


class AssetBudgetIn(BaseModel):
    max_triangles: int = Field(gt=0, le=100_000_000)
    max_vertices: int = Field(gt=0, le=100_000_000)
    max_materials: int = Field(gt=0, le=10_000)
    max_texture_memory: int = Field(gt=0, le=64 * 1024**3)
    max_texture_size: int = Field(ge=16, le=32768)
    max_bones: int = Field(ge=0, le=10_000)
    max_file_bytes: int = Field(gt=0, le=64 * 1024**3)
