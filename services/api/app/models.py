from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, DateTime, ForeignKey, Integer, String, Text, func
from sqlalchemy.dialects.postgresql import ARRAY, JSONB
from sqlalchemy.dialects.postgresql import UUID as PgUUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

from app.ids import uuid7

PLATFORMS = ("steam", "playstation", "switch", "web")
ENVIRONMENTS = ("dev", "qa", "prod")
ROLES = ("owner", "admin", "developer", "qa", "artist", "viewer")


class Base(DeclarativeBase):
    pass


class Studio(Base):
    __tablename__ = "studios"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    name: Mapped[str] = mapped_column(String(80))
    slug: Mapped[str] = mapped_column(String(40), unique=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class User(Base):
    __tablename__ = "users"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    email: Mapped[str] = mapped_column(String(254), unique=True)
    display_name: Mapped[str] = mapped_column(String(80))
    external_id: Mapped[str | None] = mapped_column(String(255), unique=True)
    # Foto de perfil (migración 0012): avatars/<avatar_key>.webp; avatar_source: provider | upload | none
    avatar_key: Mapped[str | None] = mapped_column(String(40))
    avatar_source: Mapped[str | None] = mapped_column(String(10))
    picture_url: Mapped[str | None] = mapped_column(Text)
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Disponibilidad que la persona decide compartir (migración 0013); caduca sola
    presence: Mapped[str | None] = mapped_column(String(10))
    presence_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Membership(Base):
    __tablename__ = "memberships"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    role: Mapped[str] = mapped_column(String(20))
    # Pase de freelance: hasta una fecha (expires_at) y/o solo algunos juegos (game_ids). RLS lo comprueba.
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    game_ids: Mapped[list[UUID] | None] = mapped_column(ARRAY(PgUUID(as_uuid=True)))
    invited_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    note: Mapped[str | None] = mapped_column(String(120))
    # Puesto («Productor»), encargo de un pase, pasos del kit de bienvenida y última revisión de sus accesos
    title: Mapped[str | None] = mapped_column(String(60))
    task: Mapped[str | None] = mapped_column(String(160))
    onboarding: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Invitation(Base):
    """Enlace de un solo uso para entrar en un estudio. Del secreto solo se guarda su sha256."""

    __tablename__ = "invitations"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    role: Mapped[str] = mapped_column(String(20))
    game_ids: Mapped[list[UUID] | None] = mapped_column(ARRAY(PgUUID(as_uuid=True)))
    access_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    note: Mapped[str | None] = mapped_column(String(120))
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    accepted_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    task: Mapped[str | None] = mapped_column(String(160))
    sent_to: Mapped[str | None] = mapped_column(String(254))
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Game(Base):
    __tablename__ = "games"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    name: Mapped[str] = mapped_column(String(80))
    slug: Mapped[str] = mapped_column(String(40))
    engine: Mapped[str | None] = mapped_column(String(20))
    repo_url: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    platforms: Mapped[list["GamePlatform"]] = relationship(lazy="selectin", order_by="GamePlatform.platform")
    environments: Mapped[list["Environment"]] = relationship(lazy="selectin", order_by="Environment.name")


class GamePlatform(Base):
    __tablename__ = "game_platforms"
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"), primary_key=True)
    platform: Mapped[str] = mapped_column(String(20), primary_key=True)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))


class Environment(Base):
    __tablename__ = "environments"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"))
    name: Mapped[str] = mapped_column(String(10))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AuditEntry(Base):
    __tablename__ = "audit_log"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    seq: Mapped[int] = mapped_column(BigInteger)
    actor_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    action: Mapped[str] = mapped_column(String(60))
    resource_type: Mapped[str] = mapped_column(String(40))
    resource_id: Mapped[UUID | None]
    data: Mapped[dict] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    prev_hash: Mapped[str] = mapped_column(String(64))
    hash: Mapped[str] = mapped_column(String(64))


class Build(Base):
    __tablename__ = "builds"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"))
    number: Mapped[int]
    platform: Mapped[str] = mapped_column(String(20))
    version: Mapped[str | None] = mapped_column(String(40))
    commit_sha: Mapped[str | None] = mapped_column(String(40))
    branch: Mapped[str | None] = mapped_column(String(100))
    status: Mapped[str] = mapped_column(String(20))
    object_key: Mapped[str] = mapped_column(String(300))
    size_bytes: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64))
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    uploaded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Liberada por una regla de conservación: el archivo ya no está, la build sigue en el historial
    purged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ApiKey(Base):
    __tablename__ = "api_keys"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"))
    environment_id: Mapped[UUID] = mapped_column(ForeignKey("environments.id"))
    label: Mapped[str] = mapped_column(String(60))
    prefix: Mapped[str] = mapped_column(String(20))
    key_hash: Mapped[str] = mapped_column(String(64))
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    last_used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ConfigParameter(Base):
    __tablename__ = "config_parameters"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"))
    key: Mapped[str] = mapped_column(String(60))
    label: Mapped[str] = mapped_column(String(80))
    type: Mapped[str] = mapped_column(String(10))
    unit: Mapped[str | None] = mapped_column(String(20))
    min_value: Mapped[float | None]
    max_value: Mapped[float | None]
    safe_min: Mapped[float | None]
    safe_max: Mapped[float | None]
    default_value: Mapped[float | bool] = mapped_column(JSONB)
    critical: Mapped[bool] = mapped_column(default=False)
    description: Mapped[str | None] = mapped_column(String(300))
    position: Mapped[int] = mapped_column(default=0)


class ConfigVersion(Base):
    __tablename__ = "config_versions"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"))
    environment_id: Mapped[UUID] = mapped_column(ForeignKey("environments.id"))
    number: Mapped[int]
    values: Mapped[dict] = mapped_column(JSONB)
    changes: Mapped[dict] = mapped_column(JSONB, default=dict)
    reason: Mapped[str | None] = mapped_column(String(300))
    status: Mapped[str] = mapped_column(String(12))
    needs_approval_because: Mapped[str | None] = mapped_column(String(200))
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    reviewed_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    activated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class BugReport(Base):
    __tablename__ = "bug_reports"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"))
    environment_id: Mapped[UUID] = mapped_column(ForeignKey("environments.id"))
    number: Mapped[int]
    title: Mapped[str] = mapped_column(String(120))
    description: Mapped[str | None] = mapped_column(String(2000))
    severity: Mapped[str] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(10), default="open")
    reporter: Mapped[str | None] = mapped_column(String(60))
    config_version: Mapped[int | None]
    game_kind: Mapped[str | None] = mapped_column(String(20))
    frames: Mapped[int]
    replay_key: Mapped[str] = mapped_column(String(300))
    replay_hash: Mapped[str] = mapped_column(String(16))
    screenshot_key: Mapped[str | None] = mapped_column(String(300))
    client: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    closed_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    voice_key: Mapped[str | None] = mapped_column(String(300))
    voice_seconds: Mapped[float | None]
    transcript: Mapped[str | None] = mapped_column(String(4000))
    transcript_lang: Mapped[str | None] = mapped_column(String(8))
    transcript_status: Mapped[str] = mapped_column(String(10), default="none")


class Release(Base):
    """La build que juega una plataforma en un entorno cuando no hay un lanzamiento en curso."""

    __tablename__ = "releases"
    environment_id: Mapped[UUID] = mapped_column(ForeignKey("environments.id"), primary_key=True)
    platform: Mapped[str] = mapped_column(String(20), primary_key=True)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"))
    build_id: Mapped[UUID] = mapped_column(ForeignKey("builds.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Rollout(Base):
    __tablename__ = "rollouts"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID] = mapped_column(ForeignKey("games.id"))
    environment_id: Mapped[UUID] = mapped_column(ForeignKey("environments.id"))
    platform: Mapped[str] = mapped_column(String(20))
    build_id: Mapped[UUID] = mapped_column(ForeignKey("builds.id"))
    baseline_build_id: Mapped[UUID | None] = mapped_column(ForeignKey("builds.id"))
    status: Mapped[str] = mapped_column(String(12))
    stages: Mapped[list[int]] = mapped_column(ARRAY(Integer))
    stage: Mapped[int] = mapped_column(default=0)
    percent: Mapped[int]
    bake_seconds: Mapped[int]
    thresholds: Mapped[dict] = mapped_column(JSONB)
    stage_started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    reason: Mapped[str | None] = mapped_column(String(300))
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Guardián de producción: la segunda llave (status «awaiting» hasta que llega)
    approved_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    approved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class RolloutCheck(Base):
    __tablename__ = "rollout_checks"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    rollout_id: Mapped[UUID] = mapped_column(ForeignKey("rollouts.id"))
    stage: Mapped[int]
    percent: Mapped[int]
    canary: Mapped[dict] = mapped_column(JSONB)
    baseline: Mapped[dict] = mapped_column(JSONB)
    verdict: Mapped[str] = mapped_column(String(12))
    action: Mapped[str] = mapped_column(String(12))
    reasons: Mapped[list] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


# ---------- Assets (museo) ----------
# Los embeddings de CLIP (image_embedding, text_embedding) no se mapean: se leen y escriben con SQL
# (CAST(:v AS vector)), así no hace falta registrar el tipo «vector» en asyncpg.

# Modelos 3D (la pestaña «Modelos») y los demás tipos del museo, cada uno en su pestaña
MODEL_KINDS = ("character", "prop", "environment", "vehicle", "weapon")
IMAGE_KINDS = ("texture", "ui")
ASSET_KINDS = (*MODEL_KINDS, *IMAGE_KINDS, "animation", "audio")
REVIEW_STATUSES = ("wip", "review", "approved", "changes_requested", "in_game")
# Fases de la cadena de entrega de serie (cada estudio puede cambiarlas: `asset_pipelines`)
DEFAULT_STAGES = ("Concepto", "Modelado", "Texturas", "Animación", "Motor")


class Asset(Base):
    __tablename__ = "assets"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID | None] = mapped_column(ForeignKey("games.id"))
    name: Mapped[str] = mapped_column(String(80))
    slug: Mapped[str] = mapped_column(String(60))
    kind: Mapped[str] = mapped_column(String(20))
    tags: Mapped[list[str]] = mapped_column(ARRAY(Text), default=list)
    description: Mapped[str | None] = mapped_column(String(500))
    license: Mapped[str | None] = mapped_column(String(60))
    author: Mapped[str | None] = mapped_column(String(200))
    source_url: Mapped[str | None] = mapped_column(String(300))
    review_status: Mapped[str] = mapped_column(String(20), default="wip")
    current_version: Mapped[int] = mapped_column(default=0)
    platform_status: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    # Responsable (cambia en una salida segura o al caducar un pase); la autoría es created_by y no cambia
    owner_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    # Cadena de entrega: fase actual (índice en las fases del estudio) y responsable de cada fase ({"2": user_id})
    stage: Mapped[int] = mapped_column(default=0)
    stage_owners: Mapped[dict] = mapped_column(JSONB, default=dict)
    in_game_build_id: Mapped[UUID | None] = mapped_column(ForeignKey("builds.id", ondelete="SET NULL"))
    arena_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    arena_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AssetVersion(Base):
    __tablename__ = "asset_versions"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("assets.id"))
    number: Mapped[int]
    status: Mapped[str] = mapped_column(String(20))
    source_format: Mapped[str] = mapped_column(String(8))
    filename: Mapped[str] = mapped_column(String(200))
    original_key: Mapped[str] = mapped_column(String(300))
    original_bytes: Mapped[int] = mapped_column(BigInteger)
    sha256: Mapped[str] = mapped_column(String(64))
    note: Mapped[str | None] = mapped_column(String(500))
    origin: Mapped[str | None] = mapped_column(String(20))
    process_options: Mapped[dict | None] = mapped_column(JSONB)
    glb_key: Mapped[str | None] = mapped_column(String(300))
    glb_bytes: Mapped[int | None] = mapped_column(BigInteger)
    thumbnail_key: Mapped[str | None] = mapped_column(String(300))
    stats: Mapped[dict | None] = mapped_column(JSONB)
    validation: Mapped[dict | None] = mapped_column(JSONB)
    checks: Mapped[list] = mapped_column(JSONB, default=list)
    diff: Mapped[list] = mapped_column(JSONB, default=list)
    similar: Mapped[list] = mapped_column("similar_assets", JSONB, default=list)
    error: Mapped[str | None] = mapped_column(String(500))
    attempts: Mapped[int] = mapped_column(default=0)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    uploaded_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    uploaded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class AssetVariant(Base):
    __tablename__ = "asset_variants"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    version_id: Mapped[UUID] = mapped_column(ForeignKey("asset_versions.id"))
    platform: Mapped[str] = mapped_column(String(20))
    glb_key: Mapped[str] = mapped_column(String(300))
    glb_bytes: Mapped[int] = mapped_column(BigInteger)
    thumbnail_key: Mapped[str | None] = mapped_column(String(300))
    stats: Mapped[dict] = mapped_column(JSONB)
    lods: Mapped[list] = mapped_column(JSONB, default=list)
    steps: Mapped[list] = mapped_column(JSONB, default=list)
    warnings: Mapped[list] = mapped_column(JSONB, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AssetReview(Base):
    __tablename__ = "asset_reviews"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("assets.id"))
    version_number: Mapped[int]
    author_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    body: Mapped[str | None] = mapped_column(String(2000))
    from_status: Mapped[str | None] = mapped_column(String(20))
    to_status: Mapped[str | None] = mapped_column(String(20))
    anchor: Mapped[dict | None] = mapped_column(JSONB)
    goal: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AssetPipeline(Base):
    __tablename__ = "asset_pipelines"
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"), primary_key=True)
    stages: Mapped[list] = mapped_column(JSONB)
    updated_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AssetDependency(Base):
    """`asset_id` bloquea a `blocks_id`: hasta que se termine el primero, el segundo no puede avanzar."""

    __tablename__ = "asset_dependencies"
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("assets.id"), primary_key=True)
    blocks_id: Mapped[UUID] = mapped_column(ForeignKey("assets.id"), primary_key=True)
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AssetSet(Base):
    __tablename__ = "asset_sets"
    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid7)
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    game_id: Mapped[UUID | None] = mapped_column(ForeignKey("games.id"))
    name: Mapped[str] = mapped_column(String(80))
    max_triangles: Mapped[dict] = mapped_column(JSONB, default=dict)
    created_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AssetSetMember(Base):
    __tablename__ = "asset_set_members"
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"))
    set_id: Mapped[UUID] = mapped_column(ForeignKey("asset_sets.id", ondelete="CASCADE"), primary_key=True)
    asset_id: Mapped[UUID] = mapped_column(ForeignKey("assets.id"), primary_key=True)


class AssetBudget(Base):
    __tablename__ = "asset_budgets"
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"), primary_key=True)
    kind: Mapped[str] = mapped_column(String(20), primary_key=True)
    platform: Mapped[str] = mapped_column(String(20), primary_key=True)
    max_triangles: Mapped[int]
    max_vertices: Mapped[int]
    max_materials: Mapped[int]
    max_texture_memory: Mapped[int] = mapped_column(BigInteger)
    max_texture_size: Mapped[int]
    max_bones: Mapped[int]
    max_file_bytes: Mapped[int] = mapped_column(BigInteger)
    updated_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class PermissionUse(Base):
    """Última vez que alguien usó un permiso (se anota al escribir la crónica). Para la limpieza de permisos."""

    __tablename__ = "permission_uses"
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"), primary_key=True)
    user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    permission: Mapped[str] = mapped_column(String(40), primary_key=True)
    last_used_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class GuardRule(Base):
    """Cuántas llaves pide una acción crítica del estudio (guardián de producción)."""

    __tablename__ = "guard_rules"
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"), primary_key=True)
    action: Mapped[str] = mapped_column(String(40), primary_key=True)
    approvals: Mapped[int]
    updated_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class AccessAgreement(Base):
    """La foto de los accesos que el estudio dio por buenos: lo que cambie después es una desviación."""

    __tablename__ = "access_agreements"
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"), primary_key=True)
    snapshot: Mapped[dict] = mapped_column(JSONB)
    agreed_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    agreed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class RetentionRule(Base):
    """Cuántas builds se conservan de cada juego y plataforma (las más antiguas se liberan)."""

    __tablename__ = "retention_rules"
    studio_id: Mapped[UUID] = mapped_column(ForeignKey("studios.id"), primary_key=True)
    keep_builds: Mapped[int]
    updated_by: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
