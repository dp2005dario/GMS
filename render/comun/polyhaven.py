"""Descarga los recursos CC0 de Poly Haven que usan las escenas (ADR 0017) en render/.cache/polyhaven.

Se ejecuta con cualquier Python 3 (también el de Blender). Cada archivo se guarda junto a su sha256 en
render/comun/polyhaven.lock.json: si Poly Haven cambia un archivo, la descarga falla en vez de cambiar el render.

    python render/comun/polyhaven.py            # baja lo que falte y comprueba lo que hay
    python render/comun/polyhaven.py --relock   # vuelve a fijar los sha256 (tras cambiar la lista)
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

# Modelos (glTF con texturas de 1k: hay decenas de copias por planta) y HDRI de la escena
MODELOS = [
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
]
HDRIS = {"modern_buildings_night": "2k"}


def _get(url: str) -> bytes:
    with urllib.request.urlopen(urllib.request.Request(url, headers=AGENTE), timeout=120) as r:
        return r.read()


def archivos() -> dict[str, str]:
    """{ruta relativa en la caché: url}"""
    out: dict[str, str] = {}
    for m in MODELOS:
        g = json.loads(_get(API + m))["gltf"]["1k"]["gltf"]
        out[f"{m}/{m}.gltf"] = g["url"]
        for rel, inc in g.get("include", {}).items():
            out[f"{m}/{rel}"] = inc["url"]
    for h, res in HDRIS.items():
        out[f"hdri/{h}_{res}.exr"] = json.loads(_get(API + h))["hdri"][res]["exr"]["url"]
    return out


def main() -> None:
    relock = "--relock" in sys.argv
    lock = {} if relock or not LOCK.exists() else json.loads(LOCK.read_text(encoding="utf-8"))
    lista = archivos() if relock or not lock else {k: v["url"] for k, v in lock.items()}
    nuevo = {}
    for rel, url in sorted(lista.items()):
        destino = CACHE / rel
        if not destino.exists():
            destino.parent.mkdir(parents=True, exist_ok=True)
            print("bajando", rel)
            datos = _get(url)
            destino.write_bytes(datos)
        sha = hashlib.sha256(destino.read_bytes()).hexdigest()
        if not relock and rel in lock and lock[rel]["sha256"] != sha:
            destino.unlink()
            sys.exit(f"{rel}: el sha256 no coincide con polyhaven.lock.json (borrado; revisa antes de --relock)")
        nuevo[rel] = {"url": url, "sha256": sha}
    LOCK.write_text(json.dumps(nuevo, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print(f"{len(nuevo)} archivos listos en {CACHE}")


if __name__ == "__main__":
    main()
