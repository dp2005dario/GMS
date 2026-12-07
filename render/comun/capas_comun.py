"""Piezas comunes de las capas de las escenas de cámara fija (ADR 0017): argumentos, proyección a la imagen, la capa
de vista, holdout y fotogramas. Las usan `render/edificio/capas.py` y `render/museo/capas.py`."""

import sys
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector


def args(defecto: dict) -> dict:
    """«--clave valor», o «--clave» suelta (vale «1»), sobre los valores por defecto."""
    a = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    out = dict(defecto)
    i = 0
    while i < len(a):
        tiene_valor = i + 1 < len(a) and not a[i + 1].startswith("--")
        out[a[i].lstrip("-")] = a[i + 1] if tiene_valor else "1"
        i += 2 if tiene_valor else 1
    return out


def proyectar(p) -> tuple[float, float]:
    """Punto del mundo → coordenadas 0–1 de la imagen (x a la derecha, y hacia abajo)."""
    s = bpy.context.scene
    v = world_to_camera_view(s, s.camera, Vector(p))
    return (round(v.x, 5), round(1 - v.y, 5))


def capa(nombre: str):
    """La única capa de vista, con las marcas de todas sus colecciones restablecidas. Con varias capas, el compositor y
    el guardado escriben la primera y no la que se prepara (lección del bloque 6.4b)."""
    vl = bpy.context.scene.view_layers[0]
    vl.material_override = None

    def limpiar(lc):
        lc.exclude = False
        lc.holdout = False
        for h in lc.children:
            limpiar(h)

    limpiar(vl.layer_collection)
    return vl


def buscar(lc, nombre):
    if lc.name == nombre:
        return lc
    for h in lc.children:
        r = buscar(h, nombre)
        if r:
            return r
    return None


def recortar(lc) -> None:
    """Holdout de una colección y de todas sus hijas: en Blender 5.3 la marca no se hereda (lección del 6.4b)."""
    lc.holdout = True
    for h in lc.children:
        recortar(h)


def guardar_render(ruta: Path) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    s = bpy.context.scene
    s.render.filepath = str(ruta.resolve())
    bpy.ops.render.render(write_still=True)


def fotogramas(carpeta: Path, desde: int, hasta: int) -> None:
    """Renderiza los fotogramas que falten (se puede cortar y seguir)."""
    s = bpy.context.scene
    for f in range(desde, hasta + 1):
        ruta = carpeta / f"{f:04d}.png"
        if ruta.exists():
            continue
        s.frame_set(f)
        guardar_render(ruta)
