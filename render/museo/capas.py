"""Capas del museo para la web (ADR 0017): póster, máscara de los aros, anclas (con la cámara para Three.js) y vídeo.

    blender -b --factory-startup -P render/museo/capas.py -- --salida render/salida/museo [--muestras 128]
        [--que poster,mascara,anclas,video] [--desde 1 --hasta 192]

- `poster.png`: el fotograma 1.
- `mascara.png`: R = índice del aro × 40 (1–4 pedestales laterales, 5 el central; 0 = nada). G = índice del halo × 40 y
  B = su fuerza (0–255): el brillo del aro sobre el suelo y su reflejo, para que la web recoloree también eso.
- `anclas.json`: la cámara exacta (en coordenadas de Three.js: y arriba), dónde se apoya el asset y el sitio de la
  regla, y cada pedestal lateral (vacío en el render): su punto en 3D para la web y proyectado a la imagen (0–1).
- `video/<f>.png`: el bucle de 8 s.
"""

import json
import math
import runpy
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "comun"))
from capas_comun import args, capa, fotogramas, guardar_render, proyectar  # noqa: E402

E = runpy.run_path(str(Path(__file__).with_name("escena.py")), run_name="escena")


def three(p) -> list[float]:
    """Blender (z arriba) → Three.js (y arriba, z hacia la cámara)."""
    x, y, z = p
    return [round(x, 4), round(z, 4), round(-y, 4)]


def poster(salida: Path) -> None:
    capa("poster")
    bpy.context.scene.frame_set(1)
    guardar_render(salida / "poster.png")


def mascara(salida: Path) -> None:
    s = bpy.context.scene
    vl = capa("mascara")
    m = bpy.data.materials.new("indice_aro")
    n, l = m.node_tree.nodes, m.node_tree.links
    n.remove(n["Principled BSDF"])
    info = n.new("ShaderNodeObjectInfo")
    valor = n.new("ShaderNodeMath")
    valor.operation = "MULTIPLY"
    valor.inputs[1].default_value = 40 / 255
    l.new(info.outputs["Object Index"], valor.inputs[0])
    em = n.new("ShaderNodeEmission")
    l.new(valor.outputs[0], em.inputs["Color"])
    l.new(em.outputs[0], n["Material Output"].inputs["Surface"])
    vl.material_override = m
    # El cono de luz y las motas no tapan nada en la máscara
    for o in bpy.data.objects:
        if o.name == "haz" or o.name.startswith("polvo_"):
            o.hide_render = True
    antes = (s.view_settings.view_transform, s.view_settings.look, s.view_settings.exposure, s.cycles.samples,
             s.cycles.use_denoising, s.cycles.filter_width, s.render.dither_intensity, s.camera.data.dof.use_dof,
             s.compositing_node_group)
    s.view_settings.view_transform, s.view_settings.look, s.view_settings.exposure = "Raw", "None", 0
    s.cycles.samples, s.cycles.use_denoising, s.cycles.filter_width = 1, False, 0.01
    s.render.dither_intensity = 0
    s.camera.data.dof.use_dof = False
    s.compositing_node_group = None
    temporal = salida / "mascara-indices.png"
    guardar_render(temporal)
    img = bpy.data.images.load(str(temporal))
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    indice = np.round(px.reshape(h, w, 4)[..., 0] * 255 / 40).astype(np.int32)
    # Halo: cada aro difuminado (más hacia abajo: su reflejo en el suelo pulido se alarga); gana el más fuerte
    fuerzas = np.zeros((6, h, w), np.float32)
    for i in range(1, 6):
        fuerzas[i] = difuminar((indice == i).astype(np.float32), rx=int(w * 0.025), ry=int(h * 0.05))
        fuerzas[i] = np.minimum(1.0, fuerzas[i] * 3.0)
    halo = np.argmax(fuerzas, axis=0)
    fuerza = np.max(fuerzas, axis=0)
    halo[fuerza < 0.02] = 0
    out = np.ones((h, w, 4), np.float32)
    out[..., 0] = indice * 40 / 255
    out[..., 1] = halo * 40 / 255
    out[..., 2] = np.round(fuerza * 255) / 255
    imagen = bpy.data.images.new("mascara", w, h)
    imagen.pixels.foreach_set(out.ravel())
    imagen.filepath_raw = str((salida / "mascara.png").resolve())
    imagen.file_format = "PNG"
    imagen.save()
    temporal.unlink()
    (s.view_settings.view_transform, s.view_settings.look, s.view_settings.exposure, s.cycles.samples,
     s.cycles.use_denoising, s.cycles.filter_width, s.render.dither_intensity, s.camera.data.dof.use_dof,
     s.compositing_node_group) = antes
    for o in bpy.data.objects:
        if o.name == "haz" or o.name.startswith("polvo_"):
            o.hide_render = False
    vl.material_override = None


def difuminar(a: np.ndarray, rx: int, ry: int) -> np.ndarray:
    """Desenfoque casi gaussiano: tres cajas seguidas en cada eje (sumas acumuladas)."""

    def caja(v: np.ndarray, r: int, eje: int) -> np.ndarray:
        if r < 1:
            return v
        p = np.pad(v, [(r + 1, r) if k == eje else (0, 0) for k in range(v.ndim)], mode="edge")
        c = np.cumsum(p, axis=eje)
        hi = np.take(c, range(2 * r + 1, c.shape[eje]), axis=eje)
        lo = np.take(c, range(0, c.shape[eje] - 2 * r - 1), axis=eje)
        return (hi - lo) / (2 * r + 1)

    for _ in range(3):
        a = caja(a, rx, 1)
        a = caja(a, ry, 0)
    return a


def anclas(salida: Path) -> dict:
    s = bpy.context.scene
    bpy.context.view_layer.update()  # sin un render antes, la matriz de la cámara aún no está evaluada (lección 6.4b)
    cam = s.camera
    w, h = s.render.resolution_x, s.render.resolution_y
    fov_v = 2 * math.degrees(math.atan(cam.data.sensor_height / 2 / cam.data.lens))
    alto = E["ALTURA_PEDESTAL"]
    laterales = []
    for i, (clave, (x, y), color) in enumerate(E["LATERALES"], start=1):
        r = E["LATERAL_R"]
        caja = [(x + sx * r, y + sy * r, z) for sx in (-1, 1) for sy in (-1, 1) for z in (0, E["LATERAL_H"] + 2.4)]
        xs, ys = zip(*(proyectar(p) for p in caja))
        laterales.append({
            "index": i,
            "key": clave,
            "top": proyectar((x, y, E["LATERAL_H"])),
            # Donde la web apoya el asset real (Three.js, metros) y el radio del plato
            "world": three((x, y, E["LATERAL_H"])),
            "radius": r,
            "box": [min(xs), min(ys), max(xs), max(ys)],
            "color": f"#{color:06x}",
        })
    r = E["PLATO_R"]
    borde = [proyectar((r * math.cos(a), r * math.sin(a), alto)) for a in np.linspace(0, 2 * math.pi, 33)[:-1]]
    datos = {
        "image": {"width": w, "height": h},
        "period": E["PERIODO"],
        "fps": E["FPS"],
        # Three.js: PerspectiveCamera(fov, w/h) en `position` mirando a `target` (sin alabeo)
        "camera": {
            "position": three(cam.location),
            "target": three(E["OBJETIVO"]),
            "fov": round(fov_v, 4),
            "near": 0.1,
            "far": 80,
        },
        "pedestal": {
            "top": three((0, 0, alto)),
            "radius": r,
            "center": proyectar((0, 0, alto)),
            "rim": borde,
            "index": E["CENTRO_INDICE"],
        },
        # La silueta de 1,75 m de la regla: a la derecha del asset, sobre el plato y algo por delante
        "ruler": three((r * 0.78, -0.35, alto)),
        "side": laterales,
    }
    (salida / "anclas.json").write_text(json.dumps(datos, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return datos


def video(salida: Path, desde: int, hasta: int) -> None:
    capa("video")
    bpy.context.scene.render.use_persistent_data = True
    fotogramas(salida / "video", desde, hasta)


if __name__ == "__main__":
    a = args({"salida": "render/salida/museo", "muestras": "128", "ancho": str(E["ANCHO"]), "alto": str(E["ALTO"]),
              "que": "poster,mascara,anclas", "desde": "1", "hasta": "0"})
    salida = Path(a["salida"]).resolve()
    salida.mkdir(parents=True, exist_ok=True)
    E["construir"]()
    E["render"](int(a["muestras"]), int(a["ancho"]), int(a["alto"]))
    que = a["que"].split(",")
    bpy.context.scene.render.use_persistent_data = False
    if "poster" in que:
        poster(salida)
    if "mascara" in que:
        mascara(salida)
    anclas(salida)
    if "video" in que:
        video(salida, int(a["desde"]), int(a["hasta"]) or E["PERIODO"])
    print("capas listas en", salida)
