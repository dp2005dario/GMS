"""Descarga los recursos CC0 de Poly Haven que usan las escenas (ADR 0017) en render/.cache/polyhaven.

Se ejecuta con cualquier Python 3 (también el de Blender). Cada archivo se guarda junto a su sha256 en
render/comun/polyhaven.lock.json: si Poly Haven cambia un archivo, la descarga falla en vez de cambiar el render.
Lo que se añade a las listas se baja y se fija solo; lo que ya estaba fijado no se toca.

    python render/comun/polyhaven.py            # baja lo que falte, fija lo nuevo y comprueba lo que hay
    python render/comun/polyhaven.py --relock   # vuelve a fijar todos los sha256 (si Poly Haven cambió algo a propósito)
"""

import hashlib
import json
import sys
import urllib.request
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]
CACHE = RAIZ / ".cache" / "polyhaven"
LOCK = Path(__file__).with_name("polyhaven.lock.json")
API = "https://api.polyhaven.com/files/"
AGENTE = {"User-Agent": "gms-render/1.0"}

# Modelos (glTF con texturas de 1k)
MODELOS = [
    # pantalla 9 · edificio
    "metal_office_desk",
    "modern_arm_chair_01",
    "classic_laptop",
    "office_notepads",
    "desk_lamp_arm_01",
    "potted_plant_01",
    "potted_plant_02",
    "potted_plant_04",
    "planter_box_01",
    "fern_02",
    "tree_small_02",
    "Shelf_01",
    "modern_ceiling_lamp_01",
    "street_lamp_01",
    "modular_street_seating",
    # pantalla 7 · museo
    "brass_candleholders",
]
# Texturas PBR (color, normal y rugosidad) a 2k
TEXTURAS = [
    "granite_tile_03",  # museo: suelo pulido
    "castle_brick_07",  # museo: muros
    "medieval_blocks_03",  # museo: columnas y zócalos
]
# HDRI de las escenas y de la iluminación del museo (la web los sirve: `render/museo/publicar.sh`)
HDRIS = {
    "modern_buildings_night": "2k",
    "studio_small_08": "1k",  # museo · Estudio
    "castle_zavelstein_cellar": "1k",  # museo · Mazmorra
    "kloofendal_48d_partly_cloudy_puresky": "1k",  # museo · Exterior día
    "industrial_sunset_02_puresky": "1k",  # museo · Combate
}


def _get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENTE), timeout=120) as r:
        return r.read()


def archivos(fijados: set[str]) -> dict[str, str]:
    """{ruta relativa en la caché: url} de lo que aún no está fijado (con `fijados` vacío, de todo)."""

    def falta(prefijo: str) -> bool:
        return not any(k.startswith(prefijo) for k in fijados)

    out: dict[str, str] = {}
    for m in MODELOS:
        if not falta(f"{m}/"):
            continue
        g = json.loads(_get(API + m))["gltf"]["1k"]["gltf"]
        out[f"{m}/{m}.gltf"] = g["url"]
        for rel, inc in g.get("include", {}).items():
            out[f"{m}/{rel}"] = inc["url"]
    for t in TEXTURAS:
        if not falta(f"texturas/{t}/"):
            continue
        f = json.loads(_get(API + t))
        for mapa, clave in (("diff", "Diffuse"), ("nor_gl", "nor_gl"), ("rough", "Rough")):
            out[f"texturas/{t}/{t}_{mapa}_2k.jpg"] = f[clave]["2k"]["jpg"]["url"]
    for h, res in HDRIS.items():
        ext = "exr" if res == "2k" else "hdr"  # los de 1k van a la web: .hdr (RGBE) lo lee Three.js sin más
        if falta(f"hdri/{h}_{res}."):
            out[f"hdri/{h}_{res}.{ext}"] = json.loads(_get(API + h))["hdri"][res][ext]["url"]
    return out


def main() -> None:
    relock = "--relock" in sys.argv
    lock = {} if relock or not LOCK.exists() else json.loads(LOCK.read_text(encoding="utf-8"))
    lista = {k: v["url"] for k, v in lock.items()} | archivos(set(lock))
    nuevo = {}
    for rel, url in sorted(lista.items()):
        destino = CACHE / rel
        if not destino.exists():
            destino.parent.mkdir(parents=True, exist_ok=True)
            print("bajando", rel)
            destino.write_bytes(_get(url))
        sha = hashlib.sha256(destino.read_bytes()).hexdigest()
        if rel in lock and lock[rel]["sha256"] != sha:
            destino.unlink()
            sys.exit(f"{rel}: el sha256 no coincide con polyhaven.lock.json (borrado; revisa antes de --relock)")
        nuevo[rel] = {"url": url, "sha256": sha}
    LOCK.write_text(json.dumps(nuevo, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print(f"{len(nuevo)} archivos listos en {CACHE}")


if __name__ == "__main__":
    main()
