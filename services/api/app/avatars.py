"""Fotos de perfil: una copia pequeña (256 px, WebP) en el almacenamiento, servida por la propia API.

- Al iniciar sesión con un proveedor que da foto (claim `picture`), la API la descarga **una vez** y guarda su copia:
  así los navegadores del equipo no piden nada a Google ni a GitHub.
- Solo se descarga de los hosts de `settings.avatar_hosts` y por https (nada de que un token haga a la API pedir
  direcciones internas), con tiempo y tamaño máximos.
- Toda imagen se vuelve a codificar: fuera EXIF (ubicación incluida), girada según su orientación, recortada al centro.
- La URL lleva una clave aleatoria: no se adivina, y al cambiar de foto cambia (se puede guardar en caché para siempre).
"""

import io
import logging
import secrets
from urllib.parse import urlsplit

import httpx
from PIL import Image, ImageOps

from app.config import settings
from app.models import User
from app.storage import Storage

log = logging.getLogger(__name__)

SIZE = 256
MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 40_000_000  # ~6300×6300: más que eso no es una foto de perfil (y frena las «bombas» de descompresión)
FORMATS = {"JPEG", "PNG", "WEBP", "GIF"}
PREFIX = "avatars/"

Image.MAX_IMAGE_PIXELS = MAX_PIXELS


class AvatarError(ValueError):
    """La imagen no sirve como foto de perfil (el mensaje va tal cual a la persona)."""


def process(content: bytes) -> bytes:
    """Cualquier imagen razonable → cuadrado de 256 px en WebP, sin metadatos."""
    if len(content) > MAX_BYTES:
        raise AvatarError("La imagen pesa más de 5 MB")
    try:
        with Image.open(io.BytesIO(content)) as probe:
            if probe.format not in FORMATS:
                raise AvatarError("Sube una imagen PNG, JPEG, WebP o GIF")
            probe.verify()
        with Image.open(io.BytesIO(content)) as image:
            image.seek(0)  # GIF animado: el primer fotograma
            image = ImageOps.exif_transpose(image)
            image = ImageOps.fit(image.convert("RGB"), (SIZE, SIZE), Image.Resampling.LANCZOS)
            out = io.BytesIO()
            image.save(out, "WEBP", quality=82, method=6)
            return out.getvalue()
    except AvatarError:
        raise
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise AvatarError("La imagen es demasiado grande") from None
    except Exception:
        raise AvatarError("No es una imagen válida") from None


def url(user: User) -> str | None:
    if user.deleted_at or not user.avatar_key:
        return None
    return f"{settings.api_public_path}/v1/avatars/{user.avatar_key}.webp"


def url_for_key(key: str | None) -> str | None:
    return f"{settings.api_public_path}/v1/avatars/{key}.webp" if key else None


def object_key(key: str) -> str:
    return f"{PREFIX}{key}.webp"


def store(storage: Storage, user: User, webp: bytes, source: str) -> None:
    """Guarda la foto nueva con una clave nueva y borra la anterior."""
    previous = user.avatar_key
    key = secrets.token_urlsafe(18)
    storage.put_object(object_key(key), webp, "image/webp")
    user.avatar_key, user.avatar_source = key, source
    if previous:
        storage.delete_prefix(object_key(previous))


def remove(storage: Storage, user: User, source: str | None = "none") -> None:
    if user.avatar_key:
        storage.delete_prefix(object_key(user.avatar_key))
    user.avatar_key, user.avatar_source = None, source


def allowed_picture(picture: str) -> bool:
    parts = urlsplit(picture)
    host = (parts.hostname or "").lower()
    return parts.scheme == "https" and any(host == h or host.endswith(f".{h}") for h in settings.avatar_hosts)


async def fetch(picture: str) -> bytes:
    """Descarga la foto del proveedor (sin seguir redirecciones: podrían llevar a otro host)."""
    async with httpx.AsyncClient(timeout=4.0, follow_redirects=False) as client:
        async with client.stream("GET", picture) as response:
            response.raise_for_status()
            chunks, size = [], 0
            async for chunk in response.aiter_bytes():
                size += len(chunk)
                if size > MAX_BYTES:
                    raise AvatarError("La foto del proveedor pesa demasiado")
                chunks.append(chunk)
            return b"".join(chunks)


async def import_picture(storage: Storage, user: User, picture: str | None) -> None:
    """Copia la foto del proveedor si es nueva y la persona no subió otra ni la quitó. Nunca hace fallar el login."""
    if not picture or picture == user.picture_url or user.avatar_source in ("upload", "none"):
        return
    user.picture_url = picture  # aunque falle: no se reintenta en cada petición
    if not allowed_picture(picture):
        log.info("Foto de perfil de un host no permitido: %s", urlsplit(picture).hostname)
        return
    try:
        store(storage, user, process(await fetch(picture)), "provider")
    except Exception as exc:  # la foto es un extra: sin ella quedan las iniciales
        log.warning("No se pudo importar la foto de perfil: %s", exc)
