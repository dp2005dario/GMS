"""Pantalla 7 · Fondo del museo de assets (ADR 0017). Construye la sala en Blender y la renderiza con Cycles.

    blender -b --factory-startup -P render/museo/escena.py -- --vista salida.png [--muestras 64] [--ancho 1000]
    blender -b --factory-startup -P render/museo/escena.py -- --guardar render/salida/museo.blend

Rotonda nocturna como en `07-assets-a-revision.png`: columnas de piedra con velas, arcos, ventanas góticas con luz
azul, estandartes violeta con su emblema, suelo de granito pulido que refleja los aros, un haz de luz desde el óculo
con polvo flotando, el pedestal central (donde la web pone el asset en 3D, en tiempo real) y cuatro pedestales
laterales VACÍOS: en ellos la web pone, en 3D y en tiempo real, los siguientes assets del estudio.

El render es el mismo para todos los estudios: lo propio (el asset del centro, el color de cada aro según la fase,
las marcas, la regla) lo pone la web encima. La cámara y el pedestal salen en `anclas.json` (`capas.py`) para que
Three.js use exactamente la misma perspectiva.
"""

import math
import random
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "comun"))
import blendkit as bk  # noqa: E402

RAIZ = Path(__file__).resolve().parents[2]
TEXTURAS = bk.POLYHAVEN / "texturas"
FPS = 24
PERIODO = 8 * FPS  # bucle de 8 s

# Cámara: un poco por encima del pedestal y mirándolo de frente, como en la imagen (retrato: la columna central de la
# pantalla). `capas.py` exporta estos datos para que Three.js ponga su cámara igual.
CAMARA = (0.0, -17.0, 3.25)
OBJETIVO = (0.0, 0.0, 2.0)
LENTE = 38.0  # mm, con sensor vertical de 24 mm (35° de campo vertical)
ANCHO, ALTO = 1000, 1125

# Pedestal central (metros): base, cuerpo y plato de proyección. El asset se apoya en ALTURA_PEDESTAL.
BASE_R, BASE_H = 2.25, 0.2
CUERPO_R, CUERPO_H = 1.95, 0.48
PLATO_R, PLATO_H = 1.72, 0.1
ALTURA_PEDESTAL = BASE_H + CUERPO_H + PLATO_H
# Pedestales laterales: (clave, posición, color del aro). Vacíos y con el aro neutro (el del central): nada del render
# depende del estudio; la web pone encima el asset real y tiñe el aro con su fase.
ARO_NEUTRO = 0x7B8BFF
LATERALES = [
    ("izquierda-delante", (-4.35, 1.2), ARO_NEUTRO),
    ("izquierda-detras", (-2.9, 4.6), ARO_NEUTRO),
    ("derecha-detras", (3.0, 4.4), ARO_NEUTRO),
    ("derecha-delante", (4.45, 1.4), ARO_NEUTRO),
]
LATERAL_R, LATERAL_H = 0.86, 1.02
CENTRO_INDICE = 5  # índice de la máscara del pedestal central (los laterales son 1–4)
# Rotonda
RADIO_COLUMNAS = 10.5
RADIO_MURO = 12.6
ALTO_COLUMNA = 9.0


# ---------- Materiales ----------


def pbr(nombre: str, textura: str, escala: float = 1.0, oscuro: float = 1.0, rugosidad=(0.0, 1.0), capa: float = 0.0,
        tinte: int | None = None):
    """Material PBR de Poly Haven con proyección de caja en coordenadas de objeto (vale para cualquier malla, sin UV).
    `oscuro` multiplica el color; `rugosidad` reescala el mapa (pulido = rango bajo); `capa`, barniz encima."""
    m = bpy.data.materials.new(nombre)
    n, l = m.node_tree.nodes, m.node_tree.links
    p = n["Principled BSDF"]
    coord = n.new("ShaderNodeTexCoord")
    mapa = n.new("ShaderNodeMapping")
    mapa.inputs["Scale"].default_value = (escala, escala, escala)
    l.new(coord.outputs["Object"], mapa.inputs["Vector"])

    def imagen(mapa_nombre: str, color: bool):
        t = n.new("ShaderNodeTexImage")
        t.image = bpy.data.images.load(str(TEXTURAS / textura / f"{textura}_{mapa_nombre}_2k.jpg"), check_existing=True)
        t.image.colorspace_settings.name = "sRGB" if color else "Non-Color"
        t.projection = "BOX"
        t.projection_blend = 0.25
        l.new(mapa.outputs["Vector"], t.inputs["Vector"])
        return t

    diff = imagen("diff", True)
    mult = n.new("ShaderNodeMix")
    mult.data_type = "RGBA"
    mult.blend_type = "MULTIPLY"
    mult.inputs["Factor"].default_value = 1.0
    l.new(diff.outputs["Color"], mult.inputs["A"])
    gris = oscuro
    mult.inputs["B"].default_value = bk.rgb(tinte) if tinte is not None else (gris, gris, gris, 1)
    if tinte is not None:
        ajuste = n.new("ShaderNodeMix")
        ajuste.data_type = "RGBA"
        ajuste.blend_type = "MULTIPLY"
        ajuste.inputs["Factor"].default_value = 1.0
        ajuste.inputs["B"].default_value = (oscuro, oscuro, oscuro, 1)
        l.new(mult.outputs["Result"], ajuste.inputs["A"])
        l.new(ajuste.outputs["Result"], p.inputs["Base Color"])
    else:
        l.new(mult.outputs["Result"], p.inputs["Base Color"])
    rug = imagen("rough", False)
    rango = n.new("ShaderNodeMapRange")
    rango.inputs["To Min"].default_value, rango.inputs["To Max"].default_value = rugosidad
    l.new(rug.outputs["Color"], rango.inputs["Value"])
    l.new(rango.outputs["Result"], p.inputs["Roughness"])
    nor = imagen("nor_gl", False)
    nm = n.new("ShaderNodeNormalMap")
    nm.inputs["Strength"].default_value = 0.35
    l.new(nor.outputs["Color"], nm.inputs["Color"])
    l.new(nm.outputs["Normal"], p.inputs["Normal"])
    if capa:
        p.inputs["Coat Weight"].default_value = capa
        p.inputs["Coat Roughness"].default_value = 0.09
    return m


def anillos_proyector(nombre: str, color: int, fuerza: float):
    """Plato del pedestal: círculos concéntricos que brillan, más intensos hacia el borde (como en la imagen)."""
    m = bpy.data.materials.new(nombre)
    n, l = m.node_tree.nodes, m.node_tree.links
    p = n["Principled BSDF"]
    p.inputs["Base Color"].default_value = bk.rgb(0x0A0D16)
    p.inputs["Roughness"].default_value = 0.18
    p.inputs["Metallic"].default_value = 0.6
    coord = n.new("ShaderNodeTexCoord")
    sep = n.new("ShaderNodeSeparateXYZ")
    l.new(coord.outputs["Object"], sep.inputs["Vector"])
    r = n.new("ShaderNodeMath")
    r.operation = "LENGTH" if False else "ADD"
    # radio = sqrt(x² + y²)
    x2 = n.new("ShaderNodeMath")
    x2.operation = "MULTIPLY"
    l.new(sep.outputs["X"], x2.inputs[0])
    l.new(sep.outputs["X"], x2.inputs[1])
    y2 = n.new("ShaderNodeMath")
    y2.operation = "MULTIPLY"
    l.new(sep.outputs["Y"], y2.inputs[0])
    l.new(sep.outputs["Y"], y2.inputs[1])
    l.new(x2.outputs[0], r.inputs[0])
    l.new(y2.outputs[0], r.inputs[1])
    raiz = n.new("ShaderNodeMath")
    raiz.operation = "SQRT"
    l.new(r.outputs[0], raiz.inputs[0])
    # Bandas: seno del radio, afilado
    escala = n.new("ShaderNodeMath")
    escala.operation = "MULTIPLY"
    escala.inputs[1].default_value = 26.0
    l.new(raiz.outputs[0], escala.inputs[0])
    seno = n.new("ShaderNodeMath")
    seno.operation = "SINE"
    l.new(escala.outputs[0], seno.inputs[0])
    afilar = n.new("ShaderNodeMapRange")
    afilar.inputs["From Min"].default_value = 0.82
    afilar.inputs["From Max"].default_value = 1.0
    l.new(seno.outputs[0], afilar.inputs["Value"])
    # Más brillo hacia el borde
    borde = n.new("ShaderNodeMapRange")
    borde.inputs["From Min"].default_value = 0.2
    borde.inputs["From Max"].default_value = PLATO_R
    borde.inputs["To Min"].default_value = 0.25
    borde.inputs["To Max"].default_value = 1.0
    l.new(raiz.outputs[0], borde.inputs["Value"])
    mezcla = n.new("ShaderNodeMath")
    mezcla.operation = "MULTIPLY"
    l.new(afilar.outputs["Result"], mezcla.inputs[0])
    l.new(borde.outputs["Result"], mezcla.inputs[1])
    fuerza_n = n.new("ShaderNodeMath")
    fuerza_n.operation = "MULTIPLY"
    fuerza_n.inputs[1].default_value = fuerza
    l.new(mezcla.outputs[0], fuerza_n.inputs[0])
    p.inputs["Emission Color"].default_value = bk.rgb(color)
    l.new(fuerza_n.outputs[0], p.inputs["Emission Strength"])
    return m


def volumen_haz(nombre: str, color: int, densidad: float):
    m = bpy.data.materials.new(nombre)
    n, l = m.node_tree.nodes, m.node_tree.links
    n.remove(n["Principled BSDF"])
    v = n.new("ShaderNodeVolumePrincipled")
    v.inputs["Color"].default_value = bk.rgb(color)
    v.inputs["Density"].default_value = densidad
    v.inputs["Anisotropy"].default_value = 0.55  # la luz se ve más mirando hacia ella
    l.new(v.outputs[0], n["Material Output"].inputs["Volume"])
    return m


def tela_estandarte(nombre: str, semilla: int):
    """Estandarte violeta con borde dorado y emblema (estrella de ocho puntas en un círculo), generado con numpy."""
    w, h = 256, 768
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    px = np.zeros((h, w, 4), np.float32)
    base = np.array(bk.rgb(0x3A1C6E)[:3])
    oro = np.array(bk.rgb(0xC9A04A)[:3])
    # Tejido: variación suave vertical
    rng = np.random.default_rng(semilla)
    ruido = rng.normal(0, 0.04, (h, 1, 1)).astype(np.float32)
    px[..., :3] = base * (0.85 + ruido + 0.15 * np.sin(xx / 9.0)[..., None] * 0.2)
    borde = (xx < 10) | (xx > w - 11) | (yy > h - 12) | (yy < 8)
    px[borde, :3] = oro * 0.9
    filo = ((xx > 18) & (xx < 22)) | ((xx > w - 23) & (xx < w - 19))
    px[filo & (yy < h - 30), :3] = oro * 0.6
    # Emblema
    cx, cy = w / 2, h * 0.38
    dx, dy = xx - cx, yy - cy
    r = np.hypot(dx, dy)
    a = np.arctan2(dy, dx)
    aro = (np.abs(r - 78) < 5)
    estrella = r < (34 + 32 * np.abs(np.cos(4 * a)) ** 6)
    centro = r < 12
    px[aro | estrella, :3] = oro
    px[centro, :3] = base * 0.6
    # Punta de flecha abajo (corte en V del estandarte)
    px[..., 3] = 1
    img = bpy.data.images.new(nombre, w, h, alpha=True)
    img.pixels = px[::-1].ravel()
    img.pack()
    m = bpy.data.materials.new(nombre)
    n, l = m.node_tree.nodes, m.node_tree.links
    p = n["Principled BSDF"]
    t = n.new("ShaderNodeTexImage")
    t.image = img
    l.new(t.outputs["Color"], p.inputs["Base Color"])
    p.inputs["Roughness"].default_value = 0.85
    p.inputs["Sheen Weight"].default_value = 0.6
    p.inputs["Sheen Tint"].default_value = (0.7, 0.55, 1.0, 1)
    # El oro brilla un poco con las velas
    sep = n.new("ShaderNodeSeparateColor")
    l.new(t.outputs["Color"], sep.inputs["Color"])
    metal = n.new("ShaderNodeMapRange")
    metal.inputs["From Min"].default_value = 0.2
    metal.inputs["From Max"].default_value = 0.35
    l.new(sep.outputs["Red"], metal.inputs["Value"])
    l.new(metal.outputs["Result"], p.inputs["Metallic"])
    return m


class Mats:
    def __init__(self) -> None:
        self.suelo = pbr("granito", "granite_tile_03", escala=0.12, oscuro=0.06, rugosidad=(0.18, 0.32), capa=0.3,
                         tinte=0x8A90B0)
        self.muro = pbr("muro", "castle_brick_07", escala=0.22, oscuro=0.22, rugosidad=(0.6, 1.0), tinte=0x8C86A8)
        self.piedra = pbr("piedra", "medieval_blocks_03", escala=0.35, oscuro=0.3, rugosidad=(0.45, 0.9),
                          tinte=0x9A93B5)
        self.metal_pedestal = bk.principled("metal_pedestal", 0x10131C, rough=0.22, metal=0.85, coat=0.6)
        self.piedra_pulida = bk.principled("piedra_pulida", 0x0C0E15, rough=0.12, metal=0.2, coat=1.0)
        self.oro = bk.principled("oro", 0xB08A3C, rough=0.3, metal=1.0)
        self.ventana = bk.emisivo("ventana", 0x2238B0, 0.9)
        self.techo = bk.principled("techo", 0x05060A, rough=0.9)
        self.cera = bk.principled("cera", 0xE8DCC0, rough=0.5)
        self.llama = bk.emisivo("llama", 0xFFB45A, 18.0)
        self.polvo = bk.emisivo("polvo", 0xBFD4FF, 2.2)
        self.haz = volumen_haz("haz", 0xA9C4FF, 0.05)
        self.plato = anillos_proyector("plato", 0x4F7BFF, 6.0)


# ---------- Geometría ----------


def aro_neon(nombre: str, radio: float, z: float, grosor: float, color: int, fuerza: float, col, centro=(0, 0),
             indice: int = 0):
    bpy.ops.mesh.primitive_torus_add(major_radius=radio, minor_radius=grosor, major_segments=96, minor_segments=8,
                                     location=(centro[0], centro[1], z))
    o = bpy.context.active_object
    o.name = nombre
    o.data.materials.append(bk.emisivo(f"{nombre}_neon", color, fuerza))
    o.pass_index = indice
    bk.mover(o, col)
    return o


def pedestal_central(m: Mats, col):
    bk.cilindro("pedestal_base", BASE_R, BASE_H, (0, 0, BASE_H / 2), m.piedra_pulida, col, lados=96)
    cuerpo = bk.cilindro("pedestal_cuerpo", CUERPO_R, CUERPO_H, (0, 0, BASE_H + CUERPO_H / 2), m.metal_pedestal, col,
                         lados=96)
    b = cuerpo.modifiers.new("canto", "BEVEL")
    b.width, b.segments = 0.03, 2
    plato = bk.cilindro("pedestal_plato", PLATO_R, PLATO_H, (0, 0, BASE_H + CUERPO_H + PLATO_H / 2), m.metal_pedestal,
                        col, lados=96)
    plato.data.materials.clear()
    plato.data.materials.append(m.metal_pedestal)
    plato.data.materials.append(m.plato)
    # La cara de arriba del plato lleva los círculos de proyección
    for p in plato.data.polygons:
        if p.normal.z > 0.9:
            p.material_index = 1
    plato.pass_index = CENTRO_INDICE
    # Aros: borde de la base, borde del cuerpo (el más brillante) y borde del plato
    aro_neon("aro_base", BASE_R - 0.02, BASE_H, 0.016, 0x6A5CFF, 7, col, indice=CENTRO_INDICE)
    aro_neon("aro_cuerpo", CUERPO_R + 0.01, BASE_H + CUERPO_H - 0.03, 0.02, 0x7B8BFF, 12, col, indice=CENTRO_INDICE)
    aro_neon("aro_plato", PLATO_R + 0.005, ALTURA_PEDESTAL - 0.01, 0.014, 0x5CA8FF, 10, col, indice=CENTRO_INDICE)
    # Paneles verticales del cuerpo: ranuras de luz tenue (dan volumen al cilindro, como en la imagen)
    for k in range(24):
        a = 2 * math.pi * k / 24
        x, y = (CUERPO_R + 0.004) * math.cos(a), (CUERPO_R + 0.004) * math.sin(a)
        r = bk.caja(f"ranura_{k}", (0.012, 0.012, CUERPO_H * 0.62), (x, y, BASE_H + CUERPO_H * 0.45), m.metal_pedestal,
                    col, rot_z=a)
        r.data.materials.clear()
        r.data.materials.append(bk.emisivo(f"ranura_{k}_neon", 0x2A3270, 0.8))
        r.pass_index = CENTRO_INDICE


def pedestal_lateral(i: int, clave: str, pos, color: int, m: Mats, col):
    x, y = pos
    bk.cilindro(f"lat_{clave}_base", LATERAL_R + 0.18, 0.14, (x, y, 0.07), m.piedra_pulida, col, lados=64)
    c = bk.cilindro(f"lat_{clave}", LATERAL_R, LATERAL_H - 0.14, (x, y, 0.14 + (LATERAL_H - 0.14) / 2),
                    m.metal_pedestal, col, lados=64)
    b = c.modifiers.new("canto", "BEVEL")
    b.width, b.segments = 0.02, 2
    aro_neon(f"lat_{clave}_aro", LATERAL_R + 0.01, LATERAL_H - 0.02, 0.018, color, 14, col, (x, y), indice=i)
    aro_neon(f"lat_{clave}_aro_bajo", LATERAL_R + 0.19, 0.14, 0.012, color, 5, col, (x, y), indice=i)
    # Luz del aro sobre el plato vacío (el asset que pone la web lleva su propia luz)
    luz = bpy.data.lights.new(f"lat_{clave}_luz", "POINT")
    luz.color = bk.rgb(color)[:3]
    luz.energy = 140
    luz.shadow_soft_size = 0.6
    o = bpy.data.objects.new(f"lat_{clave}_luz", luz)
    o.location = (x, y - 0.6, LATERAL_H + 0.15)
    col.objects.link(o)


def vela(nombre: str, pos, m: Mats, col, semilla: int):
    """Vela con llama y luz que titila en bucle (valores aleatorios que cierran el periodo en el mismo valor)."""
    x, y, z = pos
    bk.cilindro(f"{nombre}_cera", 0.035, 0.22, (x, y, z + 0.11), m.cera, col, lados=12)
    bpy.ops.mesh.primitive_uv_sphere_add(radius=0.022, location=(x, y, z + 0.26), segments=10, ring_count=6)
    llama = bpy.context.active_object
    llama.name = f"{nombre}_llama"
    llama.scale = (1, 1, 1.9)
    llama.data.materials.append(m.llama)
    bk.mover(llama, col)
    luz = bpy.data.lights.new(f"{nombre}_luz", "POINT")
    luz.color = bk.rgb(0xFFA24A)[:3]
    luz.shadow_soft_size = 0.05
    o = bpy.data.objects.new(f"{nombre}_luz", luz)
    o.location = (x, y, z + 0.3)
    col.objects.link(o)
    r = random.Random(semilla)
    valores = [r.uniform(28, 46) for _ in range(PERIODO // 4)]
    for k, v in enumerate(valores + valores[:1]):
        luz.energy = v
        luz.keyframe_insert("energy", frame=1 + 4 * k)
    bk._lineal_y_ciclico(luz)


def rotonda(m: Mats, lib: bk.Biblioteca, col):
    # Suelo de granito pulido
    bpy.ops.mesh.primitive_circle_add(vertices=128, radius=RADIO_MURO + 0.5, fill_type="NGON", location=(0, 0, 0))
    suelo = bpy.context.active_object
    suelo.name = "suelo"
    suelo.data.materials.append(m.suelo)
    bk.mover(suelo, col)
    # Muro curvo (solo la mitad de atrás y los lados: la cámara mira hacia +Y)
    bpy.ops.mesh.primitive_cylinder_add(vertices=128, radius=RADIO_MURO, depth=16, location=(0, 0, 8), end_fill_type="NOTHING")
    muro = bpy.context.active_object
    muro.name = "muro"
    muro.data.materials.append(m.muro)
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(muro.data)
    # Fuera la parte de delante: la cámara está más lejos que el muro y lo vería por detrás
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().y < -3.0], context="FACES")
    for f in bm.faces:
        f.normal_flip()
    bm.to_mesh(muro.data)
    bm.free()
    bk.mover(muro, col)
    # Techo con óculo
    bpy.ops.mesh.primitive_circle_add(vertices=128, radius=RADIO_MURO + 0.5, fill_type="NGON", location=(0, 0, 15.5))
    techo = bpy.context.active_object
    techo.name = "techo"
    techo.data.materials.append(m.techo)
    bk.mover(techo, col)
    # Columnas en la mitad de atrás (de -110° a 110° respecto a +Y), con basa, capitel y una vela en una repisa
    angulos = [math.radians(a) for a in range(-112, 113, 16)]
    for k, a in enumerate(angulos):
        x, y = RADIO_COLUMNAS * math.sin(a), RADIO_COLUMNAS * math.cos(a)
        c = bk.cilindro(f"columna_{k}", 0.42, ALTO_COLUMNA, (x, y, ALTO_COLUMNA / 2), m.piedra, col, lados=24)
        c.modifiers.new("acanalado", "BEVEL").width = 0.0
        bk.caja(f"basa_{k}", (1.1, 1.1, 0.5), (x, y, 0.25), m.piedra, col, rot_z=-a, bisel=0.04)
        bk.caja(f"capitel_{k}", (1.15, 1.15, 0.4), (x, y, ALTO_COLUMNA - 0.2), m.piedra, col, rot_z=-a, bisel=0.04)
        # Repisa con vela hacia el centro de la sala, y otra arriba (la fila de luces pequeñas de la imagen)
        dentro = Vector((-math.sin(a), -math.cos(a), 0))
        for h, sem in ((2.9, k), (6.2, k + 50)):
            p = Vector((x, y, h)) + dentro * 0.55
            bk.caja(f"repisa_{k}_{h}", (0.3, 0.3, 0.06), p, m.oro, col, rot_z=-a)
            vela(f"vela_{k}_{h}", (p.x, p.y, h + 0.03), m, col, sem)
    # Arcos entre columnas (arcada), a la altura de los capiteles
    for k in range(len(angulos) - 1):
        a0, a1 = angulos[k], angulos[k + 1]
        p0 = Vector((RADIO_COLUMNAS * math.sin(a0), RADIO_COLUMNAS * math.cos(a0), ALTO_COLUMNA))
        p1 = Vector((RADIO_COLUMNAS * math.sin(a1), RADIO_COLUMNAS * math.cos(a1), ALTO_COLUMNA))
        centro = (p0 + p1) / 2
        radio = (p1 - p0).length / 2
        eje = (p1 - p0).normalized()
        puntos = []
        for s in range(17):
            t = math.pi * s / 16
            puntos.append(centro - eje * radio * math.cos(t) + Vector((0, 0, radio * 0.9 * math.sin(t))))
        curva = bpy.data.curves.new(f"arco_{k}", "CURVE")
        curva.dimensions = "3D"
        curva.bevel_depth = 0.22
        curva.bevel_resolution = 1
        sp = curva.splines.new("POLY")
        sp.points.add(len(puntos) - 1)
        for pt, v in zip(sp.points, puntos):
            pt.co = (v.x, v.y, v.z, 1)
        o = bpy.data.objects.new(f"arco_{k}", curva)
        curva.materials.append(m.piedra)
        col.objects.link(o)
        # Entre cada par de columnas: ventana gótica con luz azul en el muro y un estandarte delante (alternos)
        medio = (a0 + a1) / 2
        if abs(math.degrees(medio)) < 72:
            ex, ey = (RADIO_COLUMNAS + 0.6) * math.sin(medio), (RADIO_COLUMNAS + 0.6) * math.cos(medio)
            estandarte(f"estandarte_{k}", (ex, ey), medio, m, col, k)
        else:
            wx, wy = (RADIO_MURO - 0.05) * math.sin(medio), (RADIO_MURO - 0.05) * math.cos(medio)
            ventana(f"ventana_{k}", (wx, wy), medio, m, col)
    # Cornisa alta (anillo) sobre la arcada
    bpy.ops.mesh.primitive_torus_add(major_radius=RADIO_COLUMNAS + 0.3, minor_radius=0.3, location=(0, 0, ALTO_COLUMNA + 2.6),
                                     major_segments=128, minor_segments=8)
    cornisa = bpy.context.active_object
    cornisa.name = "cornisa"
    cornisa.data.materials.append(m.piedra)
    bk.mover(cornisa, col)


def ventana(nombre: str, pos, angulo: float, m: Mats, col):
    """Ventana gótica alta: rectángulo con remate apuntado, emisiva azul (luz de luna), pegada al muro."""
    import bmesh

    ancho, alto, z0 = 1.1, 4.2, 3.0
    puntos = [(-ancho / 2, 0), (ancho / 2, 0), (ancho / 2, alto)]
    for s in range(1, 12):
        t = s / 12
        # Arco apuntado: dos arcos que se cruzan arriba
        a = math.pi * t
        puntos.append((ancho / 2 * math.cos(a), alto + 0.9 * math.sin(a) * (1 - 0.35 * abs(math.cos(a)))))
    puntos.append((-ancho / 2, alto))
    malla = bpy.data.meshes.new(nombre)
    bm = bmesh.new()
    vs = [bm.verts.new((x, 0, z0 + z)) for x, z in puntos]
    bm.faces.new(vs)
    bm.to_mesh(malla)
    bm.free()
    o = bpy.data.objects.new(nombre, malla)
    o.location = (pos[0], pos[1], 0)
    o.rotation_euler = (0, 0, -angulo)
    malla.materials.append(m.ventana)
    col.objects.link(o)
    # Parteluz y tracería oscura delante
    bk.caja(f"{nombre}_parteluz", (0.08, 0.06, alto + 0.6), (pos[0], pos[1], z0 + (alto + 0.6) / 2), m.piedra, col,
            rot_z=-angulo)
    for h in (1.4, 2.8):
        bk.caja(f"{nombre}_barra_{h}", (ancho, 0.05, 0.06), (pos[0], pos[1], z0 + h), m.piedra, col, rot_z=-angulo)


def estandarte(nombre: str, pos, angulo: float, m: Mats, col, k: int):
    """Estandarte colgado de una barra dorada; ondea un poco (desplazamiento por una textura que da una vuelta por
    periodo: el bucle cierra sin salto). Arriba queda quieto (grupo de vértices)."""
    ancho, alto, arriba = 1.35, 4.6, 8.0
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=12, y_subdivisions=40, size=1, location=(0, 0, 0))
    o = bpy.context.active_object
    o.name = nombre
    for v in o.data.vertices:
        x, y = v.co.x, v.co.y  # -0.5..0.5
        # Corte en V abajo
        z = (y + 0.5) * alto
        corte = 0.35 * (1 - abs(x) * 2)
        z = max(z, corte) if y < -0.45 else z
        v.co = (x * ancho, 0, arriba - alto + z)
    grupo = o.vertex_groups.new(name="peso")
    for v in o.data.vertices:
        grupo.add([v.index], max(0.0, min(1.0, (arriba - v.co.z) / alto)) ** 1.5, "REPLACE")
    tex = bpy.data.textures.new(f"{nombre}_viento", "CLOUDS")
    tex.noise_scale = 1.6
    guia_padre = bpy.data.objects.new(f"{nombre}_giro", None)
    col.objects.link(guia_padre)
    guia = bpy.data.objects.new(f"{nombre}_guia", None)
    guia.parent = guia_padre
    guia.location = (0.8, 0, 0)
    col.objects.link(guia)
    guia_padre.rotation_euler = (0, 0, k * 0.7)
    bk.ciclico(guia_padre, 2, k * 0.7, k * 0.7 + 2 * math.pi, PERIODO, ruta="rotation_euler")
    d = o.modifiers.new("ondear", "DISPLACE")
    d.texture = tex
    d.texture_coords = "OBJECT"
    d.texture_coords_object = guia
    d.direction = "Y"
    d.strength = 0.18
    d.mid_level = 0.5
    d.vertex_group = "peso"
    o.modifiers.new("suave", "SUBSURF").levels = 1
    o.data.materials.append(tela_estandarte(f"{nombre}_tela", k))
    for p in o.data.polygons:
        p.use_smooth = True
    o.location = (pos[0], pos[1], 0)
    o.rotation_euler = (0, 0, -angulo)
    bk.mover(o, col)
    barra = bk.caja(f"{nombre}_barra", (ancho + 0.3, 0.06, 0.06), (pos[0], pos[1], arriba + 0.05), m.oro, col,
                    rot_z=-angulo)
    return o, barra


def haz_y_polvo(m: Mats, col):
    """Foco desde el óculo sobre el pedestal, con su cono de volumen (solo ahí: barato) y motas de polvo que giran
    despacio dentro (cada una da una vuelta entera por periodo)."""
    arriba, abajo = 15.4, ALTURA_PEDESTAL
    luz = bpy.data.lights.new("foco", "SPOT")
    luz.energy = 6000
    luz.color = bk.rgb(0xC8D8FF)[:3]
    luz.spot_size = math.radians(12)
    luz.spot_blend = 0.55
    luz.shadow_soft_size = 0.35
    o = bpy.data.objects.new("foco", luz)
    o.location = (0, 0, arriba)
    col.objects.link(o)
    # Cono de volumen
    radio_abajo = math.tan(math.radians(6)) * (arriba - abajo) + 0.25
    bpy.ops.mesh.primitive_cone_add(vertices=64, radius1=radio_abajo, radius2=0.45, depth=arriba - abajo,
                                    location=(0, 0, (arriba + abajo) / 2))
    cono = bpy.context.active_object
    cono.name = "haz"
    cono.data.materials.append(m.haz)
    cono.visible_shadow = False
    bk.mover(cono, col)
    r = random.Random(3)
    for k in range(90):
        h = r.uniform(abajo + 0.4, arriba - 2.0)
        rmax = math.tan(math.radians(6)) * (arriba - h) + 0.2
        rad = r.uniform(0.1, rmax * 0.9)
        padre = bpy.data.objects.new(f"polvo_giro_{k}", None)
        padre.location = (r.uniform(-0.3, 0.3), r.uniform(-0.3, 0.3), h)
        padre.rotation_euler = (r.uniform(-0.3, 0.3), r.uniform(-0.3, 0.3), r.uniform(0, 2 * math.pi))
        col.objects.link(padre)
        bpy.ops.mesh.primitive_ico_sphere_add(radius=r.uniform(0.006, 0.014), subdivisions=1, location=(rad, 0, 0))
        mota = bpy.context.active_object
        mota.name = f"polvo_{k}"
        mota.data.materials.append(m.polvo)
        mota.parent = padre
        bk.mover(mota, col)
        sentido = 1 if k % 2 else -1
        a0 = padre.rotation_euler[2]
        bk.ciclico(padre, 2, a0, a0 + sentido * 2 * math.pi, PERIODO, ruta="rotation_euler")


def luces_sala(col):
    """Relleno frío desde arriba a los lados (las columnas se ven azuladas) y un contraluz violeta detrás."""
    for nombre, pos, color, energia, tam in (
        ("relleno_izq", (-7, -2, 9), 0x4060FF, 380, 5.0),
        ("relleno_der", (7, -2, 9), 0x5A4CFF, 380, 5.0),
        ("contraluz", (0, 9, 6), 0x7B5CFF, 700, 6.0),
        ("frente", (0, -9, 6), 0x8090C0, 260, 4.0),
    ):
        luz = bpy.data.lights.new(nombre, "AREA")
        luz.color = bk.rgb(color)[:3]
        luz.energy = energia
        luz.size = tam
        o = bpy.data.objects.new(nombre, luz)
        o.location = pos
        bk.apuntar(o, (0, 0, 1.5))
        col.objects.link(o)


def mundo():
    w = bpy.data.worlds.new("noche")
    bpy.context.scene.world = w
    w.node_tree.nodes["Background"].inputs["Color"].default_value = bk.rgb(0x05070F)
    w.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.4


def camara():
    cam = bpy.data.cameras.new("camara")
    cam.lens = LENTE
    cam.sensor_fit = "VERTICAL"
    cam.sensor_height = 24
    o = bpy.data.objects.new("camara", cam)
    bpy.context.scene.collection.objects.link(o)
    o.location = CAMARA
    bk.apuntar(o, OBJETIVO)
    cam.dof.use_dof = True
    cam.dof.focus_distance = (Vector(CAMARA) - Vector((0, 0, ALTURA_PEDESTAL + 0.8))).length
    cam.dof.aperture_fstop = 1.6
    bpy.context.scene.camera = o
    return o


def render(muestras: int, ancho: int, alto: int):
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == "OPTIX"
    s.cycles.device = "GPU"
    s.cycles.samples = muestras
    s.cycles.use_denoising = True
    s.cycles.denoiser = "OPTIX"
    s.render.use_persistent_data = True
    s.cycles.max_bounces = 6
    s.cycles.volume_bounces = 1
    s.cycles.volume_step_rate = 2.0
    s.cycles.sample_clamp_indirect = 6
    s.cycles.texture_limit_render = "2048"
    s.render.resolution_x, s.render.resolution_y = ancho, alto
    s.render.fps = FPS
    s.frame_start, s.frame_end = 1, PERIODO
    s.view_settings.view_transform = "Khronos PBR Neutral"
    s.view_settings.look = "None"
    s.view_settings.exposure = 0.0
    ng = bpy.data.node_groups.new("posproceso", "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    capas = ng.nodes.new("CompositorNodeRLayers")
    brillo = ng.nodes.new("CompositorNodeGlare")
    brillo.inputs["Type"].default_value = "Bloom"
    brillo.inputs["Quality"].default_value = "High"
    brillo.inputs["Threshold"].default_value = 1.0
    brillo.inputs["Strength"].default_value = 0.9
    brillo.inputs["Size"].default_value = 0.7
    salida = ng.nodes.new("NodeGroupOutput")
    ng.links.new(capas.outputs["Image"], brillo.inputs["Image"])
    ng.links.new(brillo.outputs["Image"], salida.inputs[0])
    s.compositing_node_group = ng


def construir(rapido: bool = False):
    bk.limpiar()
    m = Mats()
    lib = bk.Biblioteca()
    sala = bk.coleccion("sala")
    rotonda(m, lib, sala)
    pedestales = bk.coleccion("pedestales")
    pedestal_central(m, pedestales)
    for i, (clave, pos, color) in enumerate(LATERALES, start=1):
        pedestal_lateral(i, clave, pos, color, m, pedestales)
    haz_y_polvo(m, bk.coleccion("haz"))
    luces_sala(bk.coleccion("luces"))
    mundo()
    camara()
    return m


def argumentos() -> dict:
    a = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    out = {"muestras": "64", "ancho": str(ANCHO), "alto": str(ALTO), "fotograma": "1"}
    i = 0
    while i < len(a):
        tiene_valor = i + 1 < len(a) and not a[i + 1].startswith("--")
        out[a[i].lstrip("-")] = a[i + 1] if tiene_valor else "1"
        i += 2 if tiene_valor else 1
    return out


if __name__ == "__main__":
    a = argumentos()
    construir(rapido="rapido" in a)
    render(int(a["muestras"]), int(a["ancho"]), int(a["alto"]))
    bpy.context.scene.frame_set(int(a["fotograma"]))
    if "guardar" in a:
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(a["guardar"]).resolve()))
    if "vista" in a:
        bpy.context.scene.render.filepath = str(Path(a["vista"]).resolve())
        bpy.ops.render.render(write_still=True)
