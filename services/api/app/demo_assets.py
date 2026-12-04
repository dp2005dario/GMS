"""Museo de assets del estudio de demo: modelos reales, con sus créditos, que se procesan de verdad.

Los archivos salen de `apps/web/public/assets` (montado en la API como `DEMO_ASSETS_DIR`):
- KayKit (Kay Lousberg, CC0): héroe, esqueletos, armas y la mazmorra de Cripta Cronos.
- Kenney Car Kit (CC0): los coches de Circuito Cronos. Sus texturas van en un archivo aparte
  (`Textures/colormap.png`): aquí se incrustan en el GLB, como haría un artista antes de subirlo.
- Capitán de los Tercios (Meshy, CC BY 4.0): v1 sin esqueleto → v2 con esqueleto y animaciones, el MISMO asset.
- MAD A14 (carmodifier, CC BY-NC 4.0) y Thornwarden (Atahan Danaci, CC BY 4.0): los modelos pesados. No están
  en git (`scripts/assets-demo.sh` los descarga); si faltan, la demo sigue sin ellos.

La siembra solo deja los originales y las versiones en cola: el worker de IA los procesa con el motor real
(ficha, miniatura, optimización por plataforma, CLIP), así que tras restablecer la demo el museo se va llenando
en uno o dos minutos. Las revisiones, el estado de cada asset y un duplicado a propósito vienen preparados.
"""

import hashlib
import json
import logging
import struct
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from pathlib import Path
from uuid import UUID

import anyio
from sqlalchemy.ext.asyncio import AsyncSession

from app import audit
from app.config import settings
from app.ids import uuid7
from app.models import Asset, AssetReview, AssetVersion, User

log = logging.getLogger("gms.demo.assets")

KAYKIT_DUNGEON = (
    "CC0",
    "Kay Lousberg (KayKit · Dungeon Remastered)",
    "https://kaylousberg.itch.io/kaykit-dungeon-remastered",
)
KAYKIT_SKELETONS = ("CC0", "Kay Lousberg (KayKit · Skeletons)", "https://kaylousberg.itch.io/kaykit-skeletons")
KAYKIT_ADVENTURERS = ("CC0", "Kay Lousberg (KayKit · Adventurers)", "https://kaylousberg.itch.io/kaykit-adventurers")
KENNEY_CARS = ("CC0", "Kenney (Car Kit)", "https://kenney.nl/assets/car-kit")
MESHY = ("CC BY 4.0", "Generado con Meshy para GMS", "https://www.meshy.ai")
MAD_A14 = (
    "CC BY-NC 4.0",
    "carmodifier · diseño de Mohammad Ali Derogar",
    "https://sketchfab.com/3d-models/car-concept-mad-a14-e64f22cef9604f8e9193cd78b07ee87f",
)
THORNWARDEN = (
    "CC BY 4.0",
    "6 · Atahan Danaci",
    "https://sketchfab.com/3d-models/thornwarden-the-armored-grove-63be3d4c4d104bdf8fc45462cce8d2ce",
)


@dataclass(frozen=True)
class Review:
    """Un paso del historial de revisión. `version`: a qué versión se refiere."""

    by: str
    version: int
    to_status: str | None = None
    body: str | None = None
    anchor: dict | None = None


@dataclass(frozen=True)
class DemoAsset:
    slug: str
    name: str
    kind: str
    files: tuple[str, ...]  # una por versión, relativas a DEMO_ASSETS_DIR
    credits: tuple[str, str, str]
    game: str | None = None
    tags: tuple[str, ...] = ()
    description: str | None = None
    # Rafa (arte, en plantilla) sube casi todo; Sara (pase de freelance) los personajes animados de la cripta
    uploader: str = "rafa@demo.gms"
    notes: tuple[str | None, ...] = ()
    reviews: tuple[Review, ...] = ()
    # Duplicado a propósito: mismo modelo con el JSON retocado (otro sha256, mismo aspecto)
    retouched: bool = False
    big: bool = field(default=False)


def _cam(position, target=(0, 1, 0), **extra) -> dict:
    return {"camera": {"position": list(position), "target": list(target)}} | extra


def _dungeon(file: str, slug: str, name: str, kind: str, tags: tuple[str, ...], **kw) -> DemoAsset:
    credits = (
        KAYKIT_SKELETONS if file.startswith("Skeleton") else KAYKIT_ADVENTURERS if file == "Knight" else KAYKIT_DUNGEON
    )
    if credits is not KAYKIT_DUNGEON:
        kw.setdefault("uploader", "sara@demo.gms")
    return DemoAsset(slug, name, kind, (f"dungeon/{file}.glb",), credits, "cripta-cronos", tags, **kw)


def _car(file: str, slug: str, name: str, tags: tuple[str, ...], **kw) -> DemoAsset:
    return DemoAsset(slug, name, "vehicle", (f"cars/{file}.glb",), KENNEY_CARS, "circuito-cronos", tags, **kw)


APPROVED = (Review("sara@demo.gms", 1, "review"), Review("lucia@demo.gms", 1, "approved"))
IN_REVIEW = (Review("sara@demo.gms", 1, "review"),)

CATALOG: tuple[DemoAsset, ...] = (
    # --- Cripta Cronos: personajes ---
    _dungeon(
        "Knight",
        "caballero",
        "Caballero",
        "character",
        ("héroe", "jugador", "armadura", "espada"),
        description="El héroe de Cripta Cronos. Con esqueleto y 10 animaciones.",
        reviews=(*APPROVED[:1], Review("lucia@demo.gms", 1, "approved", "Perfecto para todas las plataformas.")),
    ),
    _dungeon(
        "Skeleton_Warrior",
        "esqueleto-guerrero",
        "Esqueleto guerrero",
        "character",
        ("enemigo", "no muerto"),
        reviews=APPROVED,
    ),
    _dungeon(
        "Skeleton_Mage",
        "esqueleto-mago",
        "Esqueleto mago",
        "character",
        ("enemigo", "no muerto", "magia"),
        reviews=(
            Review("sara@demo.gms", 1, "review"),
            Review(
                "lucia@demo.gms",
                1,
                "changes_requested",
                "La capucha tapa los ojos desde la cámara del juego: súbela un poco o dale brillo a los ojos.",
                _cam((0, 1.4, 2.2), (0, 1.25, 0)),
            ),
        ),
    ),
    _dungeon(
        "Skeleton_Minion",
        "esqueleto-esbirro",
        "Esqueleto esbirro",
        "character",
        ("enemigo", "no muerto"),
        reviews=APPROVED,
    ),
    _dungeon(
        "Skeleton_Rogue",
        "esqueleto-picaro",
        "Esqueleto pícaro",
        "character",
        ("enemigo", "no muerto"),
        reviews=IN_REVIEW,
    ),
    # --- Cripta Cronos: armas ---
    _dungeon(
        "Skeleton_Axe", "hacha-de-esqueleto", "Hacha de esqueleto", "weapon", ("hacha", "oxidada"), reviews=APPROVED
    ),
    _dungeon(
        "Skeleton_Blade", "hoja-de-esqueleto", "Hoja de esqueleto", "weapon", ("espada", "oxidada"), reviews=APPROVED
    ),
    _dungeon("Skeleton_Staff", "baston-de-esqueleto", "Bastón de esqueleto", "weapon", ("bastón", "magia")),
    _dungeon("Skeleton_Shield_Small_A", "escudo-pequeno", "Escudo pequeño", "weapon", ("escudo", "madera")),
    _dungeon(
        "sword_shield",
        "espada-y-escudo",
        "Espada y escudo",
        "weapon",
        ("espada", "escudo", "decoración"),
        reviews=APPROVED,
    ),
    # --- Cripta Cronos: escenario ---
    _dungeon("wall", "muro", "Muro", "environment", ("piedra", "muro"), reviews=APPROVED),
    _dungeon("wall_arched", "muro-con-arco", "Muro con arco", "environment", ("piedra", "arco"), reviews=APPROVED),
    _dungeon("wall_corner", "esquina-de-muro", "Esquina de muro", "environment", ("piedra", "muro"), reviews=APPROVED),
    _dungeon("wall_cracked", "muro-agrietado", "Muro agrietado", "environment", ("piedra", "ruina")),
    _dungeon(
        "wall_doorway", "muro-con-puerta", "Muro con puerta", "environment", ("piedra", "puerta"), reviews=APPROVED
    ),
    _dungeon("floor_tile_large", "losa-grande", "Losa grande", "environment", ("suelo", "piedra"), reviews=APPROVED),
    _dungeon("floor_tile_large_rocks", "losa-con-piedras", "Losa con piedras", "environment", ("suelo", "piedra")),
    _dungeon("floor_tile_big_grate", "suelo-con-rejilla", "Suelo con rejilla", "environment", ("suelo", "rejilla")),
    _dungeon(
        "floor_tile_big_spikes",
        "suelo-de-pinchos",
        "Suelo de pinchos",
        "environment",
        ("trampa", "pinchos"),
        reviews=IN_REVIEW,
    ),
    _dungeon("column", "columna", "Columna", "environment", ("piedra",), reviews=APPROVED),
    _dungeon(
        "pillar_decorated", "pilar-decorado", "Pilar decorado", "environment", ("piedra", "pilar"), reviews=APPROVED
    ),
    # --- Cripta Cronos: objetos ---
    _dungeon(
        "chest_gold",
        "cofre-del-tesoro",
        "Cofre del tesoro",
        "prop",
        ("cofre", "tesoro", "oro"),
        description="Cofre dorado lleno de monedas: la recompensa al vencer al jefe.",
        reviews=APPROVED,
    ),
    _dungeon(
        "coin_stack_large",
        "monton-de-monedas",
        "Montón de monedas",
        "prop",
        ("oro", "monedas", "tesoro"),
        reviews=APPROVED,
    ),
    _dungeon("barrel_large", "barril-grande", "Barril grande", "prop", ("barril", "madera"), reviews=APPROVED),
    _dungeon("barrel_small_stack", "barriles-apilados", "Barriles apilados", "prop", ("barril", "madera")),
    _dungeon("keg_decorated", "tonel-decorado", "Tonel decorado", "prop", ("tonel", "barril", "madera")),
    _dungeon("box_stacked", "cajas-apiladas", "Cajas apiladas", "prop", ("caja", "madera"), reviews=APPROVED),
    _dungeon("crates_stacked", "cajones-apilados", "Cajones apilados", "prop", ("caja", "madera")),
    _dungeon("candle_triple", "candelabro", "Candelabro", "prop", ("vela", "luz"), reviews=APPROVED),
    _dungeon("torch_lit", "antorcha", "Antorcha encendida", "prop", ("fuego", "luz"), reviews=IN_REVIEW),
    _dungeon("torch_mounted", "antorcha-de-pared", "Antorcha de pared", "prop", ("fuego", "luz", "muro")),
    _dungeon(
        "banner_patternA_red",
        "estandarte-rojo",
        "Estandarte rojo",
        "prop",
        ("tela", "rojo", "estandarte"),
        reviews=APPROVED,
    ),
    _dungeon("banner_shield_red", "estandarte-con-escudo", "Estandarte con escudo", "prop", ("tela", "rojo", "escudo")),
    _dungeon("rubble_large", "escombros", "Escombros", "prop", ("piedra", "ruina")),
    # --- Circuito Cronos: coches ---
    _car("race", "coche-de-carreras", "Coche de carreras", ("carreras", "rival"), reviews=APPROVED),
    _car("race-future", "bolido-futurista", "Bólido futurista", ("carreras", "futurista"), reviews=APPROVED),
    _car("hatchback-sports", "compacto-deportivo", "Compacto deportivo", ("deportivo", "tráfico")),
    _car("sedan-sports", "berlina-deportiva", "Berlina deportiva", ("deportivo", "tráfico"), reviews=IN_REVIEW),
    _car("police", "coche-de-policia", "Coche de policía", ("policía", "sirena", "tráfico"), reviews=APPROVED),
    _car("taxi", "taxi", "Taxi", ("taxi", "amarillo", "tráfico")),
    # --- Duplicado a propósito (otro sha256, mismo aspecto): el museo lo detecta con CLIP ---
    DemoAsset(
        "barril-de-roble",
        "Barril de roble",
        "prop",
        ("dungeon/barrel_large.glb",),
        KAYKIT_DUNGEON,
        "cripta-cronos",
        ("barril", "roble"),
        uploader="marcos@demo.gms",
        notes=("Lo saqué otra vez del pack para la bodega",),
        retouched=True,
    ),
    # --- Capitán de los Tercios: v1 sin esqueleto → v2 animado (el MISMO asset) ---
    DemoAsset(
        "capitan-de-los-tercios",
        "Capitán de los Tercios",
        "character",
        ("meshy/capitan-tercios-sin-esqueleto.glb", "meshy/capitan-tercios-animado.glb"),
        MESHY,
        None,
        ("tercios", "capitán", "soldado", "siglo XVI", "IA"),
        "Capitán de los Tercios españoles, generado con IA (Meshy) a partir del arte conceptual del estudio.",
        notes=(
            "Primera versión, sin esqueleto",
            "Con esqueleto de 33 huesos y 5 animaciones (Idle, Walking, Running, Attack, Casual_Walk)",
        ),
        reviews=(
            Review("sara@demo.gms", 1, "review", "Salido de Meshy, sin retocar."),
            Review(
                "lucia@demo.gms",
                1,
                "changes_requested",
                "Para usarlo en el juego necesita esqueleto y animaciones de andar, correr y atacar.",
                _cam((1.6, 1.5, 2.4), (0, 0.9, 0)),
            ),
            Review("sara@demo.gms", 2, "review", "Ya tiene esqueleto y las 5 animaciones."),
            Review(
                "noelia@demo.gms",
                2,
                None,
                "En el ataque, la espada atraviesa la capa un instante (fotograma 0,6 s).",
                _cam((-1.4, 1.3, 1.6), (0, 1.1, 0), animation="Attack", time=0.6),
            ),
        ),
        big=True,
    ),
    DemoAsset(
        "mad-a14",
        "Superdeportivo MAD A14",
        "vehicle",
        ("sketchfab/mad-a14.glb",),
        MAD_A14,
        "circuito-cronos",
        ("superdeportivo", "coche", "jugador", "concept car"),
        "Concept car de Mohammad Ali Derogar. Candidato a coche del jugador en Circuito Cronos.",
        uploader="marcos@demo.gms",
        reviews=(
            Review("marcos@demo.gms", 1, "review"),
            Review(
                "lucia@demo.gms",
                1,
                "approved",
                "Aprobado para la demo y el portfolio. Ojo: licencia CC BY-NC, no se puede usar en algo comercial.",
            ),
        ),
        big=True,
    ),
    DemoAsset(
        "thornwarden",
        "Thornwarden, el jefe del bosque",
        "character",
        ("sketchfab/thornwarden.glb",),
        THORNWARDEN,
        "cripta-cronos",
        ("jefe", "criatura", "bosque", "armadura", "IA"),
        "Jefe final de Cripta Cronos. El original (979.000 triángulos, 70 MB) no cabe en Switch ni en la web: "
        "la variante optimizada sí.",
        reviews=(
            Review("sara@demo.gms", 1, "review", "Viene de Sketchfab tal cual. Pesa muchísimo."),
            Review(
                "marcos@demo.gms",
                1,
                None,
                "979.000 triángulos y 70 MB: en Switch no entra ni de lejos. Mirad el antes y el después antes de "
                "aprobar.",
                _cam((3.5, 2.6, 4.5), (0, 1.6, 0)),
            ),
        ),
        big=True,
    ),
)


def assets_dir() -> Path:
    return Path(settings.demo_assets_dir)


def available() -> list[DemoAsset]:
    """Los assets del catálogo cuyos archivos están en disco (los grandes pueden no haberse descargado)."""
    base = assets_dir()
    return [a for a in CATALOG if all((base / f).is_file() for f in a.files)]


# ---------- GLB ----------


def _split_glb(glb: bytes) -> tuple[dict, bytes]:
    magic, version, _ = struct.unpack_from("<4sII", glb, 0)
    if magic != b"glTF" or version != 2:
        raise ValueError("No es un GLB 2.0")
    json_len, json_type = struct.unpack_from("<I4s", glb, 12)
    if json_type != b"JSON":
        raise ValueError("Al GLB le falta el bloque JSON")
    document = json.loads(glb[20 : 20 + json_len])
    binary = b""
    offset = 20 + json_len
    if offset + 8 <= len(glb):
        bin_len, bin_type = struct.unpack_from("<I4s", glb, offset)
        if bin_type == b"BIN\x00":
            binary = glb[offset + 8 : offset + 8 + bin_len]
    return document, binary


def _pack_glb(document: dict, binary: bytes) -> bytes:
    json_bytes = json.dumps(document, separators=(",", ":"), ensure_ascii=False).encode()
    json_bytes += b" " * (-len(json_bytes) % 4)
    binary += b"\x00" * (-len(binary) % 4)
    chunks = struct.pack("<I4s", len(json_bytes), b"JSON") + json_bytes
    if binary:
        chunks += struct.pack("<I4s", len(binary), b"BIN\x00") + binary
    return struct.pack("<4sII", b"glTF", 2, 12 + len(chunks)) + chunks


def embed_external_images(glb: bytes, base: Path) -> bytes:
    """Mete en el GLB las imágenes que referencia por archivo (las texturas de Kenney van aparte).

    Solo lee archivos dentro de `base`; una ruta que salga de ahí es un error.
    """
    document, binary = _split_glb(glb)
    images = [img for img in document.get("images", []) if "uri" in img and not img["uri"].startswith("data:")]
    if not images:
        return glb
    root = base.resolve()
    data = bytearray(binary)
    views = document.setdefault("bufferViews", [])
    for image in images:
        path = (base / image["uri"]).resolve()
        if root not in path.parents:
            raise ValueError(f"Textura fuera de la carpeta del modelo: {image['uri']}")
        content = path.read_bytes()
        data += b"\x00" * (-len(data) % 4)
        views.append({"buffer": 0, "byteOffset": len(data), "byteLength": len(content)})
        data += content
        image["bufferView"] = len(views) - 1
        image["mimeType"] = "image/png" if path.suffix.lower() == ".png" else "image/jpeg"
        del image["uri"]
    buffers = document.setdefault("buffers", [{}])
    buffers[0].pop("uri", None)
    buffers[0]["byteLength"] = len(data)
    return _pack_glb(document, bytes(data))


def retouch(glb: bytes, note: str) -> bytes:
    """Mismo modelo con otro sha256: cambia solo los metadatos (lo que pasa al reexportar desde la herramienta)."""
    document, binary = _split_glb(glb)
    document.setdefault("asset", {"version": "2.0"})["extras"] = {"nota": note}
    return _pack_glb(document, binary)


def load(entry: DemoAsset, version: int) -> bytes:
    path = assets_dir() / entry.files[version]
    content = embed_external_images(path.read_bytes(), path.parent)
    return retouch(content, "reexportado") if entry.retouched else content


# ---------- Siembra ----------


async def seed(
    session: AsyncSession, studio_id: UUID, games: dict[str, UUID], people: dict[str, User], storage, now: datetime
) -> int:
    """Crea los assets de demo con sus versiones en cola y su historial de revisión. Devuelve cuántos."""
    entries = available()
    missing = [a.slug for a in CATALOG if a not in entries]
    if missing:
        log.warning("Faltan modelos de la demo (descárgalos con scripts/assets-demo.sh): %s", ", ".join(missing))
    # Orden de subida = orden de proceso del worker: lo ligero primero y los pesados al final
    step, review_step = timedelta(minutes=17), timedelta(minutes=3)
    # El reloj avanza con cada archivo y cada revisión: arranca lo bastante atrás para que nada quede en el futuro
    span = step * sum(len(a.files) for a in entries) + review_step * sum(len(a.reviews) for a in entries)
    clock = now - span - timedelta(minutes=30)
    for entry in entries:
        uploader = people[entry.uploader]
        license_, author, source = entry.credits
        asset = Asset(
            id=uuid7(),
            studio_id=studio_id,
            game_id=games.get(entry.game) if entry.game else None,
            name=entry.name,
            slug=entry.slug,
            kind=entry.kind,
            tags=list(entry.tags),
            description=entry.description,
            license=license_,
            author=author,
            source_url=source,
            review_status="wip",
            current_version=0,
            platform_status={},
            created_by=uploader.id,
            owner_id=uploader.id,
            created_at=clock,
            updated_at=clock,
        )
        session.add(asset)
        await session.flush()
        for index, filename in enumerate(entry.files):
            content = load(entry, index)
            number = index + 1
            version_id = uuid7()
            key = f"studios/{studio_id}/assets/{asset.id}/v{number}-{version_id}/original.glb"
            await anyio.to_thread.run_sync(storage.put_object, key, content, "model/gltf-binary")
            sha256 = hashlib.sha256(content).hexdigest()
            clock += step
            session.add(
                AssetVersion(
                    id=version_id,
                    studio_id=studio_id,
                    asset_id=asset.id,
                    number=number,
                    status="pending",
                    source_format="glb",
                    filename=Path(filename).name,
                    original_key=key,
                    original_bytes=len(content),
                    sha256=sha256,
                    note=entry.notes[index] if index < len(entry.notes) else None,
                    checks=[],
                    diff=[],
                    similar=[],
                    uploaded_by=uploader.id,
                    created_at=clock,
                    uploaded_at=clock,
                )
            )
            await session.flush()
            await audit.record(
                session,
                studio_id=studio_id,
                actor_id=uploader.id,
                action="asset.created" if number == 1 else "asset.uploaded",
                resource_type="asset",
                resource_id=asset.id,
                data={"name": entry.name, "slug": entry.slug, "kind": entry.kind, "number": number, "sha256": sha256},
            )
        for review in entry.reviews:
            author_user = people[review.by]
            previous = asset.review_status
            changed = review.to_status is not None and review.to_status != previous
            if changed:
                asset.review_status = review.to_status
            clock += review_step
            session.add(
                AssetReview(
                    studio_id=studio_id,
                    asset_id=asset.id,
                    version_number=review.version,
                    author_id=author_user.id,
                    body=review.body,
                    from_status=previous if changed else None,
                    to_status=review.to_status if changed else None,
                    anchor=review.anchor,
                    created_at=clock,
                )
            )
            await session.flush()
            await audit.record(
                session,
                studio_id=studio_id,
                actor_id=author_user.id,
                action="asset.review_status_changed" if changed else "asset.commented",
                resource_type="asset",
                resource_id=asset.id,
                data={"name": entry.name, "version": review.version}
                | ({"from": previous, "to": review.to_status} if changed else {}),
            )
        asset.updated_at = clock
    return len(entries)
