"""Despliegues graduales (canary) con reversión automática.

Un lanzamiento lleva una build nueva a un porcentaje creciente de jugadores (5 → 25 → 50 → 100 %).
Cada jugador cae siempre en el mismo «cubo» (hash de su identificador y del lanzamiento), así que no
salta de versión en versión. Cada pocos segundos, el controlador compara la salud de la versión nueva
con la de la estable, usando la telemetría por versión que agrega el servicio de ingesta (Go):

  - errores por sesión (eventos `error` o `crash` / jugadores únicos)
  - FPS medios

Si la nueva es claramente peor → se revierte sola. Si está sana y ha pasado el tiempo de cada etapa
→ avanza. Al llegar al 100 % sana, pasa a ser la versión estable. Cada decisión queda en la crónica.
"""

import hashlib
import logging
import math
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

import redis.asyncio as redis
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app import audit, tracing
from app.models import Build, Environment, Release, Rollout, RolloutCheck

log = logging.getLogger("gms.deploys")

DEFAULT_STAGES = [5, 25, 50, 100]
DEFAULT_BAKE_SECONDS = 300
DEFAULT_THRESHOLDS = {
    "min_sessions": 10,  # jugadores mínimos en la versión nueva antes de juzgar
    "max_error_ratio": 1.5,  # la nueva puede tener como mucho 1,5× los errores de la estable…
    "max_error_abs": 0.02,  # …más un margen absoluto de 0,02 errores por jugador
    "max_fps_drop": 5.0,  # FPS que puede perder respecto a la estable
}
MAX_WINDOW = timedelta(minutes=30)
# Confianza exigida para revertir: z = 3,0 (99,87 % unilateral). Con pocos jugadores una diferencia
# puede ser pura casualidad, y como se comprueba cada 15 s, mirar muchas veces infla los falsos
# positivos; por eso se exige más que el 99 % clásico. Simulado (docs/adr/0009): versión buena
# revertida por error ≤ 0,2 %; versión mala detectada en 30–60 s con 80–160 jugadores.
Z = 3.0


def telemetry_version(build: Build) -> str:
    """Etiqueta de versión con la que juegan y envían telemetría los jugadores: «0.3.2+7»."""
    return f"{build.version or '0'}+{build.number}"


def bucket(rollout_id: UUID | str, player: str) -> int:
    """Cubo estable 0–99 para un jugador dentro de un lanzamiento."""
    digest = hashlib.sha256(f"{rollout_id}:{player}".encode()).digest()
    return int.from_bytes(digest[:8], "big") % 100


def in_canary(rollout_id: UUID | str, percent: int, player: str) -> bool:
    return bucket(rollout_id, player) < percent


@dataclass
class Health:
    version: str
    sessions: int = 0
    errors: int = 0
    events: int = 0
    fps: float | None = None
    fps_samples: int = 0
    fps_var: float = 0.0

    @property
    def error_rate(self) -> float | None:
        return self.errors / self.sessions if self.sessions else None

    def as_dict(self) -> dict:
        d = asdict(self)
        d["error_rate"] = round(self.error_rate, 4) if self.error_rate is not None else None
        d["fps"] = round(self.fps, 1) if self.fps is not None else None
        d.pop("fps_var", None)
        return d


def evaluate(canary: Health, baseline: Health | None, t: dict) -> tuple[str, list[str]]:
    """Veredicto: «healthy», «unhealthy» o «insufficient» (aún no hay datos para juzgar).

    No basta con que la versión nueva tenga peores números: tiene que ser peor con una confianza
    del 99 %. Así no se revierte una versión buena por la mala suerte de unos pocos jugadores.
    - Errores: se tratan como un proceso de Poisson; se usa el límite INFERIOR de la tasa de la
      versión nueva y se compara con el límite permitido.
    - FPS: diferencia de medias con su error típico (prueba de Welch).
    """
    t = DEFAULT_THRESHOLDS | (t or {})
    if canary.sessions < t["min_sessions"]:
        return "insufficient", [f"Solo {canary.sessions} jugadores en la versión nueva (mínimo {t['min_sessions']})"]
    reasons: list[str] = []
    base_ok = baseline is not None and baseline.sessions >= t["min_sessions"]
    base_rate = baseline.error_rate if base_ok else None
    rate = canary.error_rate or 0.0
    limit = (base_rate or 0.0) * t["max_error_ratio"] + t["max_error_abs"]
    rate_low = max(0.0, canary.errors - Z * math.sqrt(canary.errors)) / canary.sessions
    if rate_low > limit:
        reasons.append(
            f"Errores por jugador {rate:.3f} frente a {base_rate or 0:.3f} en la estable (límite {limit:.3f})"
        )
    if (
        base_ok
        and canary.fps is not None
        and baseline.fps is not None
        and canary.fps_samples >= 5
        and baseline.fps_samples >= 5
    ):
        drop = baseline.fps - canary.fps
        se = math.sqrt(canary.fps_var / canary.fps_samples + baseline.fps_var / baseline.fps_samples)
        if drop - t["max_fps_drop"] > Z * se:
            reasons.append(f"FPS {canary.fps:.1f} frente a {baseline.fps:.1f} en la estable")
    return ("unhealthy", reasons) if reasons else ("healthy", [])


def decide(rollout: Rollout, verdict: str, now: datetime) -> str:
    """Qué hacer con el veredicto: «rollback», «advance», «complete» o «none»."""
    if rollout.status != "running":
        return "none"
    if verdict == "unhealthy":
        return "rollback"
    if verdict == "healthy" and now - rollout.stage_started_at >= timedelta(seconds=rollout.bake_seconds):
        return "complete" if rollout.stage >= len(rollout.stages) - 1 else "advance"
    return "none"


def _minutes(since: datetime, now: datetime) -> list[str]:
    start = max(since, now - MAX_WINDOW).replace(second=0, microsecond=0)
    out, m = [], start
    while m <= now:
        out.append(m.strftime("%Y%m%d%H%M"))
        m += timedelta(minutes=1)
    return out


async def health(client: redis.Redis, game_id: UUID, env: str, version: str, since: datetime) -> Health:
    """Suma la telemetría por versión desde `since` (máx. 30 min)."""
    now = datetime.now(UTC)
    minutes = _minutes(since, now)
    prefix = f"{game_id}:{env}:{version}:"
    async with client.pipeline(transaction=False) as pipe:
        for m in minutes:
            pipe.hgetall(f"gms:tv:{prefix}{m}")
        pipe.pfcount(*[f"gms:tvp:{prefix}{m}" for m in minutes])
        results = await pipe.execute()
    h = Health(version=version, sessions=int(results[-1]))
    perf_n = perf_sum = perf_sq = 0.0
    for counters in results[:-1]:
        get = lambda k, c=counters: float(c.get(k, c.get(k.encode(), 0)) or 0)  # noqa: E731
        h.events += int(get("events"))
        h.errors += int(get("type:error") + get("type:crash"))
        perf_n += get("n:perf")
        perf_sum += get("sum:perf")
        perf_sq += get("sq:perf")
    if perf_n:
        h.fps = perf_sum / perf_n
        h.fps_samples = int(perf_n)
        h.fps_var = max(0.0, perf_sq / perf_n - h.fps**2) * perf_n / max(1.0, perf_n - 1)
    return h


async def apply(session: AsyncSession, rollout: Rollout, action: str, reasons: list[str], actor: UUID | None) -> None:
    """Aplica una acción (automática o manual) y la deja en la crónica."""
    now = datetime.now(UTC)
    environment = await session.get(Environment, rollout.environment_id)
    build = await session.get(Build, rollout.build_id)
    data = {
        "game_id": str(rollout.game_id),
        "env": environment.name,
        "platform": rollout.platform,
        "version": telemetry_version(build),
        "reasons": reasons,
    }
    if action == "advance":
        rollout.stage += 1
        rollout.percent = rollout.stages[rollout.stage]
        rollout.stage_started_at = now
        audit_action = "deploy.advanced"
    elif action == "complete":
        rollout.status, rollout.percent, rollout.finished_at = "completed", 100, now
        await _set_release(session, rollout)
        audit_action = "deploy.completed"
    elif action == "rollback":
        rollout.status, rollout.percent, rollout.finished_at = "rolled_back", 0, now
        rollout.reason = ("; ".join(reasons) or "Revertido manualmente")[:300]
        audit_action = "deploy.rolled_back"
    elif action == "pause":
        rollout.status = "paused"
        audit_action = "deploy.paused"
    elif action == "resume":
        rollout.status, rollout.stage_started_at = "running", now
        audit_action = "deploy.resumed"
    else:
        raise ValueError(action)
    data["percent"] = rollout.percent
    data["automatic"] = actor is None
    await session.flush()
    await audit.record(
        session,
        studio_id=rollout.studio_id,
        actor_id=actor,
        action=audit_action,
        resource_type="rollout",
        resource_id=rollout.id,
        data=data,
    )


async def _set_release(session: AsyncSession, rollout: Rollout) -> None:
    release = await session.get(Release, (rollout.environment_id, rollout.platform))
    if release is None:
        session.add(
            Release(
                environment_id=rollout.environment_id,
                platform=rollout.platform,
                studio_id=rollout.studio_id,
                game_id=rollout.game_id,
                build_id=rollout.build_id,
            )
        )
    else:
        release.build_id = rollout.build_id
        release.updated_at = datetime.now(UTC)


async def check(session: AsyncSession, client: redis.Redis, rollout: Rollout) -> RolloutCheck:
    """Una comprobación de salud de un lanzamiento en curso (y la acción que toque)."""
    environment = await session.get(Environment, rollout.environment_id)
    canary_build = await session.get(Build, rollout.build_id)
    baseline_build = await session.get(Build, rollout.baseline_build_id) if rollout.baseline_build_id else None
    since = rollout.stage_started_at
    canary = await health(client, rollout.game_id, environment.name, telemetry_version(canary_build), since)
    baseline = (
        await health(client, rollout.game_id, environment.name, telemetry_version(baseline_build), since)
        if baseline_build
        else None
    )
    verdict, reasons = evaluate(canary, baseline, rollout.thresholds)
    action = decide(rollout, verdict, datetime.now(UTC))
    entry = RolloutCheck(
        studio_id=rollout.studio_id,
        rollout_id=rollout.id,
        stage=rollout.stage,
        percent=rollout.percent,
        canary=canary.as_dict(),
        baseline=baseline.as_dict() if baseline else {},
        verdict=verdict,
        action=action,
        reasons=reasons,
    )
    session.add(entry)
    if action != "none":
        await apply(session, rollout, action, reasons, actor=None)
    return entry


async def tick(maker: async_sessionmaker[AsyncSession], client: redis.Redis) -> int:
    """Revisa todos los lanzamientos en curso de todos los estudios. Devuelve cuántas acciones tomó."""
    actions = 0
    async with maker() as session, session.begin():
        # Un solo controlador a la vez aunque haya varios procesos de la API
        locked = await session.scalar(text("SELECT pg_try_advisory_xact_lock(hashtext('gms-rollouts'))"))
        if not locked:
            return 0
        rollouts = list(await session.scalars(select(Rollout).where(Rollout.status == "running")))
        for rollout in rollouts:
            # Un tramo raíz por revisión: en Jaeger se ve cada decisión del controlador con sus consultas
            with tracing.tracer.start_as_current_span(
                "despliegues.revisar",
                attributes={
                    "gms.studio_id": str(rollout.studio_id),
                    "gms.rollout_id": str(rollout.id),
                    "gms.rollout.percent": rollout.percent,
                },
            ) as span:
                await session.execute(
                    text("SELECT set_config('app.studio_id', :s, true)"), {"s": str(rollout.studio_id)}
                )
                entry = await check(session, client, rollout)
                span.set_attribute("gms.rollout.verdict", entry.verdict)
                span.set_attribute("gms.rollout.action", entry.action)
            actions += entry.action != "none"
    return actions
