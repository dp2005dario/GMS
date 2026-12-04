"""«Borrar mi cuenta».

La fila de `users` no se borra: la crónica de cada estudio está encadenada con hashes y apunta a quien hizo cada cosa.
Se deja anónima («Cuenta borrada», sin email, sin foto, sin enlace con Keycloak). Lo que pasa con cada estudio:

- Estudio donde ya no queda nadie más con acceso en vigor → se borra entero (filas y archivos).
- Estudio con más gente → se sale, apuntándolo en su crónica. Si era el último propietario, **no se deja**: primero hay
  que nombrar a otro (como al salir de un estudio).

Todo ocurre en una sola transacción con el rol propietario: o se borra todo, o nada.
"""

from datetime import UTC, datetime

import anyio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit, avatars, studio_data
from app.auth import active
from app.models import Membership, Studio, User
from app.storage import get_storage

DELETED_NAME = "Cuenta borrada"


async def plan(session: AsyncSession, user: User) -> dict:
    """Qué pasaría al borrar la cuenta: estudios que se borran, estudios que se dejan y los que lo impiden."""
    mine = (
        await session.execute(
            select(Membership, Studio)
            .join(Studio, Studio.id == Membership.studio_id)
            .where(Membership.user_id == user.id)
        )
    ).all()
    deleted, left, blockers = [], [], []
    for membership, studio in mine:
        others = [
            m
            for m in await session.scalars(
                select(Membership).where(Membership.studio_id == studio.id, Membership.user_id != user.id)
            )
            if active(m)
        ]
        item = {"id": studio.id, "name": studio.name, "membership": membership}
        if not others:
            deleted.append(item)
        elif membership.role == "owner" and active(membership) and not any(m.role == "owner" for m in others):
            blockers.append(item)
        else:
            left.append(item)
    return {"deleted": deleted, "left": left, "blockers": blockers}


def plan_out(p: dict) -> dict:
    def names(items: list[dict]) -> list[dict]:
        return [{"id": i["id"], "name": i["name"]} for i in items]

    return {"studios_deleted": names(p["deleted"]), "studios_left": names(p["left"]), "blockers": names(p["blockers"])}


async def delete(session: AsyncSession, user: User, p: dict) -> None:
    """Aplica el plan (sin bloqueos: lo comprueba quien llama)."""
    for item in p["deleted"]:
        await studio_data.delete_studio(session, item["id"])
    for item in p["left"]:
        membership: Membership = item["membership"]
        # Primero la crónica (lo que ya se hacía al salir de un estudio) y después la membresía
        await audit.record(
            session,
            studio_id=item["id"],
            actor_id=user.id,
            action="member.left",
            resource_type="member",
            resource_id=user.id,
            data={"name": user.display_name, "role": membership.role, "left": True, "account_deleted": True},
        )
        await session.delete(membership)
    if user.avatar_key:
        await anyio.to_thread.run_sync(avatars.remove, get_storage(), user, None)
    user.display_name = DELETED_NAME
    user.email = f"borrada-{user.id}@usuarios.gms"
    user.external_id = None
    user.picture_url = None
    user.avatar_key = user.avatar_source = None
    user.deleted_at = datetime.now(UTC)
    await session.flush()


async def find(session: AsyncSession, subject: str) -> User | None:
    return await session.scalar(select(User).where(User.external_id == subject).with_for_update())


def blocker_message(blockers: list[dict]) -> str:
    names = ", ".join(f"«{b['name']}»" for b in blockers)
    plural = "de los estudios" if len(blockers) > 1 else "del estudio"
    return f"Eres el último propietario {plural} {names}: nombra antes a otro propietario"
