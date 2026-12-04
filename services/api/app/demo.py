"""Modo demo «Estudio Cronos (demo)»: un estudio de ejemplo para probar GMS sin registrarse.

- `POST /v1/demo/session` emite un token temporal firmado por la propia API para el usuario «Visitante».
- El estudio trae juegos, builds, historial de LiveOps, la crónica y una propuesta pendiente de doble llave.
- «Lucía», la productora del estudio de demo, aprueba en segundos los cambios que proponga el visitante.
- Cada noche (04:00, hora de Madrid) se borra y se vuelve a crear: nadie puede romperlo de forma permanente.
"""

import asyncio
import gzip
import hashlib
import json
import logging
import math
import random
import secrets
import time
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from pathlib import Path
from uuid import UUID
from zoneinfo import ZoneInfo

import anyio
import jwt
import redis.asyncio as redis
from cryptography.hazmat.primitives.asymmetric import rsa
from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app import audit, avatars, demo_assets, deploys, studio_data, tracing
from app.config import settings
from app.db import sa_url, set_context
from app.ids import uuid7
from app.models import (
    AccessAgreement,
    Asset,
    BugReport,
    Build,
    ConfigParameter,
    ConfigVersion,
    Environment,
    Game,
    GamePlatform,
    GuardRule,
    Invitation,
    Membership,
    PermissionUse,
    Release,
    Rollout,
    Studio,
    User,
)
from app.storage import get_storage

log = logging.getLogger("gms.demo")

DEMO_SLUG = "demo"
DEMO_ISSUER = "gms-demo"
VISITOR_SUB = "demo:visitante"
VISITOR_EMAIL = "visitante@demo.gms"
TOKEN_TTL = timedelta(hours=2)

# Equipo ficticio del estudio de demo (nombres inventados). Sus fotos, si existen, están en DEMO_AVATARS.
# Sara entra con un pase de freelance (ver _seed_team), como en la imagen asentada de la pantalla 9.
TEAM = [
    ("lucia@demo.gms", "Lucía Ortega", "owner"),
    ("jorge@demo.gms", "Jorge Prieto", "admin"),
    ("noelia@demo.gms", "Noelia Ruiz", "admin"),
    ("marcos@demo.gms", "Marcos Vidal", "developer"),
    ("javier@demo.gms", "Javier Molina", "developer"),
    ("ana@demo.gms", "Ana Torres", "developer"),
    ("pablo@demo.gms", "Pablo Serrano", "qa"),
    ("sara@demo.gms", "Sara Gil", "artist"),
    ("rafa@demo.gms", "Rafa Ndiaye", "artist"),
]
# Puesto y disponibilidad que cada persona comparte (None: no la comparte; es voluntaria)
TITLES = {
    "lucia@demo.gms": ("Directora del estudio", "available"),
    "jorge@demo.gms": ("Productor", "available"),
    "noelia@demo.gms": ("Directora creativa", "available"),
    "marcos@demo.gms": ("Programador de gameplay", "available"),
    "javier@demo.gms": ("Programador", "busy"),
    "ana@demo.gms": ("Programadora de herramientas", None),
    "pablo@demo.gms": ("QA", "available"),
    "sara@demo.gms": ("Animadora · freelance", "available"),
    "rafa@demo.gms": ("Artista 3D", "away"),
}
# Último uso de cada permiso (días atrás) para «Limpieza de permisos». Ana no ha tocado Arte y Pablo no ha
# comentado en el museo: «2 accesos sin usar en 30 días», como en la imagen. Los demás usan lo que tienen.
USAGE_DAYS = {
    "jorge@demo.gms": {
        "deploys.operate": 1,
        "deploys.approve": 2,
        "liveops.approve": 3,
        "liveops.change": 2,
        "builds.upload": 4,
        "assets.comment": 5,
        "qa.triage": 6,
    },
    "noelia@demo.gms": {
        "liveops.approve": 1,
        "assets.approve": 2,
        "assets.comment": 2,
        "qa.triage": 3,
        "liveops.change": 9,
        "builds.upload": 12,
    },
    "marcos@demo.gms": {
        "builds.upload": 0,
        "deploys.operate": 1,
        "liveops.change": 1,
        "assets.comment": 6,
        "qa.triage": 4,
    },
    "javier@demo.gms": {
        "builds.upload": 1,
        "deploys.operate": 2,
        "liveops.change": 3,
        "assets.upload": 8,
        "qa.triage": 5,
    },
    "ana@demo.gms": {"builds.upload": 2, "deploys.operate": 6, "liveops.change": 11, "qa.triage": 3},
    "pablo@demo.gms": {"qa.triage": 0},
    "rafa@demo.gms": {"assets.upload": 1, "assets.comment": 1},
    "sara@demo.gms": {"assets.upload": 2, "assets.comment": 3},
}

# Retratos de personas ficticias generadas con IA (ver CREDITOS.md). El nombre del archivo es el del email
# (noelia.webp para noelia@demo.gms); el visitante usa invitado-1. Si falta un archivo, esa persona va con iniciales.
DEMO_AVATARS = Path(__file__).parent / "demo_avatars"

# Bugs de ejemplo. Sus repeticiones se generaron con las simulaciones reales de las demos
# (apps/web/src/games/shared/demo-replays.gen.test.ts), así que se reproducen y verifican de verdad.
REPLAYS = Path(__file__).parent / "demo_replays"
BUGS = {
    "circuito-cronos": [
        (
            "racing-rival",
            "Un rival atraviesa a otro en la recta de meta",
            "En la salida, dos rivales se solapan un instante en vez de chocar. Pasa en la primera vuelta.",
            "medium",
            "noelia@demo.gms",
            "qa",
            None,
            20,
        ),
        (
            "racing-turbo",
            "Con turbo infinito y 300 km/h el coche no entra en las curvas",
            "Al activar el turbo infinito en caliente, el coche del jugador se va contra el muro en cada curva.",
            "high",
            "marcos@demo.gms",
            "prod",
            2,
            5,
        ),
    ],
    "cripta-cronos": [
        (
            "dungeon-boss",
            "El Rey Esqueleto golpea a través de un pilar",
            "El golpe en el suelo del jefe me alcanza aunque estoy detrás del pilar del noreste.",
            "critical",
            "noelia@demo.gms",
            "qa",
            None,
            3,
        ),
    ],
}

# Nota de voz de Noelia en el bug de la mazmorra. Voz sintetizada con Piper (voz «davefx», CC0);
# el worker de IA la transcribe con Whisper igual que una nota real.
VOICES = {"dungeon-boss": ("noelia-voz.webm", 7.7)}

# Builds web extra para enseñar los despliegues graduales. «0.4.0» es la build MALA a propósito:
# los jugadores simulados que la reciben tienen muchos más errores y menos FPS, así que si alguien
# la lanza, GMS la revierte sola. Solo existe en la demo (los jugadores reales miden lo que pasa de verdad).
DEMO_WEB_BUILDS = [(7, "0.3.2", "Mejoras de rendimiento"), (8, "0.4.0", "Nuevo sistema de físicas (inestable)")]
BAD_DEMO_VERSIONS = {"0.4.0"}
DEMO_DEPLOY = {"stages": [10, 50, 100], "bake_seconds": 90, "thresholds": {"min_sessions": 6}}

RACING = [
    ("top_speed", "Velocidad máxima", "km/h", 120, 360, 180, 260, 220),
    ("boost_power", "Potencia del turbo", None, 0, 2, 0.6, 1.3, 1),
    ("rival_count", "Rivales", None, 0, 9, 3, 7, 5),
    ("rival_skill", "Nivel de los rivales", None, 0.6, 1.15, 0.8, 1.02, 0.92),
]
DUNGEON = [
    ("wave_size", "Esqueletos por oleada", None, 1, 16, 3, 9, 6),
    ("enemy_speed", "Velocidad de los enemigos", None, 0.5, 2, 0.8, 1.35, 1),
    ("hero_damage", "Daño del héroe", None, 5, 120, 20, 45, 30),
    ("boss_hp", "Vida del jefe", None, 200, 5000, 600, 1800, 1000),
]


# ---------- Tokens de visitante ----------


@lru_cache
def _signing_key():
    # Clave en memoria: si la API se reinicia, los visitantes simplemente vuelven a entrar.
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def issue_visitor_token() -> tuple[str, int]:
    now = int(time.time())
    expires = now + int(TOKEN_TTL.total_seconds())
    claims = {
        "iss": DEMO_ISSUER,
        "aud": settings.oidc_audience,
        "sub": VISITOR_SUB,
        "email": VISITOR_EMAIL,
        "name": "Visitante",
        "iat": now,
        "exp": expires,
    }
    return jwt.encode(claims, _signing_key(), algorithm="RS256"), expires


def demo_public_key():
    return _signing_key().public_key()


# ---------- Sesión de sistema (sin RLS) ----------


@lru_cache
def _system_sessionmaker() -> async_sessionmaker[AsyncSession]:
    engine = create_async_engine(sa_url(settings.database_url), poolclass=NullPool)
    return async_sessionmaker(engine, expire_on_commit=False)


async def _user(session: AsyncSession, email: str, name: str, external_id: str | None = None) -> User:
    user = await session.scalar(select(User).where(User.email == email))
    if user is None:
        user = User(email=email, display_name=name, external_id=external_id)
        session.add(user)
        await session.flush()
    await _set_demo_avatar(user)
    return user


def _demo_avatar(email: str) -> tuple[str, bytes] | None:
    """La foto de una persona de la demo y su clave (cambia si cambia el archivo), o None si aún no hay foto."""
    stem = "invitado-1" if email == VISITOR_EMAIL else email.split("@")[0]
    for ext in ("webp", "png", "jpg"):
        path = DEMO_AVATARS / f"{stem}.{ext}"
        if path.exists():
            content = path.read_bytes()
            return f"demo-{stem}-{hashlib.sha256(content).hexdigest()[:12]}", content
    return None


async def _set_demo_avatar(user: User) -> None:
    found = _demo_avatar(user.email)
    if found is None or user.avatar_key == found[0]:
        return
    key, content = found
    webp = await anyio.to_thread.run_sync(avatars.process, content)
    storage = get_storage()
    await anyio.to_thread.run_sync(storage.put_object, avatars.object_key(key), webp, "image/webp")
    if user.avatar_key:
        await anyio.to_thread.run_sync(storage.delete_prefix, avatars.object_key(user.avatar_key))
    user.avatar_key, user.avatar_source = key, "upload"


async def _people_current(session: AsyncSession, studio_id: UUID) -> bool:
    """¿Están en la demo todas las personas del equipo, con la foto de su archivo?"""
    members = (
        await session.execute(
            select(User.email, User.avatar_key)
            .join(Membership, Membership.user_id == User.id)
            .where(Membership.studio_id == studio_id)
        )
    ).all()
    keys = dict(members)
    for email in [e for e, _, _ in TEAM] + [VISITOR_EMAIL]:
        if email not in keys:
            return False
        found = _demo_avatar(email)
        if found and keys[email] != found[0]:
            return False
    return True


async def reset(session: AsyncSession) -> None:
    """Borra el estudio de demo (con todo lo suyo). Los usuarios ficticios se conservan."""
    studio_id = await session.scalar(select(Studio.id).where(Studio.slug == DEMO_SLUG))
    if studio_id is None:
        return
    await studio_data.delete_studio(session, studio_id)


async def seed(session: AsyncSession) -> UUID:
    """Crea «Estudio Cronos (demo)» con datos coherentes. Todo pasa por la crónica, así que su cadena es válida."""
    team = {email: await _user(session, email, name) for email, name, _ in TEAM}
    visitor = await _user(session, VISITOR_EMAIL, "Visitante", VISITOR_SUB)
    lucia, marcos = team["lucia@demo.gms"], team["marcos@demo.gms"]

    now = datetime.now(UTC)
    studio = Studio(id=uuid7(), name="Estudio Cronos (demo)", slug=DEMO_SLUG)
    await set_context(session, studio_id=studio.id)
    session.add(studio)
    await session.flush()
    for email, _, role in TEAM:
        title, presence = TITLES[email]
        user = team[email]
        # Disponibilidad compartida: en la demo dura hasta después del restablecimiento de la noche
        user.presence, user.presence_until = presence, (now + timedelta(hours=30)) if presence else None
        session.add(
            Membership(
                studio_id=studio.id,
                user_id=user.id,
                role=role,
                title=title,
                # En el equipo desde hace meses (la limpieza de permisos no mira a quien acaba de llegar)
                created_at=now - timedelta(days=120),
            )
        )
    session.add(Membership(studio_id=studio.id, user_id=visitor.id, role="admin"))
    await audit.record(
        session,
        studio_id=studio.id,
        actor_id=lucia.id,
        action="studio.created",
        resource_type="studio",
        resource_id=studio.id,
        data={"name": studio.name, "slug": DEMO_SLUG},
    )

    storage = get_storage()
    games: dict[str, UUID] = {}
    for name, slug, engine, platforms, params, critical in (
        (
            "Circuito Cronos",
            "circuito-cronos",
            "web",
            ["playstation", "steam", "switch", "web"],
            RACING,
            ("infinite_boost", "Turbo infinito"),
        ),
        ("Cripta Cronos", "cripta-cronos", "unity", ["steam", "switch", "web"], DUNGEON, ("god_mode", "Modo dios")),
    ):
        game = Game(id=uuid7(), studio_id=studio.id, name=name, slug=slug, engine=engine)
        games[slug] = game.id
        session.add(game)
        await session.flush()
        session.add_all(GamePlatform(game_id=game.id, platform=p, studio_id=studio.id) for p in platforms)
        envs = {e: Environment(id=uuid7(), studio_id=studio.id, game_id=game.id, name=e) for e in ("dev", "qa", "prod")}
        session.add_all(envs.values())
        await session.flush()
        await audit.record(
            session,
            studio_id=studio.id,
            actor_id=lucia.id,
            action="game.created",
            resource_type="game",
            resource_id=game.id,
            data={"name": name, "slug": slug, "platforms": platforms},
        )

        # Parámetros de LiveOps (los mismos que lee cada demo)
        for i, (key, label, unit, lo, hi, safe_lo, safe_hi, default) in enumerate(params):
            session.add(
                ConfigParameter(
                    studio_id=studio.id,
                    game_id=game.id,
                    key=key,
                    label=label,
                    type="number",
                    unit=unit,
                    min_value=lo,
                    max_value=hi,
                    safe_min=safe_lo,
                    safe_max=safe_hi,
                    default_value=default,
                    critical=False,
                    position=i,
                )
            )
        session.add(
            ConfigParameter(
                studio_id=studio.id,
                game_id=game.id,
                key=critical[0],
                label=critical[1],
                type="boolean",
                default_value=False,
                critical=True,
                position=len(params),
            )
        )
        await session.flush()

        # Builds de los últimos días, de distintas personas y plataformas (una falló la verificación)
        versions = ["0.1.0", "0.1.1", "0.2.0", "0.2.0", "0.3.0", "0.3.1"]
        for n, version in enumerate(versions, start=1):
            platform = platforms[n % len(platforms)]
            failed = n == 4
            content = f"{name} {version} ({platform}) · build de demostración de GMS\n".encode()
            key = f"studios/{studio.id}/games/{game.id}/builds/{n}/{platform}-demo.bin"
            created = now - timedelta(days=len(versions) - n, hours=n * 2)
            build = Build(
                id=uuid7(),
                studio_id=studio.id,
                game_id=game.id,
                number=n,
                platform=platform,
                version=version,
                commit_sha=hashlib.sha1(f"{slug}{n}".encode()).hexdigest(),
                branch="main",
                status="failed" if failed else "uploaded",
                object_key=key,
                size_bytes=len(content),
                sha256=hashlib.sha256(content).hexdigest(),
                created_by=(marcos if n % 2 else lucia).id,
                created_at=created,
                uploaded_at=None if failed else created + timedelta(minutes=3),
            )
            session.add(build)
            if not failed:
                try:
                    await anyio.to_thread.run_sync(storage.put_object, key, content)
                except Exception:  # noqa: BLE001 - sin almacenamiento la demo funciona igual (sin descargas)
                    log.warning("No se pudo subir el archivo de la build de demo", exc_info=True)
            await session.flush()
            await audit.record(
                session,
                studio_id=studio.id,
                actor_id=build.created_by,
                action="build.rejected" if failed else "build.uploaded",
                resource_type="build",
                resource_id=build.id,
                data={"number": n, "platform": platform, "version": version},
            )

        await _seed_deploys(session, studio, game, envs, platforms, lucia, marcos, storage, now)

        # Historial de LiveOps en producción y una propuesta pendiente de doble llave
        defaults = {p[0]: p[7] for p in params} | {critical[0]: False}
        first_key, second_key = params[0][0], params[2][0]
        v1 = defaults | {first_key: params[0][7] * 1.08 if params[0][7] > 10 else params[0][7]}
        history = [
            (
                lucia,
                v1,
                {first_key: {"from": defaults[first_key], "to": v1[first_key]}},
                "Ajuste tras la prueba de juego",
            ),
            (
                marcos,
                v1 | {second_key: params[2][7] + 1},
                {second_key: {"from": params[2][7], "to": params[2][7] + 1}},
                None,
            ),
        ]
        for number, (author, values, changes, reason) in enumerate(history, start=1):
            if number > 1:
                await session.execute(
                    text("UPDATE config_versions SET status = 'superseded' WHERE environment_id = :e"),
                    {"e": envs["prod"].id},
                )
            version = ConfigVersion(
                studio_id=studio.id,
                game_id=game.id,
                environment_id=envs["prod"].id,
                number=number,
                values=_round(values),
                changes=_round(changes),
                reason=reason,
                status="active",
                created_by=author.id,
                activated_at=now - timedelta(hours=10 - number * 3),
            )
            session.add(version)
            await session.flush()
            await audit.record(
                session,
                studio_id=studio.id,
                actor_id=author.id,
                action="config.changed",
                resource_type="config",
                resource_id=version.id,
                data={"game": slug, "env": "prod", "number": number, "changes": _round(changes)},
            )
        pending = ConfigVersion(
            studio_id=studio.id,
            game_id=game.id,
            environment_id=envs["prod"].id,
            number=3,
            values=_round(history[-1][1] | {critical[0]: True}),
            changes={critical[0]: {"from": False, "to": True}},
            reason="Evento especial de fin de semana",
            status="pending",
            needs_approval_because=f"«{critical[1]}» es crítico",
            created_by=marcos.id,
        )
        session.add(pending)
        await session.flush()
        await audit.record(
            session,
            studio_id=studio.id,
            actor_id=marcos.id,
            action="config.proposed",
            resource_type="config",
            resource_id=pending.id,
            data={"game": slug, "env": "prod", "number": 3},
        )
        await _seed_bugs(session, studio.id, game, envs, team, storage, now)
    await _seed_team(session, studio.id, games, team, lucia, now)
    await _seed_guardian(session, studio.id, games["cripta-cronos"], team, storage, now)
    try:
        # SAVEPOINT: si el museo falla a medias, se deshace solo él y el resto de la demo sigue en pie
        async with session.begin_nested():
            await demo_assets.seed(session, studio.id, games, team, storage, now)
    except Exception:  # noqa: BLE001 - sin almacenamiento (o sin modelos) la demo funciona igual, sin museo
        log.warning("No se pudo sembrar el museo de assets de la demo", exc_info=True)
    await _seed_usage(session, studio.id, team, now)
    await _seed_agreement(session, studio.id, team, now)
    return studio.id


async def _seed_agreement(session, studio_id: UUID, team, now) -> None:
    """Accesos acordados hace 12 días (Lucía). Después, Jorge amplió el pase de Sara sin volver a acordarlo: es la
    desviación que enseña la pantalla 9 · B."""
    from app.routers.oversight import _current_snapshot

    lucia, jorge, sara = team["lucia@demo.gms"], team["jorge@demo.gms"], team["sara@demo.gms"]
    snapshot = await _current_snapshot(session, studio_id)
    entry = snapshot["members"].get(str(sara.id))
    membership = await session.scalar(
        select(Membership).where(Membership.studio_id == studio_id, Membership.user_id == sara.id)
    )
    if entry and membership and membership.expires_at:
        agreed_until = membership.expires_at - timedelta(days=14)
        entry["expires_at"] = agreed_until.isoformat()
        await audit.record(
            session,
            studio_id=studio_id,
            actor_id=jorge.id,
            action="member.updated",
            resource_type="member",
            resource_id=sara.id,
            data={
                "name": sara.display_name,
                "changes": {"expires_at": {"from": agreed_until.isoformat(), "to": membership.expires_at.isoformat()}},
            },
        )
    session.add(
        AccessAgreement(studio_id=studio_id, snapshot=snapshot, agreed_by=lucia.id, agreed_at=now - timedelta(days=12))
    )
    await session.flush()


async def _seed_guardian(session, studio_id: UUID, game_id: UUID, team, storage, now) -> None:
    """Guardián de producción: doble llave para publicar en prod y Jorge esperando la segunda (la de Noelia)."""
    lucia, jorge = team["lucia@demo.gms"], team["jorge@demo.gms"]
    session.add(GuardRule(studio_id=studio_id, action="deploys.production", approvals=2, updated_by=lucia.id))
    await session.flush()
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=lucia.id,
        action="guard.rule_changed",
        resource_type="guard_rule",
        data={"action": "deploys.production", "label": "Publicar en producción", "from": 1, "to": 2},
    )
    prod = await session.scalar(select(Environment).where(Environment.game_id == game_id, Environment.name == "prod"))
    stable = await session.get(Release, (prod.id, "steam"))
    number = 1 + (await session.scalar(select(func.max(Build.number)).where(Build.game_id == game_id)) or 0)
    content = b"Cripta Cronos 0.4.0 (steam) - build de demostracion de GMS\n"
    key = f"studios/{studio_id}/games/{game_id}/builds/{number}/steam-demo.bin"
    build = Build(
        studio_id=studio_id,
        game_id=game_id,
        number=number,
        platform="steam",
        version="0.4.0",
        commit_sha=hashlib.sha1(f"cripta-guardian{number}".encode()).hexdigest(),
        branch="main",
        status="uploaded",
        object_key=key,
        size_bytes=len(content),
        sha256=hashlib.sha256(content).hexdigest(),
        created_by=jorge.id,
        created_at=now - timedelta(hours=2),
        uploaded_at=now - timedelta(hours=2),
    )
    session.add(build)
    try:
        await anyio.to_thread.run_sync(storage.put_object, key, content)
    except Exception:  # noqa: BLE001
        log.warning("No se pudo subir la build de demo", exc_info=True)
    await session.flush()
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=jorge.id,
        action="build.uploaded",
        resource_type="build",
        resource_id=build.id,
        data={"number": number, "platform": "steam", "version": "0.4.0"},
    )
    rollout = Rollout(
        studio_id=studio_id,
        game_id=game_id,
        environment_id=prod.id,
        platform="steam",
        build_id=build.id,
        baseline_build_id=stable.build_id if stable else None,
        status="awaiting",
        stages=DEMO_DEPLOY["stages"],
        stage=0,
        percent=0,
        bake_seconds=DEMO_DEPLOY["bake_seconds"],
        thresholds=DEMO_DEPLOY["thresholds"],
        stage_started_at=now,
        reason="La cripta nueva y el jefe final",
        created_by=jorge.id,
    )
    session.add(rollout)
    await session.flush()
    await audit.record(
        session,
        studio_id=studio_id,
        actor_id=jorge.id,
        action="deploy.requested",
        resource_type="rollout",
        resource_id=rollout.id,
        data={"game_id": str(game_id), "env": "prod", "platform": "steam", "version": "0.4.0", "percent": 0},
    )


async def _seed_usage(session, studio_id: UUID, team, now) -> None:
    """Uso de permisos de la demo (la siembra lo hace todo «ahora»: se reescribe con fechas creíbles)."""
    await session.execute(delete(PermissionUse).where(PermissionUse.studio_id == studio_id))
    for email, uses in USAGE_DAYS.items():
        for permission, days in uses.items():
            session.add(
                PermissionUse(
                    studio_id=studio_id,
                    user_id=team[email].id,
                    permission=permission,
                    last_used_at=now - timedelta(days=days, hours=3),
                )
            )
    await session.flush()


# Pases de freelance de la demo: (email, nombre, rol, juego, días hasta el fin del acceso, nota)
FREELANCERS = [
    ("sara@demo.gms", "Sara Gil", "artist", "cripta-cronos", 27, "Sara, animación", "Animaciones del jefe final"),
    ("paula@demo.gms", "Paula Sanz", "qa", "circuito-cronos", -3, "QA externa del primer playtest", None),
]


async def _seed_team(session: AsyncSession, studio_id: UUID, games: dict[str, UUID], team, lucia, now) -> None:
    """Equipo de la demo: dos pases de freelance (uno en vigor y otro caducado) e invitaciones en cada estado."""

    def invitation(role, *, hours, note, game=None, until_days=None, created=None):
        return Invitation(
            studio_id=studio_id,
            role=role,
            game_ids=[games[game]] if game else None,
            access_until=now + timedelta(days=until_days) if until_days is not None else None,
            # De muestra: el secreto no se guarda en ningún sitio, así que nadie puede aceptarlas
            token_hash=hashlib.sha256(secrets.token_bytes(32)).hexdigest(),
            expires_at=(created or now) + timedelta(hours=hours),
            note=note,
            created_by=lucia.id,
            created_at=created or now,
        )

    async def record(actor, action, resource_type, resource_id, data):
        await audit.record(
            session,
            studio_id=studio_id,
            actor_id=actor,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            data=data,
        )

    for email, name, role, game, days, note, task in FREELANCERS:
        user = await _user(session, email, name)
        created = now - timedelta(days=20 if days < 0 else 6)
        inv = invitation(
            role, hours=168, note=note, game=game, until_days=days + (20 if days < 0 else 6), created=created
        )
        inv.access_until = now + timedelta(days=days)
        inv.accepted_by, inv.accepted_at = user.id, created + timedelta(hours=3)
        inv.task = task
        session.add(inv)
        # Sara ya está en TEAM (con su foto y sus subidas al museo): su membresía pasa a ser el pase
        membership = await session.scalar(
            select(Membership).where(Membership.studio_id == studio_id, Membership.user_id == user.id)
        )
        if membership is None:
            membership = Membership(studio_id=studio_id, user_id=user.id, role=role, title="QA externa")
            session.add(membership)
        membership.role, membership.game_ids, membership.expires_at = role, [games[game]], inv.access_until
        membership.invited_by, membership.note, membership.task = lucia.id, note, task
        membership.created_at = inv.accepted_at
        await session.flush()
        await record(lucia.id, "invitation.created", "invitation", inv.id, {"role": role, "note": note, "task": task})
        await record(
            user.id,
            "member.joined",
            "member",
            user.id,
            {"name": name, "role": role, "games": [str(games[game])], "access_until": inv.access_until.isoformat()},
        )
    pending = [
        invitation("developer", hours=120, note="Programación de gameplay (incorporación en enero)"),
        invitation("artist", hours=72, note="Laura, texturas del circuito", game="circuito-cronos", until_days=45),
    ]
    revoked = invitation(
        "viewer", hours=168, note="Inversor (se le enseñará en persona)", created=now - timedelta(days=2)
    )
    revoked.revoked_at, revoked.revoked_by = now - timedelta(days=1), lucia.id
    expired = invitation("qa", hours=48, note="Playtester que no llegó a entrar", created=now - timedelta(days=9))
    session.add_all([*pending, revoked, expired])
    await session.flush()
    for inv in [*pending, revoked, expired]:
        await record(lucia.id, "invitation.created", "invitation", inv.id, {"role": inv.role, "note": inv.note})
    await record(lucia.id, "invitation.revoked", "invitation", revoked.id, {"role": revoked.role, "note": revoked.note})


async def _seed_deploys(session, studio, game, envs, platforms, lucia, marcos, storage, now) -> None:
    """Versión estable por plataforma en prod y un lanzamiento gradual de la web en curso."""
    builds = {b.number: b for b in await session.scalars(select(Build).where(Build.game_id == game.id))}
    for number, version, note in DEMO_WEB_BUILDS:
        content = f"{game.name} {version} (web) · {note}\n".encode()
        key = f"studios/{studio.id}/games/{game.id}/builds/{number}/web-demo.bin"
        build = Build(
            studio_id=studio.id,
            game_id=game.id,
            number=number,
            platform="web",
            version=version,
            commit_sha=hashlib.sha1(f"{game.slug}{number}".encode()).hexdigest(),
            branch="main",
            status="uploaded",
            object_key=key,
            size_bytes=len(content),
            sha256=hashlib.sha256(content).hexdigest(),
            created_by=marcos.id,
            created_at=now - timedelta(hours=3 if number == 7 else 1),
            uploaded_at=now - timedelta(hours=3 if number == 7 else 1),
        )
        session.add(build)
        builds[number] = build
        try:
            await anyio.to_thread.run_sync(storage.put_object, key, content)
        except Exception:  # noqa: BLE001
            log.warning("No se pudo subir la build de demo", exc_info=True)
    await session.flush()
    # La build subida más reciente de cada plataforma (anterior a las nuevas web) es la estable en prod
    for platform in platforms:
        candidates = [b for n, b in builds.items() if b.platform == platform and b.status == "uploaded" and n <= 6]
        if candidates:
            stable = max(candidates, key=lambda b: b.number)
            session.add(
                Release(
                    environment_id=envs["prod"].id,
                    platform=platform,
                    studio_id=studio.id,
                    game_id=game.id,
                    build_id=stable.id,
                )
            )
    await session.flush()
    web_stable = await session.get(Release, (envs["prod"].id, "web"))
    if web_stable:
        rollout = Rollout(
            studio_id=studio.id,
            game_id=game.id,
            environment_id=envs["prod"].id,
            platform="web",
            build_id=builds[7].id,
            baseline_build_id=web_stable.build_id,
            status="running",
            stages=DEMO_DEPLOY["stages"],
            stage=0,
            percent=DEMO_DEPLOY["stages"][0],
            bake_seconds=DEMO_DEPLOY["bake_seconds"],
            thresholds=DEMO_DEPLOY["thresholds"],
            stage_started_at=now,
            reason="Mejoras de rendimiento para el fin de semana",
            created_by=lucia.id,
        )
        session.add(rollout)
        await session.flush()
        await audit.record(
            session,
            studio_id=studio.id,
            actor_id=lucia.id,
            action="deploy.started",
            resource_type="rollout",
            resource_id=rollout.id,
            data={
                "game_id": str(game.id),
                "env": "prod",
                "platform": "web",
                "version": deploys.telemetry_version(builds[7]),
                "percent": rollout.percent,
            },
        )


async def _seed_bugs(session, studio_id, game, envs, team, storage, now) -> None:
    for number, (fixture, title, description, severity, email, env, version, hours) in enumerate(
        BUGS.get(game.slug, []), start=1
    ):
        content = gzip.decompress((REPLAYS / f"{fixture}.json.gz").read_bytes())
        replay = json.loads(content)
        key = f"studios/{studio_id}/games/{game.id}/reports/{number}-demo/replay.json"
        try:
            await anyio.to_thread.run_sync(storage.put_object, key, content, "application/json")
        except Exception:  # noqa: BLE001 - sin almacenamiento la demo funciona igual (sin repetición)
            log.warning("No se pudo subir la repetición de demo", exc_info=True)
        name = next(n for e, n, _ in TEAM if e == email)
        voice_key, voice_seconds = None, None
        if fixture in VOICES:
            voice_file, voice_seconds = VOICES[fixture]
            voice_key = f"studios/{studio_id}/games/{game.id}/reports/{number}-demo/voice"
            try:
                audio = (REPLAYS / voice_file).read_bytes()
                await anyio.to_thread.run_sync(storage.put_object, voice_key, audio, "audio/webm")
            except Exception:  # noqa: BLE001
                log.warning("No se pudo subir la nota de voz de demo", exc_info=True)
                voice_key = None
        report = BugReport(
            studio_id=studio_id,
            game_id=game.id,
            environment_id=envs[env].id,
            number=number,
            title=title,
            description=description,
            severity=severity,
            reporter=name,
            config_version=version,
            game_kind=replay["game"],
            frames=replay["endFrame"] - replay["startFrame"],
            replay_key=key,
            replay_hash=replay["finalHash"],
            client={"browser": "Chrome 142 · Windows", "viewport": "1920×1080", "fps": 60},
            created_at=now - timedelta(hours=hours),
            voice_key=voice_key,
            voice_seconds=voice_seconds if voice_key else None,
            transcript_status="pending" if voice_key else "none",
        )
        session.add(report)
        await session.flush()
        await audit.record(
            session,
            studio_id=studio_id,
            actor_id=None,
            action="bug.reported",
            resource_type="bug_report",
            resource_id=report.id,
            data={"game_id": str(game.id), "number": number, "title": title, "severity": severity, "env": env},
        )


def _round(d: dict) -> dict:
    return {k: (round(v, 2) if isinstance(v, float) else _round(v) if isinstance(v, dict) else v) for k, v in d.items()}


def _fixture_hashes() -> set[str]:
    return {
        json.loads(gzip.decompress((REPLAYS / f"{bug[0]}.json.gz").read_bytes()))["finalHash"]
        for bugs in BUGS.values()
        for bug in bugs
    }


async def _replays_current(session: AsyncSession) -> bool:
    """¿El estudio de demo tiene el contenido de ejemplo de esta versión (repeticiones y notas de voz)?"""
    rows = (
        await session.execute(
            select(BugReport.replay_hash, BugReport.voice_key)
            .join(Studio, Studio.id == BugReport.studio_id)
            .where(Studio.slug == DEMO_SLUG)
        )
    ).all()
    voices = sum(1 for _, voice in rows if voice)
    releases = await session.scalar(
        select(func.count())
        .select_from(Release)
        .join(Studio, Studio.id == Release.studio_id)
        .where(Studio.slug == DEMO_SLUG)
    )
    # Museo: si se añadió un modelo al catálogo o se descargó uno grande que faltaba, se vuelve a sembrar
    slugs = set(
        await session.scalars(
            select(Asset.slug).join(Studio, Studio.id == Asset.studio_id).where(Studio.slug == DEMO_SLUG)
        )
    )
    museum = {a.slug for a in demo_assets.available()} <= slugs
    invitations = await session.scalar(
        select(func.count())
        .select_from(Invitation)
        .join(Studio, Studio.id == Invitation.studio_id)
        .where(Studio.slug == DEMO_SLUG)
    )
    return (
        _fixture_hashes() <= {h for h, _ in rows}
        and voices >= len(VOICES)
        and bool(releases)
        and museum
        and bool(invitations)
        # Bloque 6.5: los accesos acordados (si faltan, la demo es de antes: se vuelve a sembrar)
        and bool(
            await session.scalar(
                select(func.count())
                .select_from(AccessAgreement)
                .join(Studio, Studio.id == AccessAgreement.studio_id)
                .where(Studio.slug == DEMO_SLUG)
            )
        )
        # Bloque 6.4: el guardián de producción (si falta, la demo es de antes: se vuelve a sembrar)
        and bool(
            await session.scalar(
                select(func.count())
                .select_from(GuardRule)
                .join(Studio, Studio.id == GuardRule.studio_id)
                .where(Studio.slug == DEMO_SLUG)
            )
        )
        and await _people_current(session, await session.scalar(select(Studio.id).where(Studio.slug == DEMO_SLUG)))
    )


async def ensure_seeded(force: bool = False) -> None:
    async with _system_sessionmaker()() as session, session.begin():
        # Un solo restablecimiento a la vez (tarea nocturna, arranque, varios procesos de la API…)
        await session.execute(text("SELECT pg_advisory_xact_lock(hashtext('gms-demo-seed'))"))
        created = await session.scalar(select(Studio.created_at).where(Studio.slug == DEMO_SLUG))
        # Si el PC estaba apagado a las 04:00, el restablecimiento se hace al arrancar.
        # También si las repeticiones de ejemplo cambiaron (nueva versión de la física de las demos).
        if created and not force and created >= last_reset_boundary() and await _replays_current(session):
            return
        with tracing.tracer.start_as_current_span("demo.restablecer", attributes={"gms.demo.forced": force}):
            # El candado del controlador de despliegues: mientras se borra y se siembra (subir los modelos tarda
            # unos segundos) el controlador se salta su vuelta en vez de chocar con el borrado (deadlock)
            await session.execute(text("SELECT pg_advisory_xact_lock(hashtext('gms-rollouts'))"))
            await reset(session)
            await session.flush()
            await seed(session)
    log.info("Estudio de demo listo")


async def approve_visitor_proposals() -> int:
    """«Lucía» aprueba lo que proponga el visitante: así se ve la doble llave con una sola persona."""
    from app.routers.liveops import _activate  # import local para evitar ciclos

    approved = 0
    async with _system_sessionmaker()() as session, session.begin():
        studio_id = await session.scalar(select(Studio.id).where(Studio.slug == DEMO_SLUG))
        visitor = await session.scalar(select(User).where(User.external_id == VISITOR_SUB))
        lucia = await session.scalar(select(User).where(User.email == "lucia@demo.gms"))
        if not (studio_id and visitor and lucia):
            return 0
        await set_context(session, studio_id=studio_id)
        cutoff = datetime.now(UTC) - timedelta(seconds=6)
        pending = await session.scalars(
            select(ConfigVersion).where(
                ConfigVersion.studio_id == studio_id,
                ConfigVersion.status == "pending",
                ConfigVersion.created_by == visitor.id,
                ConfigVersion.created_at < cutoff,
            )
        )
        for version in pending:
            active = await session.scalar(
                select(ConfigVersion).where(
                    ConfigVersion.environment_id == version.environment_id, ConfigVersion.status == "active"
                )
            )
            if active is not None and active.number > version.number:
                continue
            version.reviewed_by = lucia.id
            await _activate(session, version)
            await audit.record(
                session,
                studio_id=studio_id,
                actor_id=lucia.id,
                action="config.approved",
                resource_type="config",
                resource_id=version.id,
                data={"number": version.number, "changes": version.changes},
            )
            approved += 1
        # Y Noelia da la segunda llave a lo que el visitante lance en producción (guardián de producción)
        from app.routers.deploys import decide

        noelia = await session.scalar(select(User).where(User.email == "noelia@demo.gms"))
        awaiting = await session.scalars(
            select(Rollout).where(
                Rollout.studio_id == studio_id,
                Rollout.status == "awaiting",
                Rollout.created_by == visitor.id,
                Rollout.created_at < cutoff,
            )
        )
        for rollout in list(awaiting):
            game = await session.get(Game, rollout.game_id)
            environment = await session.get(Environment, rollout.environment_id)
            try:
                async with session.begin_nested():
                    await decide(session, game, environment, rollout, (noelia or lucia).id, True)
                approved += 1
            except Exception:  # noqa: BLE001 - p. ej. la build ya es la estable: se deja como está
                log.info("La demo no pudo aprobar el lanzamiento %s", rollout.id)
    return approved


class PlayerSimulator:
    """Jugadores simulados de la demo: envían telemetría por el mismo camino que un juego real
    (flujo de Redis → agregador en Go), así la pestaña Telemetría de la demo nunca está vacía.
    La cantidad sigue una curva diaria (más jugadores por la tarde-noche en Madrid)."""

    def __init__(self) -> None:
        self.client = redis.from_url(settings.redis_url)
        self.rng = random.Random()
        self.sessions: dict[str, list[str]] = {}
        self.games: list[tuple[str, str, str]] | None = None  # (estudio, juego, tipo)
        self.channels: dict[str, tuple[str | None, str | None, str | None, int]] = {}

    def target(self, now: datetime) -> int:
        hour = now.astimezone(ZoneInfo("Europe/Madrid")).hour + now.minute / 60
        # Entre ~90 (madrugada) y ~210 (noche): suficientes para que los despliegues se puedan juzgar
        return int(150 + 60 * math.sin((hour - 13) / 24 * 2 * math.pi) + self.rng.uniform(-6, 6))

    async def _load_games(self) -> None:
        async with _system_sessionmaker()() as session:
            rows = await session.execute(
                select(Game.studio_id, Game.id, Game.slug).join(Studio).where(Studio.slug == DEMO_SLUG)
            )
            self.games = [(str(s), str(g), "dungeon" if "cripta" in slug else "racing") for s, g, slug in rows]

    async def _load_channels(self) -> None:
        """Qué versión web juega cada jugador simulado: la estable o la del lanzamiento en curso."""
        async with _system_sessionmaker()() as session:
            for _, game_id, _ in self.games or []:
                env_id = await session.scalar(
                    select(Environment.id).where(Environment.game_id == UUID(game_id), Environment.name == "prod")
                )
                release = await session.get(Release, (env_id, "web")) if env_id else None
                stable = await session.get(Build, release.build_id) if release else None
                rollout = await session.scalar(
                    select(Rollout).where(
                        Rollout.environment_id == env_id,
                        Rollout.platform == "web",
                        Rollout.status.in_(("running", "paused")),
                    )
                )
                canary = await session.get(Build, rollout.build_id) if rollout else None
                self.channels[game_id] = (
                    deploys.telemetry_version(stable) if stable else None,
                    deploys.telemetry_version(canary) if canary else None,
                    str(rollout.id) if rollout else None,
                    rollout.percent if rollout else 0,
                )

    def version_for(self, game_id: str, session_id: str) -> str | None:
        stable, canary, rollout_id, percent = self.channels.get(game_id, (None, None, None, 0))
        if canary and rollout_id and deploys.in_canary(rollout_id, percent, session_id):
            return canary
        return stable

    async def tick(self) -> int:
        """Una ronda (cada ~10 s): cada jugador simulado envía su rendimiento y lo que le ha pasado."""
        if not self.games:
            await self._load_games()
        await self._load_channels()
        now = datetime.now(UTC)
        sent = 0
        async with self.client.pipeline(transaction=False) as pipe:
            for studio_id, game_id, kind in self.games or []:
                pool = self.sessions.setdefault(game_id, [])
                want = self.target(now)
                events: list[tuple[str, str, str | None]] = []
                while len(pool) < want:  # entran jugadores
                    pool.append(uuid7().hex)
                    events.append((pool[-1], "session_start", None))
                while len(pool) > want:  # salen jugadores
                    events.append((pool.pop(self.rng.randrange(len(pool))), "session_end", None))
                versions = {sid: self.version_for(game_id, sid) for sid in pool}
                for session_id in pool:
                    bad = (versions[session_id] or "").split("+")[0] in BAD_DEMO_VERSIONS
                    slow = self.rng.random() < (0.45 if bad else 0.07)
                    fps = self.rng.uniform(24, 45) if slow else self.rng.uniform(56, 60)
                    events.append((session_id, "perf", f"{fps:.1f}"))
                    if self.rng.random() < (0.22 if bad else 0.004):
                        events.append((session_id, "error", None))
                    roll = self.rng.random()
                    if kind == "racing":
                        if roll < 0.25:
                            events.append((session_id, "lap", str(self.rng.randint(1, 3))))
                        elif roll < 0.33:
                            events.append((session_id, "wall_hit", None))
                        elif roll < 0.36:
                            events.append((session_id, "race_finish", str(self.rng.randint(1, 7))))
                    elif roll < 0.12:
                        events.append((session_id, "wave", str(self.rng.randint(1, 9))))
                    elif roll < 0.17:
                        events.append((session_id, "death", str(self.rng.randint(1, 9))))
                    elif roll < 0.19:
                        events.append((session_id, "boss_defeated", str(self.rng.choice([3, 6, 9]))))
                for session_id, kind_name, value in events:
                    fields = {"s": studio_id, "g": game_id, "e": "prod", "sess": session_id, "t": kind_name}
                    version = versions.get(session_id) or self.version_for(game_id, session_id)
                    if version:
                        fields["ver"] = version
                    if value is not None:
                        fields["v"] = value
                    pipe.xadd("gms:telemetry", fields, maxlen=1_000_000, approximate=True)
                sent += len(events)
            await pipe.execute()
        return sent


def last_reset_boundary(now: datetime | None = None) -> datetime:
    """Las 04:00 (Madrid) más recientes: la demo debe ser posterior a ese momento."""
    tz = ZoneInfo("Europe/Madrid")
    local = (now or datetime.now(UTC)).astimezone(tz)
    boundary = local.replace(hour=4, minute=0, second=0, microsecond=0)
    if boundary > local:
        boundary -= timedelta(days=1)
    return boundary


def seconds_until_reset(now: datetime | None = None) -> float:
    tz = ZoneInfo("Europe/Madrid")
    now = (now or datetime.now(UTC)).astimezone(tz)
    target = now.replace(hour=4, minute=0, second=0, microsecond=0)
    if target <= now:
        target += timedelta(days=1)
    return (target - now).total_seconds()


async def run(stop: asyncio.Event) -> None:
    """Tareas de fondo de la demo: crearla si falta, aprobar propuestas y restablecerla cada noche."""
    try:
        await ensure_seeded()
    except Exception:  # noqa: BLE001
        log.warning("No se pudo preparar el estudio de demo", exc_info=True)
    # Reloj de pared (no monotónico): si el PC se suspende, al despertar se ve que ya pasó la hora
    next_reset = datetime.now(UTC) + timedelta(seconds=seconds_until_reset())
    players = PlayerSimulator() if settings.demo_players else None
    next_players = datetime.now(UTC)
    while not stop.is_set():
        try:
            if datetime.now(UTC) >= next_reset:
                await ensure_seeded(force=True)
                next_reset = datetime.now(UTC) + timedelta(seconds=seconds_until_reset())
                if players:
                    players.games = None  # los juegos de la demo tienen IDs nuevos
            if players and datetime.now(UTC) >= next_players:
                next_players = datetime.now(UTC) + timedelta(seconds=10)
                try:
                    await players.tick()
                except redis.RedisError:
                    log.debug("Sin Redis: la demo sigue sin jugadores simulados")
            await approve_visitor_proposals()
        except Exception:  # noqa: BLE001
            log.warning("Tarea de la demo: reintento", exc_info=True)
        try:
            await asyncio.wait_for(stop.wait(), timeout=3)
        except TimeoutError:
            pass


if __name__ == "__main__":  # docker compose exec api python -m app.demo
    asyncio.run(ensure_seeded(force=True))
    print("Estudio de demo restablecido")
