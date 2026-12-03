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
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app import audit
from app.config import settings
from app.db import sa_url, set_context
from app.ids import uuid7
from app.models import (
    BugReport,
    Build,
    ConfigParameter,
    ConfigVersion,
    Environment,
    Game,
    GamePlatform,
    Membership,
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

# Equipo ficticio del estudio de demo (nombres inventados)
TEAM = [
    ("lucia@demo.gms", "Lucía Ortega", "owner"),
    ("marcos@demo.gms", "Marcos Vidal", "developer"),
    ("elena@demo.gms", "Elena Ruiz", "qa"),
]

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
            "elena@demo.gms",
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
            "elena@demo.gms",
            "qa",
            None,
            3,
        ),
    ],
}

# Nota de voz de Elena en el bug de la mazmorra. Voz sintetizada con Piper (voz «davefx», CC0);
# el worker de IA la transcribe con Whisper igual que una nota real.
VOICES = {"dungeon-boss": ("elena-voz.webm", 7.7)}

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
    return user


async def reset(session: AsyncSession) -> None:
    """Borra el estudio de demo (con todo lo suyo). Los usuarios ficticios se conservan."""
    studio_id = await session.scalar(select(Studio.id).where(Studio.slug == DEMO_SLUG))
    if studio_id is None:
        return
    for table in (
        "outbox",
        "audit_log",
        "config_versions",
        "config_parameters",
        "api_keys",
        "builds",
        "bug_reports",
        "environments",
        "game_platforms",
        "games",
        "memberships",
    ):
        await session.execute(text(f"DELETE FROM {table} WHERE studio_id = :s"), {"s": studio_id})
    await session.execute(text("DELETE FROM studios WHERE id = :s"), {"s": studio_id})


async def seed(session: AsyncSession) -> UUID:
    """Crea «Estudio Cronos (demo)» con datos coherentes. Todo pasa por la crónica, así que su cadena es válida."""
    team = {email: await _user(session, email, name) for email, name, _ in TEAM}
    visitor = await _user(session, VISITOR_EMAIL, "Visitante", VISITOR_SUB)
    lucia, marcos = team["lucia@demo.gms"], team["marcos@demo.gms"]

    studio = Studio(id=uuid7(), name="Estudio Cronos (demo)", slug=DEMO_SLUG)
    await set_context(session, studio_id=studio.id)
    session.add(studio)
    await session.flush()
    for email, _, role in TEAM:
        session.add(Membership(studio_id=studio.id, user_id=team[email].id, role=role))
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
    now = datetime.now(UTC)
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
    return studio.id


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
    return _fixture_hashes() <= {h for h, _ in rows} and voices >= len(VOICES)


async def ensure_seeded(force: bool = False) -> None:
    async with _system_sessionmaker()() as session, session.begin():
        # Un solo restablecimiento a la vez (tarea nocturna, arranque, varios procesos de la API…)
        await session.execute(text("SELECT pg_advisory_xact_lock(hashtext('gms-demo-seed'))"))
        created = await session.scalar(select(Studio.created_at).where(Studio.slug == DEMO_SLUG))
        # Si el PC estaba apagado a las 04:00, el restablecimiento se hace al arrancar.
        # También si las repeticiones de ejemplo cambiaron (nueva versión de la física de las demos).
        if created and not force and created >= last_reset_boundary() and await _replays_current(session):
            return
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

    def target(self, now: datetime) -> int:
        hour = now.astimezone(ZoneInfo("Europe/Madrid")).hour + now.minute / 60
        return int(70 + 55 * math.sin((hour - 13) / 24 * 2 * math.pi) + self.rng.uniform(-6, 6))

    async def _load_games(self) -> None:
        async with _system_sessionmaker()() as session:
            rows = await session.execute(
                select(Game.studio_id, Game.id, Game.slug).join(Studio).where(Studio.slug == DEMO_SLUG)
            )
            self.games = [(str(s), str(g), "dungeon" if "cripta" in slug else "racing") for s, g, slug in rows]

    async def tick(self) -> int:
        """Una ronda (cada ~10 s): cada jugador simulado envía su rendimiento y lo que le ha pasado."""
        if not self.games:
            await self._load_games()
        now = datetime.now(UTC)
        sent = 0
        async with self.client.pipeline(transaction=False) as pipe:
            for studio_id, game_id, kind in self.games or []:
                pool = self.sessions.setdefault(game_id, [])
                want = self.target(now) // (1 if kind == "racing" else 2)
                events: list[tuple[str, str, str | None]] = []
                while len(pool) < want:  # entran jugadores
                    pool.append(uuid7().hex)
                    events.append((pool[-1], "session_start", None))
                while len(pool) > want:  # salen jugadores
                    events.append((pool.pop(self.rng.randrange(len(pool))), "session_end", None))
                for session_id in pool:
                    slow = self.rng.random() < 0.07
                    fps = self.rng.uniform(24, 45) if slow else self.rng.uniform(56, 60)
                    events.append((session_id, "perf", f"{fps:.1f}"))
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
