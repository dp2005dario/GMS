from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit
from app.auth import require_role, studio_member
from app.db import get_session
from app.ids import uuid7
from app.models import ENVIRONMENTS, Environment, Game, GamePlatform, Membership
from app.schemas import GameCreate, GameOut, slugify

router = APIRouter(prefix="/v1/studios/{studio_id}/games", tags=["Juegos"])


@router.post("", response_model=GameOut, status_code=status.HTTP_201_CREATED)
async def create_game(
    body: GameCreate,
    membership: Membership = Depends(require_role("owner", "admin")),
    session: AsyncSession = Depends(get_session),
) -> Game:
    studio_id = membership.studio_id
    slug = body.slug or slugify(body.name)
    game = Game(
        id=uuid7(),
        studio_id=studio_id,
        name=body.name,
        slug=slug,
        engine=body.engine,
        repo_url=body.repo_url,
    )
    session.add(game)
    try:
        await session.flush()
    except IntegrityError:
        raise HTTPException(status.HTTP_409_CONFLICT, f"Ya hay un juego «{slug}» en este estudio") from None
    session.add_all(GamePlatform(game_id=game.id, platform=p, studio_id=studio_id) for p in body.platforms)
    session.add_all(Environment(studio_id=studio_id, game_id=game.id, name=e) for e in ENVIRONMENTS)
    await session.flush()
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=membership.user_id,
        action="game.created",
        resource_type="game",
        resource_id=game.id,
        data={"name": game.name, "slug": slug, "platforms": body.platforms},
    )
    await session.refresh(game, ["platforms", "environments"])
    return game


@router.get("", response_model=list[GameOut])
async def list_games(
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> list[Game]:
    result = await session.scalars(
        select(Game).where(Game.studio_id == membership.studio_id).order_by(Game.created_at)
    )
    return list(result)


@router.get("/{game_id}", response_model=GameOut)
async def get_game(
    game_id: UUID,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> Game:
    game = await session.scalar(
        select(Game).where(Game.id == game_id, Game.studio_id == membership.studio_id)
    )
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    return game
