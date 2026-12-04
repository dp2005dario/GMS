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

from app.models import ASSET_KINDS, PLATFORMS, Asset, AssetBudget, AssetVariant, AssetVersion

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
    "weapon": {
        "steam": (15_000, 20_000, 4, 24 * MB, 2048, 16, 8 * MB),
        "playstation": (15_000, 20_000, 4, 24 * MB, 2048, 16, 8 * MB),
        "switch": (3_000, 4_000, 2, 4 * MB, 512, 8, 3 * MB // 2),
        "web": (5_000, 6_000, 2, 8 * MB, 1024, 8, 3 * MB // 2),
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


def evaluate(stats: dict, budget: dict) -> dict:
    """Semáforo de una ficha técnica frente a un presupuesto, con el motivo de cada métrica que no está en verde."""
    status = "green"
    reasons = []
    for metric, limit_name, label, unit in METRICS:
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


def platform_status(stats: dict, budgets: dict[str, dict], variants: dict[str, dict]) -> dict:
    """Estado por plataforma de una versión: el del original y, si hay variante optimizada, el final."""
    result = {}
    for platform in PLATFORMS:
        budget = budgets[platform]
        original = evaluate(stats, budget)
        entry = {"status": original["status"], "original": original["status"], "reasons": original["reasons"]}
        if platform in variants and original["status"] == "red":
            optimized = evaluate(variants[platform], budget)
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
    asset.platform_status = platform_status(version.stats, budgets[asset.kind], variants)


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
    kind_es = {"character": "personaje", "prop": "objeto", "environment": "escenario", "vehicle": "vehículo"}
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
