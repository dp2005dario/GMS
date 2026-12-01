import re
import unicodedata
from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator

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
    size_bytes: int = Field(
        gt=0, le=8 * 1024**3, description="Tamaño exacto del archivo en bytes", examples=[25]
    )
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
