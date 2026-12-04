"""CLIP en local para el museo de assets: búsqueda en lenguaje natural, «parecidos a este» y duplicados.

Dos modelos de sentence-transformers que comparten espacio (512 dimensiones):
- `clip-ViT-B-32` (OpenAI CLIP): convierte la miniatura del asset en un vector.
- `clip-ViT-B-32-multilingual-v1`: convierte texto en 50+ idiomas (también español) al mismo espacio, así
  «espada dorada con gemas» se compara directamente con las imágenes.

Corre en CPU dentro del worker de IA; nada sale del PC. Los modelos (~600 MB) se descargan la primera vez.
"""

import io
import logging
from typing import Protocol

log = logging.getLogger("gms.worker.clip")
DIMENSIONS = 512


class Embedder(Protocol):
    def image(self, data: bytes) -> list[float]: ...
    def text(self, value: str) -> list[float]: ...


class Clip:
    def __init__(self, cache: str | None = None) -> None:
        from sentence_transformers import SentenceTransformer  # dependencia opcional: pip install -e ".[ai]"

        log.info("Cargando CLIP (la primera vez se descarga)")
        self.image_model = SentenceTransformer("clip-ViT-B-32", cache_folder=cache, device="cpu")
        self.text_model = SentenceTransformer(
            "sentence-transformers/clip-ViT-B-32-multilingual-v1", cache_folder=cache, device="cpu"
        )

    def image(self, data: bytes) -> list[float]:
        from PIL import Image

        picture = Image.open(io.BytesIO(data)).convert("RGB")
        return self.image_model.encode(picture, normalize_embeddings=True).tolist()

    def text(self, value: str) -> list[float]:
        return self.text_model.encode(value, normalize_embeddings=True).tolist()
