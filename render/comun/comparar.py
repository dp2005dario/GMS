"""Comparación lado a lado (y superpuesta al 50 %) de un render con su imagen asentada. Se ejecuta con Blender:

    blender -b --factory-startup -P render/comun/comparar.py -- <asentada.png> <x0,y0,x1,y1> <render.png> <salida.png>

`x0,y0,x1,y1` es el recorte de la imagen asentada (en píxeles) que debe coincidir con el render entero.
"""

import sys

from pathlib import Path

import bpy
import numpy as np


def cargar(ruta: str) -> np.ndarray:
    img = bpy.data.images.load(str(Path(ruta).resolve()))
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    return px.reshape(h, w, 4)[::-1]  # de arriba abajo


def escalar(px: np.ndarray, alto: int) -> np.ndarray:
    h, w = px.shape[:2]
    ancho = round(w * alto / h)
    ys = (np.arange(alto) * h / alto).astype(int)
    xs = (np.arange(ancho) * w / ancho).astype(int)
    return px[ys][:, xs]


def main() -> None:
    asentada, caja, render, salida = sys.argv[sys.argv.index("--") + 1 :]
    x0, y0, x1, y1 = map(int, caja.split(","))
    ref = cargar(asentada)[y0:y1, x0:x1]
    ren = cargar(render)
    alto = 720
    ref, ren = escalar(ref, alto), escalar(ren, alto)
    ren = escalar(ren, alto)[:, : ref.shape[1]] if ren.shape[1] >= ref.shape[1] else ren
    w = min(ref.shape[1], ren.shape[1])
    mezcla = ref[:, :w] * 0.5 + ren[:, :w] * 0.5
    sep = np.ones((alto, 8, 4), dtype=np.float32)
    lienzo = np.concatenate([ref, sep, ren, sep, mezcla], axis=1)
    out = bpy.data.images.new("comparacion", lienzo.shape[1], alto)
    out.pixels.foreach_set(lienzo[::-1].ravel())
    out.filepath_raw = str(Path(salida).resolve())
    out.file_format = "PNG"
    out.save()
    print("comparación:", salida)


main()
