"""Equipo: miembros, invitaciones por enlace, pases de freelance y la matriz de permisos.

Invitaciones: un enlace que quien invita manda por donde quiera o, si hay SMTP (Mailpit en local), por correo desde
GMS. El enlace lleva un secreto aleatorio de 256 bits en el fragmento (`#t=…`, que el navegador
nunca envía al servidor ni a los logs); la base solo guarda su sha256. Es de un solo uso, caduca y se puede revocar.
"""

import hashlib
import logging
import secrets
from datetime import UTC, datetime, timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, avatars, mailer, people
from app.auth import active, current_user, require, studio_member
from app.config import settings
from app.db import get_session, set_context
from app.demo import DEMO_SLUG, VISITOR_SUB
from app.models import ROLES, Asset, Game, Invitation, Membership, Studio, User
from app.permissions import PASS_ROLES, ROLE_INFO, matrix
from app.schemas import StudioOut, studio_out

router = APIRouter(tags=["Equipo"])
log = logging.getLogger("gms.team")
TOKEN_PREFIX = "gmsinv_"


# ---------- Esquemas ----------


class MemberOut(BaseModel):
    user_id: UUID
    name: str
    email: str
    avatar_url: str | None = None
    role: str
    expires_at: datetime | None
    game_ids: list[UUID] | None
    games: list[str] | None
    note: str | None
    title: str | None = None
    task: str | None = None
    # Disponibilidad que la persona decidió compartir (null: no la comparte)
    presence: str | None = None
    # Assets de los que es responsable (sus entregas)
    deliveries: int = 0
    invited_by: str | None
    joined_at: datetime
    status: str  # active | expired
    you: bool


class MemberUpdate(BaseModel):
    role: str | None = None
    game_ids: list[UUID] | None = Field(
        default=None, description="Solo estos juegos; lista vacía no vale, null = todos"
    )
    expires_at: datetime | None = Field(default=None, description="Fin del acceso; null = sin fecha")
    note: str | None = Field(default=None, max_length=120)
    title: str | None = Field(default=None, max_length=60, description="Puesto («Productor»)")
    task: str | None = Field(default=None, max_length=160, description="Encargo de un pase de freelance")

    @field_validator("role")
    @classmethod
    def known_role(cls, value: str | None) -> str | None:
        if value is not None and value not in ROLES:
            raise ValueError(f"Rol desconocido: {value}")
        return value


class InvitationCreate(BaseModel):
    role: str
    game_ids: list[UUID] | None = Field(default=None, description="Pase de freelance: solo estos juegos")
    access_until: datetime | None = Field(default=None, description="Pase de freelance: acceso hasta esta fecha")
    expires_in_hours: int = Field(default=168, ge=1, le=720, description="Validez del enlace (por defecto, 7 días)")
    note: str | None = Field(default=None, max_length=120, description="Para quién es («Laura, animación»)")
    task: str | None = Field(default=None, max_length=160, description="Encargo («Animaciones del jefe final»)")
    email: str | None = Field(default=None, max_length=254, description="Si se da, GMS manda el enlace por correo")

    @field_validator("email")
    @classmethod
    def looks_like_email(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        value = value.strip()
        local, _, domain = value.partition("@")
        if not local or "." not in domain or " " in value or len(value) > 254:
            raise ValueError("Ese email no parece válido")
        return value

    @field_validator("role")
    @classmethod
    def known_role(cls, value: str) -> str:
        if value not in ROLES:
            raise ValueError(f"Rol desconocido: {value}")
        return value


class InvitationOut(BaseModel):
    id: UUID
    role: str
    game_ids: list[UUID] | None
    games: list[str] | None
    access_until: datetime | None
    expires_at: datetime
    note: str | None
    task: str | None = None
    sent_to: str | None = None
    sent_at: datetime | None = None
    created_by: str | None
    created_at: datetime
    accepted_by: str | None
    accepted_at: datetime | None
    revoked_at: datetime | None
    status: str  # pending | accepted | revoked | expired


class InvitationCreated(InvitationOut):
    token: str
    path: str = Field(description="Ruta de la web para aceptarla; el secreto va en el fragmento")
    # sent · failed (se creó igual: comparte el enlace) · disabled (sin SMTP) · demo (la demo no manda correos) · none
    email_status: str = "none"


class TokenIn(BaseModel):
    token: str = Field(min_length=20, max_length=120)


class InvitationPreview(BaseModel):
    studio: str
    role: str
    role_label: str
    games: list[str] | None
    access_until: datetime | None
    expires_at: datetime
    invited_by: str | None
    note: str | None
    task: str | None = None
    status: str
    demo: bool


# ---------- Utilidades ----------


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def invitation_status(inv: Invitation, now: datetime | None = None) -> str:
    now = now or datetime.now(UTC)
    if inv.revoked_at:
        return "revoked"
    if inv.accepted_at:
        return "accepted"
    if inv.expires_at <= now:
        return "expired"
    return "pending"


def visible_to_pass(event: dict, game_ids: set[str], game_slugs: set[str]) -> bool:
    """¿Puede ver este evento un pase limitado a esos juegos? Si el evento no dice de qué juego es, no."""
    payload = event.get("payload") or {}
    if event.get("resource_type") == "game":
        return str(event.get("resource_id")) in game_ids
    if payload.get("game_id") is not None:
        return str(payload["game_id"]) in game_ids
    if payload.get("game") is not None:
        return str(payload["game"]) in game_slugs
    return False


async def _game_names(session: AsyncSession, studio_id: UUID) -> dict[UUID, str]:
    rows = await session.execute(select(Game.id, Game.name).where(Game.studio_id == studio_id))
    return {gid: name for gid, name in rows}


async def _check_games(session: AsyncSession, studio_id: UUID, game_ids: list[UUID] | None, role: str) -> None:
    if game_ids is None:
        return
    if not game_ids:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Elige al menos un juego (o ninguno para todos)")
    if role not in PASS_ROLES:
        labels = ", ".join(ROLE_INFO[r][0].lower() for r in PASS_ROLES)
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, f"Un acceso limitado a algunos juegos solo puede ser de {labels}"
        )
    found = set(await session.scalars(select(Game.id).where(Game.studio_id == studio_id, Game.id.in_(game_ids))))
    if found != set(game_ids):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Algún juego no existe en este estudio")


def _future(value: datetime | None, what: str) -> None:
    if value is not None and value <= datetime.now(UTC):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"{what} tiene que ser en el futuro")


async def _active_owners(session: AsyncSession, studio_id: UUID) -> int:
    owners = await session.scalars(
        select(Membership).where(Membership.studio_id == studio_id, Membership.role == "owner")
    )
    return sum(1 for m in owners if active(m))


async def _is_demo(session: AsyncSession, studio_id: UUID) -> bool:
    return await session.scalar(select(Studio.slug).where(Studio.id == studio_id)) == DEMO_SLUG


async def _invitation_out(session: AsyncSession, inv: Invitation, names: dict[UUID, str]) -> dict:
    users = {
        uid: name
        for uid, name in await session.execute(
            select(User.id, User.display_name).where(
                User.id.in_([u for u in (inv.created_by, inv.accepted_by) if u is not None])
            )
        )
    }
    return {
        "id": inv.id,
        "role": inv.role,
        "game_ids": inv.game_ids,
        "games": [names.get(g, "¿juego borrado?") for g in inv.game_ids] if inv.game_ids else None,
        "access_until": inv.access_until,
        "expires_at": inv.expires_at,
        "note": inv.note,
        "task": inv.task,
        "sent_to": inv.sent_to,
        "sent_at": inv.sent_at,
        "created_by": users.get(inv.created_by),
        "created_at": inv.created_at,
        "accepted_by": users.get(inv.accepted_by),
        "accepted_at": inv.accepted_at,
        "revoked_at": inv.revoked_at,
        "status": invitation_status(inv),
    }


# ---------- Matriz de permisos ----------


@router.get("/v1/permissions")
async def permissions_matrix() -> dict:
    """Qué puede hacer cada rol. Sale de la misma tabla con la que la API comprueba cada acción."""
    return matrix()


# ---------- Miembros ----------


@router.get("/v1/studios/{studio_id}/members", response_model=list[MemberOut])
async def list_members(
    membership: Membership = Depends(require("team.view")),
    session: AsyncSession = Depends(get_session),
) -> list[dict]:
    names = await _game_names(session, membership.studio_id)
    rows = (
        await session.execute(
            select(Membership, User)
            .join(User, User.id == Membership.user_id)
            .where(Membership.studio_id == membership.studio_id)
            .order_by(Membership.created_at)
        )
    ).all()
    inviters = {u.id: u.display_name for _, u in rows}
    order = {r: i for i, r in enumerate(ROLES)}
    now = datetime.now(UTC)
    deliveries = await _deliveries(session, membership.studio_id)
    out = [
        {
            "user_id": user.id,
            "name": user.display_name,
            "email": user.email,
            "avatar_url": avatars.url(user),
            "role": m.role,
            "expires_at": m.expires_at,
            "game_ids": m.game_ids,
            "games": [names.get(g, "¿juego borrado?") for g in m.game_ids] if m.game_ids else None,
            "note": m.note,
            "title": m.title,
            "task": m.task,
            "presence": people.presence_of(user.presence, user.presence_until, now),
            "deliveries": deliveries.get(user.id, 0),
            "invited_by": inviters.get(m.invited_by) if m.invited_by else None,
            "joined_at": m.created_at,
            "status": "active" if active(m) else "expired",
            "you": user.id == membership.user_id,
        }
        for m, user in rows
    ]
    return sorted(out, key=lambda m: (m["status"] != "active", order[m["role"]], m["name"].lower()))


async def _deliveries(session: AsyncSession, studio_id: UUID) -> dict[UUID, int]:
    rows = await session.execute(
        select(Asset.owner_id, func.count()).where(Asset.studio_id == studio_id).group_by(Asset.owner_id)
    )
    return {uid: n for uid, n in rows if uid is not None}


async def _target(session: AsyncSession, studio_id: UUID, user_id: UUID) -> tuple[Membership, User]:
    row = (
        await session.execute(
            select(Membership, User)
            .join(User, User.id == Membership.user_id)
            .where(Membership.studio_id == studio_id, Membership.user_id == user_id)
            .with_for_update(of=Membership)
        )
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No es miembro de este estudio")
    return row[0], row[1]


@router.patch("/v1/studios/{studio_id}/members/{user_id}", response_model=MemberOut)
async def update_member(
    user_id: UUID,
    body: MemberUpdate,
    membership: Membership = Depends(require("team.manage")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    studio_id = membership.studio_id
    if user_id == membership.user_id:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "No puedes cambiar tu propio acceso: pídeselo a otro propietario o administrador"
        )
    # Bloquea el estudio: dos cambios a la vez no pueden dejarlo sin propietarios
    await session.execute(select(Studio.id).where(Studio.id == studio_id).with_for_update())
    target, user = await _target(session, studio_id, user_id)
    fields = body.model_fields_set
    role = body.role if "role" in fields and body.role else target.role
    game_ids = body.game_ids if "game_ids" in fields else target.game_ids
    expires_at = body.expires_at if "expires_at" in fields else target.expires_at
    if (target.role == "owner" or role == "owner") and membership.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "A un propietario solo lo nombra o lo cambia otro propietario")
    if target.role == "owner" and role != "owner" and active(target) and await _active_owners(session, studio_id) <= 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "Es el último propietario: nombra antes a otro")
    await _check_games(session, studio_id, game_ids, role)
    if "expires_at" in fields:
        _future(expires_at, "La fecha de fin del acceso")
    changes: dict = {}
    for name, new in (("role", role), ("game_ids", game_ids), ("expires_at", expires_at)):
        old = getattr(target, name)
        if old != new:
            changes[name] = {"from": _plain(old), "to": _plain(new)}
            setattr(target, name, new)
    for name in ("note", "title", "task"):
        if name in fields and getattr(body, name) != getattr(target, name):
            changes[name] = {"from": getattr(target, name), "to": getattr(body, name)}
            setattr(target, name, getattr(body, name))
    if changes:
        await session.flush()
        await audit.record(
            session,
            studio_id=studio_id,
            actor_id=membership.user_id,
            action="member.updated",
            resource_type="member",
            resource_id=user_id,
            data={"name": user.display_name, "changes": changes},
        )
    names = await _game_names(session, studio_id)
    return {
        "user_id": user.id,
        "name": user.display_name,
        "email": user.email,
        "role": target.role,
        "expires_at": target.expires_at,
        "game_ids": target.game_ids,
        "games": [names.get(g, "¿juego borrado?") for g in target.game_ids] if target.game_ids else None,
        "note": target.note,
        "title": target.title,
        "task": target.task,
        "presence": people.presence_of(user.presence, user.presence_until, datetime.now(UTC)),
        "deliveries": (await _deliveries(session, studio_id)).get(user.id, 0),
        "invited_by": None,
        "joined_at": target.created_at,
        "status": "active" if active(target) else "expired",
        "you": False,
    }


def _plain(value):
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, list):
        return [str(v) for v in value]
    return value


@router.delete("/v1/studios/{studio_id}/members/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    user_id: UUID,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
    user: User = Depends(current_user),
) -> None:
    """Quita a un miembro (team.manage) o, si es uno mismo, sale del estudio."""
    from app.permissions import allowed

    studio_id = membership.studio_id
    leaving = user_id == membership.user_id
    if not leaving and not allowed("team.manage", membership.role, limited=membership.game_ids is not None):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Tu rol no permite esta acción")
    if user.external_id == VISITOR_SUB:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "El visitante de la demo no puede salir del estudio de demo")
    await session.execute(select(Studio.id).where(Studio.id == studio_id).with_for_update())
    target, target_user = await _target(session, studio_id, user_id)
    if target_user.external_id == VISITOR_SUB:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Sin el visitante, la demo se quedaría sin nadie que la pruebe")
    if target.role == "owner" and not leaving and membership.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "A un propietario solo lo quita otro propietario")
    if target.role == "owner" and active(target) and await _active_owners(session, studio_id) <= 1:
        raise HTTPException(status.HTTP_409_CONFLICT, "Es el último propietario: nombra antes a otro")
    data = {"name": target_user.display_name, "role": target.role, "left": leaving}
    # Primero la crónica: quien sale deja de ser miembro y RLS ya no le dejaría leer la entrada anterior
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=membership.user_id,
        action="member.left" if leaving else "member.removed",
        resource_type="member",
        resource_id=user_id,
        data=data,
    )
    await session.delete(target)
    await session.flush()


# ---------- Invitaciones ----------


@router.get("/v1/studios/{studio_id}/invitations", response_model=list[InvitationOut])
async def list_invitations(
    membership: Membership = Depends(require("team.invite")),
    session: AsyncSession = Depends(get_session),
) -> list[dict]:
    names = await _game_names(session, membership.studio_id)
    invitations = await session.scalars(
        select(Invitation)
        .where(Invitation.studio_id == membership.studio_id)
        .order_by(Invitation.created_at.desc())
        .limit(100)
    )
    return [await _invitation_out(session, inv, names) for inv in invitations]


@router.post(
    "/v1/studios/{studio_id}/invitations", response_model=InvitationCreated, status_code=status.HTTP_201_CREATED
)
async def create_invitation(
    body: InvitationCreate,
    membership: Membership = Depends(require("team.invite")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    studio_id = membership.studio_id
    if body.role == "owner" and membership.role != "owner":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Solo un propietario puede invitar a otro propietario")
    await _check_games(session, studio_id, body.game_ids, body.role)
    _future(body.access_until, "La fecha de fin del acceso")
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    now = datetime.now(UTC)
    inv = Invitation(
        studio_id=studio_id,
        role=body.role,
        game_ids=body.game_ids,
        access_until=body.access_until,
        expires_at=now + timedelta(hours=body.expires_in_hours),
        token_hash=token_hash(token),
        note=body.note,
        task=body.task,
        created_by=membership.user_id,
        created_at=now,
    )
    session.add(inv)
    await session.flush()
    path = f"/invitacion#t={token}"
    email_status = "none"
    if body.email:
        email_status = await _send_invitation(session, inv, body.email, path, membership)
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=membership.user_id,
        action="invitation.created",
        resource_type="invitation",
        resource_id=inv.id,
        # El secreto no va a la crónica (ni a ningún log): solo su existencia
        data={
            "role": inv.role,
            "games": [str(g) for g in inv.game_ids] if inv.game_ids else None,
            "access_until": inv.access_until.isoformat() if inv.access_until else None,
            "expires_at": inv.expires_at.isoformat(),
            "note": inv.note,
            "task": inv.task,
            # A quién se mandó no va a la crónica (es un dato personal de alguien que aún no es del equipo)
            "emailed": email_status == "sent",
        },
    )
    out = await _invitation_out(session, inv, await _game_names(session, studio_id))
    return {**out, "token": token, "path": path, "email_status": email_status}


async def _send_invitation(session: AsyncSession, inv: Invitation, email: str, path: str, membership) -> str:
    """Manda el enlace por correo. Si falla, la invitación sigue creada: se comparte el enlace a mano."""
    if await _is_demo(session, inv.studio_id):
        return "demo"  # la demo es pública: no se deja mandar correos a cualquiera
    if not mailer.enabled():
        return "disabled"
    studio = await session.get(Studio, inv.studio_id)
    inviter = await session.scalar(select(User.display_name).where(User.id == membership.user_id))
    until = None
    if inv.access_until:
        until = "hasta el " + inv.access_until.strftime("%d/%m/%Y")
    msg = mailer.invitation_message(
        to=email,
        studio=studio.name,
        inviter=inviter or "Alguien",
        role_label=ROLE_INFO[inv.role][0],
        url=settings.public_url.rstrip("/") + path,
        task=inv.task,
        until=until,
    )
    try:
        await mailer.send(msg)
    except Exception:  # noqa: BLE001 - el SMTP caído no impide invitar
        log.warning("No se pudo mandar la invitación por correo", exc_info=True)
        return "failed"
    inv.sent_to, inv.sent_at = email, datetime.now(UTC)
    await session.flush()
    return "sent"


@router.delete("/v1/studios/{studio_id}/invitations/{invitation_id}", response_model=InvitationOut)
async def revoke_invitation(
    invitation_id: UUID,
    membership: Membership = Depends(require("team.invite")),
    session: AsyncSession = Depends(get_session),
) -> dict:
    inv = await session.scalar(
        select(Invitation)
        .where(Invitation.id == invitation_id, Invitation.studio_id == membership.studio_id)
        .with_for_update()
    )
    if inv is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Invitación no encontrada")
    if invitation_status(inv) != "pending":
        raise HTTPException(status.HTTP_409_CONFLICT, "Solo se revoca una invitación pendiente")
    inv.revoked_at, inv.revoked_by = datetime.now(UTC), membership.user_id
    await session.flush()
    await audit.record(
        session,
        studio_id=membership.studio_id,
        actor_id=membership.user_id,
        action="invitation.revoked",
        resource_type="invitation",
        resource_id=inv.id,
        data={"role": inv.role, "note": inv.note},
    )
    return await _invitation_out(session, inv, await _game_names(session, membership.studio_id))


async def _by_token(session: AsyncSession, token: str, *, lock: bool = False) -> Invitation:
    """La invitación de este secreto. RLS solo la deja ver a quien trae el secreto (app.invitation)."""
    await session.execute(text("SELECT set_config('app.invitation', :h, true)"), {"h": token_hash(token)})
    query = select(Invitation).where(Invitation.token_hash == token_hash(token))
    inv = await session.scalar(query.with_for_update() if lock else query)
    if inv is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Este enlace de invitación no existe")
    return inv


_GONE = {
    "accepted": "Esta invitación ya se usó: cada enlace vale para una sola persona",
    "revoked": "Esta invitación se ha revocado: pide otra a quien te invitó",
    "expired": "Esta invitación ha caducado: pide otra a quien te invitó",
}


@router.post("/v1/invitations/preview", response_model=InvitationPreview)
async def preview_invitation(body: TokenIn, session: AsyncSession = Depends(get_session)) -> dict:
    """Qué estudio y qué rol ofrece un enlace, antes de iniciar sesión (sin cuenta todavía)."""
    inv = await _by_token(session, body.token)
    await set_context(session, studio_id=inv.studio_id)
    await session.execute(text("SELECT set_config('app.invitation', :h, true)"), {"h": inv.token_hash})
    studio = await session.get(Studio, inv.studio_id)
    names = await _game_names(session, inv.studio_id)
    inviter = await session.scalar(select(User.display_name).where(User.id == inv.created_by))
    return {
        "studio": studio.name,
        "role": inv.role,
        "role_label": ROLE_INFO[inv.role][0],
        "games": [names.get(g, "¿juego borrado?") for g in inv.game_ids] if inv.game_ids else None,
        "access_until": inv.access_until,
        "expires_at": inv.expires_at,
        "invited_by": inviter,
        "note": inv.note,
        "task": inv.task,
        "status": invitation_status(inv),
        "demo": studio.slug == DEMO_SLUG,
    }


@router.post("/v1/invitations/accept", response_model=StudioOut)
async def accept_invitation(
    body: TokenIn,
    user: User = Depends(current_user),
    session: AsyncSession = Depends(get_session),
) -> StudioOut:
    if user.external_id == VISITOR_SUB:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Para aceptar una invitación, entra con tu propia cuenta")
    inv = await _by_token(session, body.token, lock=True)
    state = invitation_status(inv)
    if state != "pending":
        raise HTTPException(status.HTTP_410_GONE, _GONE[state])
    studio_id = inv.studio_id
    await set_context(session, user_id=user.id, studio_id=studio_id)
    await session.execute(text("SELECT set_config('app.invitation', :h, true)"), {"h": inv.token_hash})
    studio = await session.get(Studio, studio_id)
    if studio.slug == DEMO_SLUG:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Las invitaciones de la demo son de muestra: crea tu estudio para invitar a tu equipo",
        )
    existing = await session.scalar(
        select(Membership).where(Membership.studio_id == studio_id, Membership.user_id == user.id)
    )
    if existing is not None and active(existing):
        raise HTTPException(status.HTTP_409_CONFLICT, f"Ya eres miembro de «{studio.name}»")
    if existing is None:
        existing = Membership(studio_id=studio_id, user_id=user.id)
        session.add(existing)
    # Un pase caducado se renueva con lo que diga la invitación nueva
    existing.role, existing.game_ids, existing.expires_at = inv.role, inv.game_ids, inv.access_until
    existing.invited_by, existing.note, existing.task = inv.created_by, inv.note, inv.task
    inv.accepted_at, inv.accepted_by = datetime.now(UTC), user.id
    await session.flush()
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=user.id,
        action="member.joined",
        resource_type="member",
        resource_id=user.id,
        data={
            "name": user.display_name,
            "role": inv.role,
            "invitation": str(inv.id),
            "games": [str(g) for g in inv.game_ids] if inv.game_ids else None,
            "access_until": inv.access_until.isoformat() if inv.access_until else None,
        },
    )
    return studio_out(studio, inv.role, inv.game_ids, inv.access_until)
