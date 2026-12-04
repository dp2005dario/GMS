from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit
from app.auth import require, studio_member
from app.db import get_session
from app.ids import uuid7
from app.models import ENVIRONMENTS, Environment, Game, GamePlatform, Membership
from app.schemas import GameCreate, GameOut, GameUpdate, slugify

router = APIRouter(prefix="/v1/studios/{studio_id}/games", tags=["Juegos"])
# Rutas de la web que cuelgan del estudio (/:estudio/equipo): un juego no puede llamarse así
RESERVED_SLUGS = {"equipo"}


@router.post("", response_model=GameOut, status_code=status.HTTP_201_CREATED)
async def create_game(
    body: GameCreate,
    membership: Membership = Depends(require("games.manage")),
    session: AsyncSession = Depends(get_session),
) -> Game:
    studio_id = membership.studio_id
    slug = body.slug or slugify(body.name)
    if slug in RESERVED_SLUGS:
        slug = f"{slug}-juego"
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
    include_archived: bool = False,
) -> list[Game]:
    query = select(Game).where(Game.studio_id == membership.studio_id).order_by(Game.created_at)
    if not include_archived:
        query = query.where(Game.archived_at.is_(None))
    return list(await session.scalars(query))


@router.patch("/{game_id}", response_model=GameOut)
async def update_game(
    game_id: UUID,
    body: GameUpdate,
    membership: Membership = Depends(require("games.manage")),
    session: AsyncSession = Depends(get_session),
) -> Game:
    """Renombra, archiva o restaura un juego. Archivar no borra nada: builds y crónica se conservan."""
    game = await session.scalar(select(Game).where(Game.id == game_id, Game.studio_id == membership.studio_id))
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    actions: list[tuple[str, dict]] = []
    if body.name and body.name != game.name:
        actions.append(("game.renamed", {"from": game.name, "to": body.name}))
        game.name = body.name
    if body.archived is True and game.archived_at is None:
        game.archived_at = datetime.now(UTC)
        actions.append(("game.archived", {"name": game.name}))
    elif body.archived is False and game.archived_at is not None:
        game.archived_at = None
        actions.append(("game.restored", {"name": game.name}))
    for action, data in actions:
        await audit.record(
            session,
            studio_id=game.studio_id,
            actor_id=membership.user_id,
            action=action,
            resource_type="game",
            resource_id=game.id,
            data=data,
        )
    return game


@router.get("/{game_id}", response_model=GameOut)
async def get_game(
    game_id: UUID,
    membership: Membership = Depends(studio_member),
    session: AsyncSession = Depends(get_session),
) -> Game:
    game = await session.scalar(select(Game).where(Game.id == game_id, Game.studio_id == membership.studio_id))
    if game is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Juego no encontrado")
    return game
