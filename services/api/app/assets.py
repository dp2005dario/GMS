"""Museo de assets: presupuestos por plataforma, semáforos, diferencias entre versiones y búsqueda.

Presupuestos de serie (por tipo de asset × plataforma). Criterios:
- **Switch**, la más estricta: GPU móvil (Tegra X1), 4 GB de RAM compartidos y cartuchos caros.
- **Web**, estricta por la descarga: cada MB es espera antes de jugar; memoria parecida a un portátil modesto.
  Un objeto o arma web admite 8 MB de texturas: un atlas de 1024 px sin comprimir (5,3 MB con mipmaps, lo normal
  en packs como KayKit) queda en verde.
- **Steam / PlayStation**, holgadas: GPU de sobremesa o consola actual.
Un estudio puede cambiar cualquier celda (`asset_budgets` guarda solo las que difieren de estas).

Semáforo por métrica: 🔴 si se pasa del límite, 🟡 desde el 80 %, 🟢 por debajo. La plataforma toma el peor.
El lado máximo de textura es un tope (🟢 o 🔴): una textura justo de 1024 px en Switch es lo esperado.
Si el original está en rojo y el worker generó una variante optimizada, cuenta el estado de la variante.
"""

from collections.abc import Iterable
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ASSET_KINDS, MODEL_KINDS, PLATFORMS, Asset, AssetBudget, AssetVariant, AssetVersion

MB = 1024 * 1024
AMBER_FROM = 0.8

# (triángulos, vértices, materiales, memoria de texturas, lado máximo de textura, huesos, tamaño del archivo)
_DEFAULTS: dict[str, dict[str, tuple[int, int, int, int, int, int, int]]] = {
    "character": {
        "steam": (100_000, 120_000, 8, 96 * MB, 4096, 256, 50 * MB),
        "playstation": (100_000, 120_000, 8, 96 * MB, 4096, 256, 50 * MB),
        "switch": (20_000, 20_000, 3, 12 * MB, 1024, 64, 8 * MB),
        "web": (30_000, 35_000, 4, 24 * MB, 2048, 100, 5 * MB),
    },
    "prop": {
        "steam": (20_000, 25_000, 4, 32 * MB, 2048, 32, 10 * MB),
        "playstation": (20_000, 25_000, 4, 32 * MB, 2048, 32, 10 * MB),
        "switch": (4_000, 5_000, 2, 4 * MB, 512, 16, 2 * MB),
        "web": (6_000, 8_000, 2, 8 * MB, 1024, 16, 3 * MB // 2),
    },
    "environment": {
        "steam": (400_000, 500_000, 32, 256 * MB, 4096, 64, 150 * MB),
        "playstation": (400_000, 500_000, 32, 256 * MB, 4096, 64, 150 * MB),
        "switch": (80_000, 100_000, 12, 48 * MB, 2048, 32, 40 * MB),
        "web": (100_000, 120_000, 12, 48 * MB, 2048, 32, 20 * MB),
    },
    "vehicle": {
        "steam": (150_000, 180_000, 16, 96 * MB, 4096, 64, 60 * MB),
        "playstation": (150_000, 180_000, 16, 96 * MB, 4096, 64, 60 * MB),
        "switch": (30_000, 35_000, 6, 16 * MB, 1024, 32, 10 * MB),
        "web": (40_000, 50_000, 6, 24 * MB, 2048, 32, 8 * MB),
    },
    # Un arma de primer plano en PC y consola admite texturas 4K (la espada del héroe se ve a pantalla completa)
    "weapon": {
        "steam": (15_000, 20_000, 4, 128 * MB, 4096, 16, 48 * MB),
        "playstation": (15_000, 20_000, 4, 128 * MB, 4096, 16, 48 * MB),
        "switch": (3_000, 4_000, 2, 4 * MB, 512, 8, 3 * MB // 2),
        "web": (5_000, 6_000, 2, 8 * MB, 1024, 8, 3 * MB // 2),
    },
    # Las animaciones llevan su esqueleto (y la malla para verlas): lo que cuenta son los huesos y el tamaño
    "animation": {
        "steam": (100_000, 120_000, 8, 96 * MB, 4096, 256, 30 * MB),
        "playstation": (100_000, 120_000, 8, 96 * MB, 4096, 256, 30 * MB),
        "switch": (20_000, 20_000, 3, 12 * MB, 1024, 64, 6 * MB),
        "web": (30_000, 35_000, 4, 24 * MB, 2048, 100, 4 * MB),
    },
    # Imágenes sueltas: memoria de GPU, lado máximo y tamaño del archivo (sin geometría: esos límites no cuentan)
    "texture": {
        "steam": (1, 1, 1, 96 * MB, 4096, 0, 32 * MB),
        "playstation": (1, 1, 1, 96 * MB, 4096, 0, 32 * MB),
        "switch": (1, 1, 1, 8 * MB, 1024, 0, 4 * MB),
        "web": (1, 1, 1, 16 * MB, 2048, 0, 4 * MB),
    },
    "ui": {
        "steam": (1, 1, 1, 16 * MB, 2048, 0, 4 * MB),
        "playstation": (1, 1, 1, 16 * MB, 2048, 0, 4 * MB),
        "switch": (1, 1, 1, 4 * MB, 1024, 0, 1 * MB),
        "web": (1, 1, 1, 4 * MB, 1024, 0, 1 * MB // 2),
    },
    # Audio: solo el tamaño del archivo (y, en la revisión automática, frecuencia y saturación)
    "audio": {
        "steam": (1, 1, 1, 1, 16, 0, 20 * MB),
        "playstation": (1, 1, 1, 1, 16, 0, 20 * MB),
        "switch": (1, 1, 1, 1, 16, 0, 4 * MB),
        "web": (1, 1, 1, 1, 16, 0, 2 * MB),
    },
}

LIMITS = (
    "max_triangles",
    "max_vertices",
    "max_materials",
    "max_texture_memory",
    "max_texture_size",
    "max_bones",
    "max_file_bytes",
)
# Métrica de la ficha técnica → límite, con su nombre para personas y su unidad
METRICS = (
    ("triangles", "max_triangles", "Triángulos", "n"),
    ("vertices", "max_vertices", "Vértices", "n"),
    ("materials", "max_materials", "Materiales", "n"),
    ("texture_memory", "max_texture_memory", "Memoria de texturas", "bytes"),
    ("max_texture_size", "max_texture_size", "Textura más grande", "px"),
    ("bones", "max_bones", "Huesos", "n"),
    ("file_bytes", "max_file_bytes", "Tamaño del archivo", "bytes"),
)
STATUS_ORDER = {"green": 0, "amber": 1, "red": 2}
CAPS = {"max_texture_size"}
# Qué métricas cuentan en cada tipo (una textura no tiene triángulos; un audio, ni texturas)
_IMAGE_METRICS = ("texture_memory", "max_texture_size", "file_bytes")
KIND_METRICS: dict[str, tuple[str, ...]] = {
    "texture": _IMAGE_METRICS,
    "ui": _IMAGE_METRICS,
    "audio": ("file_bytes",),
}


def default_budget(kind: str, platform: str) -> dict[str, int]:
    return dict(zip(LIMITS, _DEFAULTS[kind][platform], strict=True))


async def budgets_for(session: AsyncSession, studio_id: UUID) -> dict[str, dict[str, dict]]:
    """Presupuestos efectivos del estudio: los de serie con los cambios del estudio encima."""
    result = {kind: {p: {**default_budget(kind, p), "custom": False} for p in PLATFORMS} for kind in ASSET_KINDS}
    for row in await session.scalars(select(AssetBudget).where(AssetBudget.studio_id == studio_id)):
        result[row.kind][row.platform] = {limit: getattr(row, limit) for limit in LIMITS} | {"custom": True}
    return result


def limits_only(budget: dict) -> dict[str, int]:
    return {limit: int(budget[limit]) for limit in LIMITS}


def format_value(value: float, unit: str) -> str:
    if unit == "bytes":
        if value >= MB:
            return f"{value / MB:.1f} MB".replace(".", ",")
        return f"{value / 1024:.0f} KB"
    if unit == "px":
        return f"{int(value)} px"
    # Separador de miles español (punto) desde 5 cifras
    return f"{int(value):,}".replace(",", ".") if value >= 10_000 else str(int(value))


def evaluate(stats: dict, budget: dict, kind: str | None = None) -> dict:
    """Semáforo de una ficha técnica frente a un presupuesto, con el motivo de cada métrica que no está en verde."""
    status = "green"
    reasons = []
    only = KIND_METRICS.get(kind or "")
    for metric, limit_name, label, unit in METRICS:
        if only is not None and metric not in only:
            continue
        value = stats.get(metric) or 0
        limit = budget[limit_name]
        ratio = value / limit if limit else (0 if value == 0 else float("inf"))
        # El lado máximo de textura es un tope, no un presupuesto que se gasta: estar justo en él es lo normal
        amber = ratio >= AMBER_FROM and metric not in CAPS
        metric_status = "red" if value > limit else "amber" if amber else "green"
        if metric_status != "green":
            reasons.append(
                {
                    "metric": metric,
                    "status": metric_status,
                    "value": value,
                    "limit": limit,
                    "percent": round(ratio * 100) if ratio != float("inf") else None,
                    "message": f"{label}: {format_value(value, unit)} de {format_value(limit, unit)}",
                }
            )
        if STATUS_ORDER[metric_status] > STATUS_ORDER[status]:
            status = metric_status
    reasons.sort(key=lambda r: -STATUS_ORDER[r["status"]])
    return {"status": status, "reasons": reasons}


def platform_status(stats: dict, budgets: dict[str, dict], variants: dict[str, dict], kind: str | None = None) -> dict:
    """Estado por plataforma de una versión: el del original y, si hay variante optimizada, el final."""
    result = {}
    for platform in PLATFORMS:
        budget = budgets[platform]
        original = evaluate(stats, budget, kind)
        entry = {"status": original["status"], "original": original["status"], "reasons": original["reasons"]}
        if platform in variants and original["status"] == "red":
            optimized = evaluate(variants[platform], budget, kind)
            entry |= {
                "status": optimized["status"],
                "optimized": optimized["status"],
                "reasons": optimized["reasons"],
                "original_reasons": original["reasons"],
            }
        result[platform] = entry
    return result


async def refresh_platform_status(session: AsyncSession, asset: Asset, budgets: dict | None = None) -> None:
    """Recalcula los semáforos de la versión actual (al procesarse o al cambiar los presupuestos)."""
    budgets = budgets or await budgets_for(session, asset.studio_id)
    version = await session.scalar(
        select(AssetVersion).where(AssetVersion.asset_id == asset.id, AssetVersion.number == asset.current_version)
    )
    if version is None or not version.stats:
        asset.platform_status = {}
        return
    variants = {
        v.platform: v.stats
        for v in await session.scalars(select(AssetVariant).where(AssetVariant.version_id == version.id))
    }
    asset.platform_status = platform_status(version.stats, budgets[asset.kind], variants, asset.kind)


def _pct(before: float, after: float) -> str:
    change = (after - before) / before * 100 if before else 0
    sign = "+" if change > 0 else "−"
    return f"{sign}{abs(change):.0f} %"


def diff_stats(before: dict | None, after: dict) -> list[dict]:
    """Qué cambia de una versión a la siguiente, en frases cortas («+12 % triángulos», «texturas 4096 → 2048 px»)."""
    if not before:
        return []
    changes = []
    for metric, label in (("triangles", "triángulos"), ("vertices", "vértices"), ("file_bytes", "tamaño")):
        b, a = before.get(metric) or 0, after.get(metric) or 0
        if b and a and abs(a - b) / b >= 0.01:
            changes.append({"metric": metric, "before": b, "after": a, "text": f"{_pct(b, a)} {label}"})
    b, a = before.get("max_texture_size") or 0, after.get("max_texture_size") or 0
    if b != a:
        changes.append({"metric": "max_texture_size", "before": b, "after": a, "text": f"texturas {b} → {a} px"})
    for metric, singular, plural in (("materials", "material", "materiales"), ("bones", "hueso", "huesos")):
        b, a = before.get(metric) or 0, after.get(metric) or 0
        if b != a:
            delta = a - b
            noun = singular if abs(delta) == 1 else plural
            changes.append(
                {"metric": metric, "before": b, "after": a, "text": f"{'+' if delta > 0 else '−'}{abs(delta)} {noun}"}
            )
    names_before = {anim["name"] for anim in before.get("animations") or []}
    names_after = {anim["name"] for anim in after.get("animations") or []}
    if added := sorted(names_after - names_before):
        changes.append({"metric": "animations", "added": added, "text": f"animaciones nuevas: {', '.join(added)}"})
    if removed := sorted(names_before - names_after):
        changes.append(
            {"metric": "animations", "removed": removed, "text": f"animaciones quitadas: {', '.join(removed)}"}
        )
    bbox_b, bbox_a = before.get("bbox"), after.get("bbox")
    if bbox_b and bbox_a:
        hb, ha = bbox_b["size"][1], bbox_a["size"][1]
        if hb and abs(ha - hb) / hb >= 0.02:
            changes.append({"metric": "height", "before": hb, "after": ha, "text": f"{_pct(hb, ha)} altura"})
    return changes


def search_text(name: str, kind: str, tags: Iterable[str], description: str | None) -> str:
    """Lo que se convierte en embedding de texto del asset (nombre, tipo, etiquetas y descripción)."""
    kind_es = {
        "character": "personaje",
        "prop": "objeto",
        "environment": "escenario",
        "vehicle": "vehículo",
        "texture": "textura",
        "animation": "animación",
        "audio": "sonido",
        "ui": "icono de interfaz",
    }
    parts = [name, kind_es.get(kind, "arma"), *tags]
    if description:
        parts.append(description)
    return ". ".join(p for p in parts if p)[:500]


# Búsqueda: peso de las palabras que coinciden (todas = +0,15, la mitad de lo que separa un acierto visual
# claro de uno malo) y el texto del asset en minúsculas y sin tildes, igual que las palabras de la frase.
WORD_WEIGHT = 0.15
_ACCENTS = str.maketrans("áéíóúüàèìòùñ", "aeiouuaeioun")
NORMALIZED_SQL = (
    "translate(lower(a.name || ' ' || coalesce(a.description, '') || ' ' || array_to_string(a.tags, ' ')),"
    " 'áéíóúüàèìòùñ', 'aeiouuaeioun')"
)
STOPWORDS = frozenset(
    "un una unos unas el la los las lo de del al con sin por para en y o que se su sus muy mas the a an of with".split()
)


def query_words(query: str) -> list[str]:
    """Palabras de una frase de búsqueda que merece la pena buscar en el nombre y las etiquetas.

    En minúsculas y sin tildes, sin palabras vacías y sin la «s» del plural («cofres» encuentra «cofre»).
    """
    words = []
    for raw in query.lower().translate(_ACCENTS).replace(",", " ").replace(".", " ").split():
        word = raw.strip("«»\"'¿?¡!()")
        if len(word) < 3 or word in STOPWORDS:
            continue
        if len(word) > 4 and word.endswith("s"):
            word = word[:-1]
        if word not in words:
            words.append(word)
    return words[:12]


def vector_literal(vector: Iterable[float]) -> str:
    """Formato de texto de pgvector: «[0.1,0.2,…]» (se pasa con CAST(:v AS vector))."""
    return "[" + ",".join(f"{v:.6f}" for v in vector) + "]"


# ---------- Objetivos medibles («la hoja +20 %») ----------

GOAL_AXES = {"width": 0, "height": 1, "depth": 2}  # glTF: y arriba
GOAL_TOLERANCE = 0.005  # medio punto: «+19,6 %» cumple un «+20 %» (redondeo de la exportación)


def part_size(stats: dict | None, part: str | None) -> list[float] | None:
    """Tamaño (x, y, z) de una parte con nombre (nodo del glTF) o, sin parte, del modelo entero."""
    if not stats:
        return None
    if not part:
        return (stats.get("bbox") or {}).get("size")
    wanted = part.strip().lower()
    for item in stats.get("parts") or []:
        if item.get("name", "").strip().lower() == wanted:
            return item.get("size")
    return None


def measure(size: list[float] | None, metric: str) -> float | None:
    if not size:
        return None
    return max(size) if metric == "length" else size[GOAL_AXES[metric]]


def check_goal(goal: dict, before: dict | None, after: dict | None) -> dict:
    """Compara una parte entre dos versiones: cuánto cambió de verdad frente a lo que se pidió."""
    b = measure(part_size(before, goal.get("part")), goal.get("metric", "length"))
    a = measure(part_size(after, goal.get("part")), goal.get("metric", "length"))
    requested = float(goal["change"])
    if not b or a is None:
        return {"measured": None, "met": None, "before": b, "after": a}
    change = a / b - 1
    met = change >= requested - GOAL_TOLERANCE if requested > 0 else change <= requested + GOAL_TOLERANCE
    return {"measured": round(change, 4), "met": met, "before": round(b, 4), "after": round(a, 4)}


def goals_for(reviews: list[dict], versions: dict[int, dict]) -> list[dict]:
    """Cada objetivo pedido en una revisión, medido contra la primera versión procesada posterior.

    `reviews`: [{id, version_number, goal, body, author_name}] · `versions`: {número: ficha técnica} (solo las
    procesadas). Si aún no hay versión nueva, el objetivo queda pendiente (`met` = None)."""
    out = []
    for review in reviews:
        goal = review.get("goal")
        if not goal:
            continue
        before_n = review["version_number"]
        later = sorted(n for n in versions if n > before_n)
        after_n = later[0] if later else None
        result = check_goal(goal, versions.get(before_n), versions.get(after_n) if after_n else None)
        out.append(
            {
                "review_id": str(review["id"]),
                "part": goal.get("part"),
                "metric": goal.get("metric", "length"),
                "requested": goal["change"],
                "from_version": before_n,
                "to_version": after_n,
                "body": review.get("body"),
                "author_name": review.get("author_name"),
            }
            | result
        )
    return out


# ---------- Prioridad por bloqueos («desbloquea a 3 personas») ----------


def blocked_by_graph(edges: Iterable[tuple]) -> dict:
    """{asset: {assets a los que bloquea}} a partir de las filas (asset_id, blocks_id)."""
    graph: dict = {}
    for a, b in edges:
        graph.setdefault(a, set()).add(b)
    return graph


def downstream(asset_id, graph: dict) -> set:
    """Todo lo que espera a este asset, directa o indirectamente (sin ciclos infinitos)."""
    seen: set = set()
    pending = list(graph.get(asset_id, ()))
    while pending:
        current = pending.pop()
        if current in seen or current == asset_id:
            continue
        seen.add(current)
        pending.extend(graph.get(current, ()))
    return seen


def responsible(asset: dict) -> str | None:
    """Quién lleva la fase actual del asset (o, si nadie, su responsable general)."""
    owners = asset.get("stage_owners") or {}
    who = owners.get(str(asset.get("stage", 0))) or asset.get("owner_id")
    return str(who) if who else None


def unblocks(asset_id, graph: dict, assets: dict) -> int:
    """Personas distintas que esperan a este asset: los responsables de lo que bloquea, terminado o no excluido."""
    own = responsible(assets[asset_id]) if asset_id in assets else None
    people = set()
    for other in downstream(asset_id, graph):
        item = assets.get(other)
        if not item or item.get("review_status") in ("approved", "in_game"):
            continue
        who = responsible(item)
        if who and who != own:
            people.add(who)
    return len(people)


# ---------- Conjuntos ----------


def set_totals(members: list[dict], limits: dict, budgets: dict) -> dict:
    """Triángulos del conjunto en cada plataforma (con la variante optimizada si la hay) frente a su límite.

    `members`: [{kind, stats, variants: {plataforma: ficha}}] · `limits`: los del conjunto ({"switch": 45000}); si
    falta una plataforma, la suma de los presupuestos de cada pieza."""
    out = {}
    for platform in PLATFORMS:
        total = 0
        default_limit = 0
        for m in members:
            stats = (m.get("variants") or {}).get(platform) or m.get("stats") or {}
            total += stats.get("triangles") or 0
            default_limit += budgets[m["kind"]][platform]["max_triangles"] if m["kind"] in budgets else 0
        limit = int(limits.get(platform) or default_limit)
        status = "red" if total > limit else "amber" if limit and total / limit >= AMBER_FROM else "green"
        out[platform] = {"triangles": total, "limit": limit, "status": status}
    return out


# ---------- Cadena de entrega ----------

# Fase en la que entra un asset nuevo según su tipo, si el estudio tiene una fase con ese nombre
INITIAL_STAGE = {**{k: "Modelado" for k in MODEL_KINDS}, "texture": "Texturas", "animation": "Animación"}


def initial_stage(kind: str, stages: list[str]) -> int:
    """Un modelo que se sube ya pasó el concepto: entra en «Modelado» (si el estudio la tiene); si no, en la primera."""
    wanted = INITIAL_STAGE.get(kind)
    lower = [s.lower() for s in stages]
    return lower.index(wanted.lower()) if wanted and wanted.lower() in lower else 0
