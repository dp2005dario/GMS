"""Capas del edificio para la web (ADR 0017): póster, máscara por planta, anclas y fotogramas del ascensor.

    blender -b --factory-startup -P render/edificio/capas.py -- --salida render/salida/edificio [--muestras 128]
        [--que poster,mascara,anclas,ascensor]

Todo sale con la misma cámara que el vídeo, así que casa al píxel:
- `poster.png`: el fotograma 1 sin la cabina (la cabina es su propia capa y se mueve).
- `mascara.png`: gris = índice de la planta × 40 (1 = QA … 5 = Producción, 6 = azotea; 0 = nada).
- `anclas.json`: contorno, centro y cartel de cada planta; paradas de la cabina (posición, tamaño y esquinas de la
  pantallita) en coordenadas 0–1 de la imagen (x a la derecha, y hacia abajo).
- `ascensor/parada-<i>-<f>.png`: la cabina con alfa en la parada i, puertas abiertas f/N; recortada a su caja.
"""

import json
import math
import runpy
import sys
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

E = runpy.run_path(str(Path(__file__).with_name("escena.py")), run_name="escena")
FOTOGRAMAS_PUERTA = 9  # 0 = cerradas … 8 = abiertas


def args() -> dict:
    a = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    out = {"salida": "render/salida/edificio", "muestras": "128", "ancho": "1600", "alto": "1260",
           "que": "poster,mascara,anclas,ascensor"}
    out.update({a[i].lstrip("-"): a[i + 1] for i in range(0, len(a), 2)})
    return out


def proyectar(p) -> tuple[float, float]:
    s = bpy.context.scene
    v = world_to_camera_view(s, s.camera, Vector(p))
    return (round(v.x, 5), round(1 - v.y, 5))


def envolvente(puntos):
    """Envolvente convexa (cadena monótona)."""
    pts = sorted(set(puntos))

    def cruz(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

    abajo, arriba = [], []
    for p in pts:
        while len(abajo) >= 2 and cruz(abajo[-2], abajo[-1], p) <= 0:
            abajo.pop()
        abajo.append(p)
    for p in reversed(pts):
        while len(arriba) >= 2 and cruz(arriba[-2], arriba[-1], p) <= 0:
            arriba.pop()
        arriba.append(p)
    return abajo[:-1] + arriba[:-1]


def caja_2d(puntos3d):
    xs, ys = zip(*(proyectar(p) for p in puntos3d))
    return [min(xs), min(ys), max(xs), max(ys)]


def esquinas(cx, cy, z0, z1, hx, hy):
    return [(cx + sx * hx, cy + sy * hy, z) for sx in (-1, 1) for sy in (-1, 1) for z in (z0, z1)]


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


def guardar_render(ruta: Path) -> None:
    ruta.parent.mkdir(parents=True, exist_ok=True)
    s = bpy.context.scene
    s.render.filepath = str(ruta.resolve())
    bpy.ops.render.render(write_still=True)


def poster(salida: Path) -> None:
    vl = capa("poster")
    buscar(vl.layer_collection, "ascensor_cabina").exclude = True
    bpy.context.scene.frame_set(1)
    guardar_render(salida / "poster.png")


def mascara(salida: Path) -> None:
    s = bpy.context.scene
    vl = capa("mascara")
    for nombre in ("exterior", "ascensor", "ascensor_hueco"):
        buscar(vl.layer_collection, nombre).holdout = True
    m = bpy.data.materials.new("indice_planta")
    n, l = m.node_tree.nodes, m.node_tree.links
    n.remove(n["Principled BSDF"])
    geo = n.new("ShaderNodeNewGeometry")
    sep = n.new("ShaderNodeSeparateXYZ")
    l.new(geo.outputs["Position"], sep.inputs["Vector"])
    resta = n.new("ShaderNodeMath")
    resta.operation = "SUBTRACT"
    resta.inputs[1].default_value = E["PLAZA"]
    l.new(sep.outputs["Z"], resta.inputs[0])
    div = n.new("ShaderNodeMath")
    div.operation = "DIVIDE"
    div.inputs[1].default_value = E["ALTO_PLANTA"]
    l.new(resta.outputs[0], div.inputs[0])
    suelo = n.new("ShaderNodeMath")
    suelo.operation = "FLOOR"
    l.new(div.outputs[0], suelo.inputs[0])
    tope = n.new("ShaderNodeClamp")
    tope.inputs["Min"].default_value = 0
    tope.inputs["Max"].default_value = len(E["PLANTAS"])  # 5 = azotea (índice 6)
    l.new(suelo.outputs[0], tope.inputs["Value"])
    valor = n.new("ShaderNodeMath")
    valor.operation = "MULTIPLY_ADD"
    valor.inputs[1].default_value = 40 / 255
    valor.inputs[2].default_value = 40 / 255
    l.new(tope.outputs[0], valor.inputs[0])
    em = n.new("ShaderNodeEmission")
    l.new(valor.outputs[0], em.inputs["Color"])
    l.new(em.outputs[0], n["Material Output"].inputs["Surface"])
    vl.material_override = m
    # Valores exactos: sin curva de color, sin suavizado ni ruido, una muestra
    antes = (s.view_settings.view_transform, s.view_settings.look, s.view_settings.exposure, s.cycles.samples,
             s.cycles.use_denoising, s.cycles.filter_width, s.render.dither_intensity, s.render.film_transparent,
             s.camera.data.dof.use_dof, s.compositing_node_group)
    s.view_settings.view_transform, s.view_settings.look, s.view_settings.exposure = "Raw", "None", 0
    s.cycles.samples, s.cycles.use_denoising, s.cycles.filter_width = 1, False, 0.01
    s.render.dither_intensity, s.render.film_transparent = 0, True
    s.camera.data.dof.use_dof = False
    s.compositing_node_group = None
    s.render.image_settings.color_mode = "BW"
    guardar_render(salida / "mascara.png")
    s.render.image_settings.color_mode = "RGBA"
    (s.view_settings.view_transform, s.view_settings.look, s.view_settings.exposure, s.cycles.samples,
     s.cycles.use_denoising, s.cycles.filter_width, s.render.dither_intensity, s.render.film_transparent,
     s.camera.data.dof.use_dof, s.compositing_node_group) = antes


def anclas(salida: Path) -> dict:
    s = bpy.context.scene
    plantas = []
    hx, hy = E["ANCHO"] / 2, E["FONDO"] / 2
    for i, (clave, nombre, color) in enumerate(E["PLANTAS"]):
        z0, z1 = E["base"](i), E["base"](i + 1)
        contorno = envolvente([proyectar(p) for p in esquinas(0, 0, z0, z1, hx, hy)])
        caja = caja_2d(esquinas(0, 0, z0, z1, hx, hy))
        plantas.append({
            "key": clave,
            "label": nombre,
            "color": f"#{color:06x}",
            "outline": contorno,
            "box": caja,
            # El cartel cuelga del frente, arriba y un poco a la izquierda del centro (como en la imagen)
            "plaque": proyectar((-1.0, -hy + E["VUELO"] - 0.1, z0 + E["LOSA"] + 2.75)),
            "center": proyectar((0, 0, (z0 + z1) / 2)),
        })
    cabina = bpy.data.objects["cabina"]
    w, d, h = 1.15, 1.0, 2.6
    paradas = []
    for i in range(len(E["PLANTAS"])):
        z = E["base"](i) + E["LOSA"]
        o = Vector((cabina.location.x, cabina.location.y, z))
        pantalla = [o + Vector((sx * 0.35, d - 0.04, 2.05 + sy * 0.16)) for sx, sy in ((-1, 1), (1, 1), (1, -1), (-1, -1))]
        paradas.append({
            "floor": i,
            "box": caja_2d([o + Vector(c) for c in esquinas(0, 0, -0.1, h + 0.1, w + 0.1, d + 0.1)]),
            "screen": [proyectar(p) for p in pantalla],
        })
    datos = {
        "image": {"width": s.render.resolution_x, "height": s.render.resolution_y},
        "floors": plantas,
        "elevator": {"stops": paradas, "door_frames": FOTOGRAMAS_PUERTA},
        "sign": proyectar((0, -1.2, E["TECHO"] + E["LOSA"] + 3.6)),
    }
    (salida / "anclas.json").write_text(json.dumps(datos, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
    return datos


def ascensor(salida: Path, datos: dict) -> None:
    s = bpy.context.scene
    vl = capa("ascensor")
    for nombre in ("edificio", "exterior"):
        buscar(vl.layer_collection, nombre).holdout = True
    buscar(vl.layer_collection, "ascensor_hueco").exclude = True  # su cristal delante taparía la cabina entera
    s.render.film_transparent = True
    cabina = bpy.data.objects["cabina"]
    izq, der = bpy.data.objects["puerta_izq"], bpy.data.objects["puerta_der"]
    x_izq, x_der = izq.location.x, der.location.x
    for parada in datos["elevator"]["stops"]:
        i = parada["floor"]
        cabina.location.z = E["base"](i) + E["LOSA"]
        x0, y0, x1, y1 = parada["box"]
        s.render.use_border, s.render.use_crop_to_border = True, True
        # El borde de render va de abajo arriba
        s.render.border_min_x, s.render.border_max_x = max(0, x0), min(1, x1)
        s.render.border_min_y, s.render.border_max_y = max(0, 1 - y1), min(1, 1 - y0)
        for f in range(FOTOGRAMAS_PUERTA):
            t = f / (FOTOGRAMAS_PUERTA - 1)
            t = 0.5 - 0.5 * math.cos(math.pi * t)  # suave al arrancar y al parar
            izq.location.x = x_izq - t * 1.05
            der.location.x = x_der + t * 1.05
            guardar_render(salida / "ascensor" / f"parada-{i}-{f}.png")
    izq.location.x, der.location.x = x_izq, x_der
    s.render.use_border = False


if __name__ == "__main__":
    a = args()
    salida = Path(a["salida"]).resolve()
    salida.mkdir(parents=True, exist_ok=True)
    E["construir"]()
    E["render"](int(a["muestras"]), int(a["ancho"]), int(a["alto"]))
    que = a["que"].split(",")
    bpy.context.scene.render.use_persistent_data = False  # con varias capas de vista, la caché de la GPU se duplica
    if "poster" in que:
        poster(salida)
    if "mascara" in que:
        mascara(salida)
    datos = anclas(salida)
    if "ascensor" in que:
        ascensor(salida, datos)
    print("capas listas en", salida)
