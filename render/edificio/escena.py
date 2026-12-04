"""Pantalla 9 · El edificio del estudio (ADR 0017). Construye la escena en Blender y la renderiza con Cycles.

    blender -b --factory-startup -P render/edificio/escena.py -- --vista salida.png [--muestras 64] [--ancho 1600]
    blender -b --factory-startup -P render/edificio/escena.py -- --guardar render/salida/edificio.blend

Una planta por zona de la matriz de permisos (`app/permissions.py`, `ZONES`), de abajo arriba: QA, Arte, Programación,
LiveOps y Producción, con el neón de su departamento (los mismos colores que `DEPARTMENT_COLOR` de la web). Azotea con
el cartel «GMS · Estudio Cronos», antena de celosía y parabólica; plaza con árboles; ciudad de noche al fondo; ascensor
de cristal en la fachada.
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

# ---------- Medidas (metros) ----------
ANCHO, FONDO = 24.0, 16.0  # forjado
VUELO = 1.5  # balcón: del cristal al borde del forjado
ALTO_PLANTA = 4.2
LOSA = 0.45
PLAZA = 0.6  # la plaza está elevada
FPS = 24
PERIODO = 8 * FPS  # bucle de 8 s

# De abajo arriba, como el ascensor (planta 0 = QA). Colores = DEPARTMENT_COLOR de apps/web/src/scene/building.ts
PLANTAS = [
    ("qa", "QA", 0xD16BFF),
    ("arte", "Arte", 0x4F9DFF),
    ("programacion", "Programación", 0x3EE08F),
    ("liveops", "LiveOps", 0xFF5FA2),
    ("produccion", "Producción", 0xA66BFF),
]
# El ambiente de dentro (no el neón): como en la imagen asentada
AMBIENTE = {"qa": 0xE07BFF, "arte": 0x52C8FF, "programacion": 0x5CF29A, "liveops": 0xFF7AA8, "produccion": 0xFFB36B}
# Cámara: el ángulo y el encuadre de la imagen asentada (ajustados superponiendo el render a 09-equipo-*.png)
CAMARA = (-8.0, -40.0, 27.0)
OBJETIVO = (0.4, 0.0, 12.6)
LENTE = 30.0
ASCENSOR = Vector((-ANCHO / 2 - 1.9, -FONDO / 2 + 3.2, 0))  # torre de cristal pegada a la fachada izquierda


RADIO = 1.6  # esquinas redondeadas de los forjados


def aro(nombre: str, ancho: float, fondo: float, radio: float, z: float, grosor: float, mat, col, alto: float = 0.0):
    """Contorno redondeado del forjado: tubo de neón (`grosor`) o, con `alto`, banda vertical maciza (frente del
    balcón, peto de la azotea) de `grosor` de espesor."""
    hx, hy = ancho / 2 - radio, fondo / 2 - radio
    curva = bpy.data.curves.new(nombre, "CURVE")
    curva.dimensions = "3D"
    if alto:
        curva.extrude = alto / 2
    else:
        curva.bevel_depth = grosor
        curva.bevel_resolution = 2
    sp = curva.splines.new("POLY")
    puntos = []
    for cx, cy, a0 in ((hx, hy, 0), (-hx, hy, 90), (-hx, -hy, 180), (hx, -hy, 270)):
        for k in range(9):
            a = math.radians(a0 + 90 * k / 8)
            puntos.append((cx + radio * math.cos(a), cy + radio * math.sin(a), z))
    sp.points.add(len(puntos) - 1)
    for p, (x, y, zz) in zip(sp.points, puntos):
        p.co = (x, y, zz, 1)
    sp.use_cyclic_u = True
    o = bpy.data.objects.new(nombre, curva)
    curva.materials.append(mat)
    col.objects.link(o)
    if alto:
        o.modifiers.new("espesor", "SOLIDIFY").thickness = grosor
    return o


def base(i: int) -> float:
    return PLAZA + i * ALTO_PLANTA


TECHO = base(len(PLANTAS))
rng = random.Random(7)


# ---------- Texturas de pantallas (generadas: deterministas, sin archivos) ----------


def pantalla_img(nombre: str, color: int, tipo: str, semilla: int, w: int = 256, h: int = 160):
    """Contenido de pantalla verosímil a esta distancia: editor de código, arte (lienzo y paletas), gráficas, tablas."""
    r = random.Random(semilla)
    c = np.array(bk.rgb(color)[:3])
    px = np.zeros((h, w, 4), dtype=np.float32)
    px[..., :3] = (0.015, 0.02, 0.035)
    px[..., 3] = 1
    px[: h // 10, :, :3] = c * 0.35  # barra de título
    if tipo == "codigo":
        y = h // 10 + 6
        while y < h - 4:
            x = 8 + r.randint(0, 4) * 10
            largo = r.randint(20, w - x - 8)
            tono = r.choice([c, np.array((0.8, 0.8, 0.85)), np.array((0.9, 0.6, 0.2)), np.array((0.3, 0.7, 1.0))])
            px[y : y + 3, x : x + largo, :3] = tono * r.uniform(0.5, 1.0)
            y += 7
    elif tipo == "arte":
        cx, cy = w * 0.45, h * 0.55
        yy, xx = np.mgrid[0:h, 0:w]
        d = np.hypot(xx - cx, (yy - cy) * 1.3)
        px[..., :3] += np.clip(1 - d / (h * 0.45), 0, 1)[..., None] * (c * 0.9 + 0.1)
        for k in range(6):
            px[h - 18 : h - 6, 10 + k * 22 : 28 + k * 22, :3] = np.array([r.random(), r.random(), r.random()])
    elif tipo == "grafica":
        xs = np.arange(w)
        ys = (h * 0.6 + np.cumsum(np.array([r.uniform(-3, 3) for _ in xs])) * 0.8).astype(int)
        for x, y in zip(xs, ys):
            y = int(np.clip(y, h // 5, h - 3))
            px[y : y + 2, x, :3] = c
            px[y + 2 :, x, :3] = c * 0.12
        for k in range(4):
            px[h // 10 + 6 : h // 10 + 18, 8 + k * 60 : 58 + k * 60, :3] = c * 0.25
    else:  # tabla
        for y in range(h // 10 + 8, h - 4, 10):
            px[y : y + 6, 8:w - 8, :3] = 0.06
            px[y : y + 6, 8:40, :3] = c * (0.6 if r.random() > 0.3 else 0.2)
            px[y : y + 6, w - 60 : w - 60 + r.randint(10, 50), :3] = (0.24, 0.88, 0.56) if r.random() > 0.2 else (1, 0.48, 0.35)
    img = bpy.data.images.new(nombre, w, h)
    img.pixels.foreach_set(np.flipud(px).ravel())
    img.pack()
    return img


# ---------- Edificio ----------


class Mats:
    def __init__(self):
        self.losa = bk.principled("losa", 0x1A1D26, rough=0.35, metal=0.2)
        self.suelo = bk.principled("suelo_interior", 0x2E241E, rough=0.35, coat=0.3)
        self.techo = bk.principled("techo", 0x15171D, rough=0.8)
        self.perfil = bk.principled("perfil", 0x0E1016, rough=0.3, metal=0.9)
        self.cristal = bk.cristal("cristal", reflejo=0.35, opacidad=0.08)
        self.cristal_baranda = bk.cristal("cristal_baranda", tinte=0xD8E6FF, reflejo=0.6, opacidad=0.05)
        self.luz_techo = bk.emisivo("luz_techo", 0xFFF3E2, 16)
        self.frente = bk.principled("frente", 0x1B1E2B, rough=0.3, metal=0.6)
        self.pared = bk.principled("pared", 0x3A3D48, rough=0.6)
        self.madera = bk.principled("madera", 0x5A3B26, rough=0.45)
        self.monitor = bk.principled("monitor", 0x0B0C10, rough=0.3, metal=0.5)
        self.metal_claro = bk.principled("metal_claro", 0x9AA0AB, rough=0.25, metal=1.0)
        self.terraza = bk.principled("terraza", 0x3A2A20, rough=0.5)
        self.neones = {k: bk.emisivo(f"neon_{k}", c, 28) for k, _, c in PLANTAS}
        self.neones_suaves = {k: bk.emisivo(f"neon_suave_{k}", c, 9) for k, _, c in PLANTAS}
        self.neon_violeta = bk.emisivo("neon_violeta", 0x8B7BFF, 30)
        self.neon_cian = bk.emisivo("neon_cian", 0x5CC8FF, 26)
        self.baliza = bk.emisivo("baliza", 0xFF2A2A, 40)
        self.neon_hueco = bk.emisivo("neon_hueco", 0x5CC8FF, 9)
        self.ventana_lateral = {k: bk.emisivo(f"ventana_{k}", c, 3.5) for k, _, c in PLANTAS}
        self.puerta_lateral = bk.emisivo("puerta_lateral", 0xFFC98A, 3)


def planta(i: int, clave: str, color: int, m: Mats, lib: bk.Biblioteca, col):
    z0 = base(i)
    zc = z0 + LOSA  # suelo terminado
    altura = ALTO_PLANTA - LOSA
    hx, hy = ANCHO / 2 - VUELO, FONDO / 2 - VUELO  # medio cristal
    sub = bk.coleccion(f"planta_{i}_{clave}", col)
    piezas_perfil, piezas_cristal, piezas_luz = [], [], []

    # Forjado con su suelo interior y el techo de la planta (la losa de la de arriba lo cubre)
    bk.losa_redondeada(f"losa_{clave}", ANCHO, FONDO, LOSA, RADIO, (0, 0, z0 + LOSA / 2), m.losa, sub)
    # Frente del balcón: banda maciza bajo la barandilla, como en la imagen
    aro(f"frente_{clave}", ANCHO + 0.1, FONDO + 0.1, RADIO + 0.05, z0 + LOSA + 0.16, 0.12, m.frente, sub, alto=0.32)
    bk.caja(f"suelo_{clave}", (2 * hx - 0.1, 2 * hy - 0.1, 0.02), (0, 0, zc + 0.01), m.suelo, sub)

    # Neón del borde (arriba fuerte, en lo alto del frente; abajo suave, bajo el forjado), todo el perímetro
    neon, suave = m.neones[clave], m.neones_suaves[clave]
    aro(f"neon_{clave}", ANCHO + 0.16, FONDO + 0.16, RADIO + 0.08, z0 + LOSA + 0.30, 0.05, neon, sub)
    aro(f"neon_bajo_{clave}", ANCHO + 0.04, FONDO + 0.04, RADIO + 0.02, z0 + 0.02, 0.035, suave, sub)

    # Fachada de cristal con montantes cada 2,4 m y un travesaño
    for lado, (largo, fijo, eje) in {"frente": (2 * hx, -hy, "x"), "atras": (2 * hx, hy, "x"),
                                      "izq": (2 * hy, -hx, "y"), "der": (2 * hy, hx, "y")}.items():
        tam = (largo, 0.02, altura) if eje == "x" else (0.02, largo, altura)
        pos = (0, fijo, zc + altura / 2) if eje == "x" else (fijo, 0, zc + altura / 2)
        if lado == "frente":
            for t in np.linspace(-largo / 2, largo / 2, 5):
                piezas_perfil.append(bk.caja("pilar", (0.22, 0.22, altura), (t, fijo, zc + altura / 2), m.frente, sub))
            continue
        if lado == "atras":
            bk.caja(f"pared_fondo_{clave}", tam, pos, m.pared, sub)
        elif lado == "izq":
            bk.caja(f"pared_izq_{clave}", (0.25, largo, altura), (fijo, 0, zc + altura / 2), m.frente, sub)
            for k, yy in enumerate(np.arange(-largo / 2 + 1.8, largo / 2 - 1.0, 2.6)):
                if abs(yy - ASCENSOR.y) < 1.6:
                    continue  # ahí está la puerta del ascensor
                ventana = m.ventana_lateral[clave] if k % 3 else m.puerta_lateral
                bk.caja("ventana_lateral", (0.06, 1.2, 2.3), (fijo - 0.14, yy, zc + 1.45), ventana, sub)
        else:
            piezas_cristal.append(bk.caja(f"cristal_{clave}_{lado}", tam, pos, m.cristal, sub))
        n = int(largo / 2.4)
        for k in range(n + 1):
            t = -largo / 2 + k * largo / n
            p = (t, fijo, zc + altura / 2) if eje == "x" else (fijo, t, zc + altura / 2)
            piezas_perfil.append(bk.caja("montante", (0.08, 0.08, altura), p, m.perfil, sub))
        trav = (largo, 0.07, 0.07) if eje == "x" else (0.07, largo, 0.07)
        p = (0, fijo, zc + 2.9) if eje == "x" else (fijo, 0, zc + 2.9)
        piezas_perfil.append(bk.caja("travesano", trav, p, m.perfil, sub))
    # Esquinas del cristal con luz del departamento (las líneas verticales de la imagen)
    for sx in (-1, 1):
        bk.caja(f"esquina_{clave}", (0.06, 0.06, altura), (sx * hx, -hy - 0.03, zc + altura / 2), suave, sub)

    # Barandilla de cristal en el balcón, con pasamanos
    for (sx, sy, lx, ly) in ((0, -1, ANCHO - 0.3, 0.03), (-1, 0, 0.03, FONDO - 0.3), (1, 0, 0.03, FONDO - 0.3)):
        pos = (sx * (ANCHO / 2 - 0.15), sy * (FONDO / 2 - 0.15))
        piezas_cristal.append(bk.caja("baranda", (lx, ly, 0.8), (*pos, zc + 0.7), m.cristal_baranda, sub))
        piezas_perfil.append(bk.caja("pasamanos", (lx or 0.05, ly or 0.05, 0.05), (*pos, zc + 1.12), m.metal_claro, sub))

    # Paneles de luz del techo, en filas, con el tono del departamento
    luz_techo = bk.emisivo(f"luz_techo_{clave}", AMBIENTE[clave], 4)
    luz_techo.node_tree.nodes["Emission"].inputs["Color"].default_value = tuple(
        0.65 * c + 0.35 * w for c, w in zip(bk.rgb(AMBIENTE[clave]), (1.0, 0.9, 0.78, 1.0)))
    for x in np.arange(-hx + 1.6, hx - 1.0, 2.4):
        for y in (-hy + 2.0, -1.0, 2.2, hy - 1.6):
            piezas_luz.append(bk.caja("panel_luz", (1.4, 0.22, 0.03), (x, y, z0 + ALTO_PLANTA - 0.02), luz_techo, sub))
    # Luz real del interior (los paneles se ven; estas iluminan)
    for x in (-hx / 2, hx / 2):
        bpy.ops.object.light_add(type="AREA", location=(x, 0, z0 + ALTO_PLANTA - 0.15))
        luz = bpy.context.active_object
        luz.data.shape = "RECTANGLE"
        luz.data.size, luz.data.size_y = hx - 0.5, 2 * hy - 1.5
        luz.data.energy = 1000
        dep = bk.rgb(AMBIENTE[clave])
        luz.data.color = tuple(0.8 * c + 0.2 * w for c, w in zip(dep[:3], (1.0, 0.82, 0.62)))
        bk.mover(luz, sub)
    # Brillo de color del departamento desde el fondo (las plantas de la imagen tiñen su interior)
    bpy.ops.object.light_add(type="AREA", location=(0, hy - 0.4, zc + 1.6), rotation=(math.radians(90), 0, 0))
    tinte = bpy.context.active_object
    tinte.data.size, tinte.data.size_y = 2 * hx - 2, 2.5
    tinte.data.energy = 4500
    tinte.data.color = bk.rgb(AMBIENTE[clave])[:3]
    bk.mover(tinte, sub)

    # Pared del fondo: pantalla grande del departamento y franja de neón
    tipo = {"qa": "tabla", "arte": "arte", "programacion": "codigo", "liveops": "grafica", "produccion": "grafica"}[clave]
    muro = pantalla_img(f"muro_{clave}", color, tipo, 100 + i, 512, 256)
    bk.caja(f"pantalla_muro_{clave}", (6.5, 0.04, 2.0), (-2.5, hy - 0.06, zc + 1.9),
            bk.imagen_material(f"muro_{clave}", muro, 2.5), sub)
    bk.caja(f"franja_{clave}", (2 * hx - 0.3, 0.03, 0.05), (0, hy - 0.05, zc + altura - 0.25), neon, sub)
    panel = bk.emisivo(f"panel_{clave}", color, 6)
    for k, x in enumerate((-hx + 2.2, hx - 1.6)):
        bk.caja(f"nicho_{clave}_{k}", (1.0, 0.05, 2.4), (x, hy - 0.08, zc + 1.4), panel, sub)
    puerta = bk.principled(f"puerta_{clave}", 0x2A2016, rough=0.4)
    bk.caja(f"puerta_{clave}", (1.1, 0.06, 2.4), (hx - 3.4, hy - 0.08, zc + 1.2), puerta, sub)
    lib.poner("Shelf_01", (5.5, hy - 0.45, zc), sub, rot_z=math.pi, alto=2.0)

    # Mesas: islas de dos puestos enfrentados; cada puesto con silla y dos monitores
    pantallas = [pantalla_img(f"p_{clave}_{k}", color, t, i * 10 + k)
                 for k, t in enumerate((tipo, "codigo", "grafica", "tabla"))]
    mats_pantalla = [bk.imagen_material(f"pantalla_{clave}_{k}", img, 3.2, desplazar_por_segundo=0.1 if k == 1 else 0,
                                        periodo=PERIODO) for k, img in enumerate(pantallas)]
    puestos = []
    for xi in (-8.0, -6.4, -2.6, -1.0, 2.8, 4.4, 8.0):
        for (yi, mira) in ((-4.6, 0), (-3.55, math.pi), (-0.6, 0), (0.45, math.pi), (3.4, 0)):
            if clave in ("produccion", "liveops") and xi > 2 and yi > -1:
                continue  # sala de reuniones en esa esquina
            puestos.append((xi, yi, mira))
    monitores = []
    for n, (x, y, mira) in enumerate(puestos):
        lib.poner("metal_office_desk", (x, y, zc), sub, rot_z=mira, largo=1.55)
        delante = -1 if mira == 0 else 1  # el lado de la persona
        lib.poner("modern_arm_chair_01", (x + rng.uniform(-0.1, 0.1), y + delante * 0.75, zc), sub,
                  rot_z=mira + math.pi + rng.uniform(-0.3, 0.3), alto=0.95)
        for k, dx in enumerate((-0.33, 0.33)):
            p = Vector((x + dx, y - delante * 0.25, zc + 0.76))
            monitores.append(bk.cilindro("pie", 0.03, 0.18, p + Vector((0, 0, 0.09)), m.metal_claro, sub, lados=8))
            caja_m = bk.caja("monitor", (0.62, 0.035, 0.38), p + Vector((0, 0, 0.42)), m.monitor, sub)
            caja_m.rotation_euler.z = mira + (0.12 if k == 0 else -0.12) * delante
            monitores.append(caja_m)
            cara = bk.caja("cara", (0.58, 0.004, 0.34), p + Vector((0, delante * 0.02, 0.42)),
                           mats_pantalla[(n + k) % len(mats_pantalla)], sub)
            cara.rotation_euler.z = caja_m.rotation_euler.z
            cara.pass_index = i + 1
        if rng.random() < 0.35:
            lib.poner("desk_lamp_arm_01", (x + 0.62, y - delante * 0.2, zc + 0.76), sub, rot_z=rng.uniform(0, 6), alto=0.45)
        if rng.random() < 0.4:
            lib.poner("office_notepads", (x - 0.6, y + delante * 0.05, zc + 0.76), sub, rot_z=rng.uniform(0, 6), largo=0.3)
        if rng.random() < 0.25:
            lib.poner("classic_laptop", (x, y + delante * 0.1, zc + 0.76), sub, rot_z=mira + math.pi, largo=0.36)
    if clave in ("produccion", "liveops"):
        lib.poner("round_wooden_table_01" if False else "metal_office_desk", (5.0, 2.1, zc), sub, largo=2.4)
        for a in range(6):
            ang = a / 6 * 2 * math.pi
            lib.poner("modern_arm_chair_01", (5.0 + 1.6 * math.cos(ang), 2.1 + 1.0 * math.sin(ang), zc), sub,
                      rot_z=ang + math.pi / 2 + math.pi, alto=0.95)
    # Plantas: en las esquinas de dentro y en el balcón
    for (x, y) in ((-hx + 0.6, -hy + 0.6), (hx - 0.6, hy - 0.7), (-hx + 0.6, hy - 0.7)):
        lib.poner(rng.choice(["potted_plant_01", "potted_plant_02"]), (x, y, zc), sub, rot_z=rng.uniform(0, 6), alto=1.5)
    for (x, y) in ((-ANCHO / 2 + 0.7, -FONDO / 2 + 0.7), (ANCHO / 2 - 0.7, -FONDO / 2 + 0.7), (3.0, -FONDO / 2 + 0.6)):
        lib.poner(rng.choice(["potted_plant_01", "potted_plant_02", "potted_plant_04"]), (x, y, zc), sub,
                  rot_z=rng.uniform(0, 6), alto=rng.uniform(1.1, 1.8))

    for x in np.arange(-ANCHO / 2 + 2.5, ANCHO / 2 - 1.5, 3.3):
        if rng.random() < 0.75:
            lib.poner("planter_box_01", (x, -FONDO / 2 + 0.55, zc), sub, largo=1.4)
            lib.poner("fern_02", (x + rng.uniform(-0.2, 0.2), -FONDO / 2 + 0.55, zc + 0.35), sub,
                      rot_z=rng.uniform(0, 6), alto=rng.uniform(0.6, 0.9))
    for y in np.arange(-FONDO / 2 + 2.5, FONDO / 2 - 1.5, 3.5):
        lib.poner("fern_02", (-ANCHO / 2 + 0.55, y, zc), sub, rot_z=rng.uniform(0, 6), alto=rng.uniform(0.7, 1.0))
    bk.unir(piezas_perfil, f"perfiles_{clave}")
    bk.unir(piezas_cristal, f"cristales_{clave}")
    bk.unir(piezas_luz, f"luces_{clave}")
    bk.unir(monitores, f"monitores_{clave}")
    return sub


def azotea(m: Mats, lib: bk.Biblioteca, col):
    sub = bk.coleccion("azotea", col)
    z = TECHO
    bk.losa_redondeada("cubierta", ANCHO, FONDO, LOSA, RADIO, (0, 0, z + LOSA / 2), m.losa, sub)
    aro("peto", ANCHO + 0.1, FONDO + 0.1, RADIO + 0.05, z + LOSA + 0.25, 0.12, m.frente, sub, alto=0.5)
    zt = z + LOSA
    bk.caja("tarima", (ANCHO - 0.6, FONDO - 0.6, 0.05), (0, 0, zt + 0.025), m.terraza, sub)
    aro("neon_azotea", ANCHO + 0.16, FONDO + 0.16, RADIO + 0.08, z + LOSA + 0.48, 0.05, m.neon_violeta, sub)
    for (sx, sy, lx, ly) in ((0, -1, ANCHO, 0.07), (0, 1, ANCHO, 0.07), (-1, 0, 0.07, FONDO), (1, 0, 0.07, FONDO)):
        pos = (sx * (ANCHO / 2 + 0.01), sy * (FONDO / 2 + 0.01))
        bk.caja("baranda_azotea", (lx or 0.03, ly or 0.03, 1.0), (pos[0] * 0.985, pos[1] * 0.98, zt + 0.5),
                m.cristal_baranda, sub)

    # Cartel «GMS · Estudio Cronos» sobre un bastidor
    cx, cy, cz = 0.0, -1.2, zt + 3.6
    bk.caja("cartel_caja", (11.0, 0.7, 4.2), (cx, cy, cz), bk.principled("cartel", 0x0B1638, rough=0.15, metal=0.3,
            emision=0x1A2C6B, fuerza=0.8), sub,
            bisel=0.08)
    for dx in (-3.2, 3.2):
        bk.caja("cartel_pata", (0.25, 0.25, 1.7), (cx + dx, cy, zt + 0.85), m.perfil, sub)
    marco = bk.emisivo("cartel_marco", 0x8B7BFF, 24)
    for (w, h, dz, dx) in ((11.0, 0.08, 2.1, 0), (11.0, 0.08, -2.1, 0), (0.08, 4.2, 0, -5.5), (0.08, 4.2, 0, 5.5)):
        bk.caja("cartel_neon", (w, 0.08, h), (cx + dx, cy - 0.37, cz + dz), marco, sub)
    for texto, tam, dz, tono, fuerza in (("GMS", 2.5, 0.25, 0x4FB4FF, 16), ("Estudio Cronos", 0.8, -1.3, 0xE8F0FF, 8)):
        letra = bk.emisivo(f"cartel_{texto}", tono, fuerza)
        bpy.ops.object.text_add(location=(cx, cy - 0.37, cz + dz), rotation=(math.radians(90), 0, 0))
        t = bpy.context.active_object
        t.data.body = texto
        t.data.align_x, t.data.align_y = "CENTER", "CENTER"
        t.data.size = tam
        t.data.extrude = 0.03
        t.data.space_character = 1.05
        t.data.materials.append(letra)
        bk.mover(t, sub)

    # Antena de celosía con balizas (al fondo, a la izquierda)
    ax, ay = -7.2, 4.2
    piezas = []
    alto, n = 11.0, 9
    for k in range(4):
        a = k * math.pi / 2 + math.pi / 4
        b0 = Vector((ax + 0.9 * math.cos(a), ay + 0.9 * math.sin(a), zt))
        b1 = Vector((ax + 0.25 * math.cos(a), ay + 0.25 * math.sin(a), zt + alto))
        piezas.append(bk.barra("pata", b0, b1, 0.05, m.metal_claro, sub))
        a2 = a + math.pi / 2
        for j in range(n):
            t0, t1 = j / n, (j + 1) / n
            p0 = b0.lerp(b1, t0)
            q1 = Vector((ax + (0.9 - 0.65 * t1) * math.cos(a2), ay + (0.9 - 0.65 * t1) * math.sin(a2), zt + alto * t1))
            piezas.append(bk.barra("riostra", p0, q1, 0.02, m.metal_claro, sub, lados=6))
    piezas.append(bk.barra("mastil", (ax, ay, zt + alto), (ax, ay, zt + alto + 3.5), 0.05, m.metal_claro, sub))
    bk.unir(piezas, "antena")
    for k, h in enumerate((alto + 3.5, alto, alto * 0.6)):
        b = bk.cilindro("baliza", 0.12, 0.2, (ax, ay, zt + h), bk.emisivo(f"baliza_{k}", 0xFF3030, 40), sub)
        nodo = b.data.materials[0].node_tree.nodes["Emission"]
        bk.parpadeo(nodo.inputs["Strength"], 1.5, 60, PERIODO // 2, fase=k * 8, encendido=10)
    # Parabólica (al fondo, a la derecha), mirando al cielo
    bpy.ops.mesh.primitive_uv_sphere_add(radius=1.6, location=(6.8, 3.6, zt + 3.0), segments=48, ring_count=24)
    plato = bpy.context.active_object
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    bpy.ops.object.mode_set(mode="OBJECT")
    for v in plato.data.vertices:
        v.select = v.co.z > -0.55
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.delete(type="VERT")
    bpy.ops.object.mode_set(mode="OBJECT")
    plato.scale = (1, 1, 0.55)
    plato.rotation_euler = (math.radians(-35), math.radians(25), 0)
    plato.modifiers.new("grosor", "SOLIDIFY").thickness = 0.05
    plato.data.materials.append(bk.principled("parabolica", 0xC9CDD6, rough=0.35, metal=0.3))
    plato.data.polygons.foreach_set("use_smooth", [True] * len(plato.data.polygons))
    bk.mover(plato, sub)
    bk.barra("brazo", (6.8, 3.6, zt), (6.8, 3.6, zt + 2.6), 0.12, m.metal_claro, sub)
    bk.barra("foco", (6.8, 3.6, zt + 2.6), (6.0, 2.6, zt + 4.0), 0.04, m.metal_claro, sub)
    # Máquinas de clima, jardineras y árboles pequeños
    for k, x in enumerate((-1.0, 1.6, 4.2)):
        bk.caja("clima", (1.6, 1.1, 1.0), (x, 5.3, zt + 0.5), bk.principled(f"clima_{k}", 0x6B707A, rough=0.4, metal=0.6),
                sub, bisel=0.03)
        bk.cilindro("ventilador", 0.42, 0.04, (x, 5.3, zt + 1.02), m.perfil, sub)
    for x in np.arange(-10.5, 10.6, 2.1):
        if abs(x) < 4.8:
            continue
        lib.poner("planter_box_01", (x, -FONDO / 2 + 1.0, zt), sub, largo=1.9)
        lib.poner("fern_02", (x, -FONDO / 2 + 1.0, zt + 0.45), sub, rot_z=rng.uniform(0, 6), alto=0.9)
    for (x, y) in ((-10.6, -6.6), (10.6, -6.6), (10.4, 6.4), (-3.8, 6.2), (-9.8, -2.0), (8.6, -6.4), (-6.0, -6.8)):
        lib.poner("tree_small_02", (x, y, zt), sub, rot_z=rng.uniform(0, 6), alto=rng.uniform(2.6, 3.4))
    for (x, y) in ((-9.0, 1.0), (9.2, 0.0), (-4.5, -3.5), (4.5, -3.2)):
        lib.poner(rng.choice(["potted_plant_01", "potted_plant_02", "potted_plant_04"]), (x, y, zt), sub,
                  rot_z=rng.uniform(0, 6), alto=rng.uniform(1.0, 1.6))
    return sub


def hueco_ascensor(m: Mats, col):
    """Hueco de cristal con neones en la fachada. La cabina va en su propia colección (capa aparte, ADR 0017)."""
    sub = bk.coleccion("ascensor_hueco", col)
    x, y = ASCENSOR.x, ASCENSOR.y
    alto = TECHO + LOSA + 2.2
    w = 1.3  # medio ancho
    perfiles = []
    for sx in (-1, 1):
        for sy in (-1, 1):
            perfiles.append(bk.caja("poste", (0.14, 0.14, alto), (x + sx * w, y + sy * w * 0.85, alto / 2), m.perfil, sub))
            if sy < 0:
                bk.caja("neon_poste", (0.035, 0.035, alto - 0.4), (x + sx * (w + 0.09), y + sy * w * 0.85, alto / 2),
                        m.neon_hueco, sub)
    for k in range(len(PLANTAS) + 1):
        z = base(k) + LOSA
        perfiles.append(bk.caja("anillo", (2 * w, 0.1, 0.12), (x, y - w * 0.85, z), m.perfil, sub))
        perfiles.append(bk.caja("anillo", (2 * w, 0.1, 0.12), (x, y + w * 0.85, z), m.perfil, sub))
    bk.caja("techo_hueco", (2 * w + 0.3, 2 * w * 0.85 + 0.3, 0.25), (x, y, alto), m.losa, sub)
    bk.caja("cristal_hueco_frente", (2 * w, 0.02, alto), (x, y - w * 0.85, alto / 2), m.cristal_baranda, sub)
    bk.caja("cristal_hueco_lado", (0.02, 2 * w * 0.85, alto), (x - w, y, alto / 2), m.cristal_baranda, sub)
    # Pasarela de cada planta al ascensor
    for k in range(len(PLANTAS)):
        bk.caja("pasarela", (0.9, 1.8, 0.12), (x + w + 0.2, y, base(k) + LOSA - 0.06), m.losa, sub)
    bk.unir(perfiles, "hueco_perfiles")
    return sub


def cabina(m: Mats, col):
    """Cabina de cristal con puertas correderas y pantallita interior. Se anima en Z y sus puertas con `puertas`."""
    sub = bk.coleccion("ascensor_cabina", col)
    raiz = bpy.data.objects.new("cabina", None)
    sub.objects.link(raiz)
    w, d, h = 1.15, 1.0, 2.6
    partes = []
    partes.append(bk.caja("cabina_suelo", (2 * w, 2 * d, 0.12), (0, 0, 0.06), m.metal_claro, sub))
    partes.append(bk.caja("cabina_techo", (2 * w, 2 * d, 0.14), (0, 0, h), m.perfil, sub))
    for sx in (-1, 1):
        for sy in (-1, 1):
            partes.append(bk.caja("cabina_canto", (0.07, 0.07, h), (sx * w, sy * d, h / 2), m.metal_claro, sub))
    bk.caja("cabina_luz", (2 * w - 0.4, 2 * d - 0.4, 0.02), (0, 0, h - 0.08), bk.emisivo("cabina_luz", 0xEAF4FF, 14), sub)
    bk.caja("cabina_neon", (2 * w, 0.05, 0.05), (0, -d, h - 0.02), m.neon_cian, sub)
    bk.caja("cabina_neon_bajo", (2 * w, 0.05, 0.05), (0, -d, 0.13), m.neon_cian, sub)
    bk.caja("cabina_fondo", (0.02, 2 * d, h), (-w, 0, h / 2), m.cristal_baranda, sub)
    bk.caja("cabina_atras", (2 * w, 0.02, h), (0, d, h / 2), bk.principled("cabina_espejo", 0x9AA0AB, rough=0.05, metal=1), sub)
    pant = bk.caja("cabina_pantalla", (0.7, 0.02, 0.32), (0, d - 0.03, 2.05), bk.emisivo("cabina_pantalla", 0x101626, 1.0), sub)
    pant.name = "cabina_pantalla"
    puertas = []
    for sx in (-1, 1):
        p = bk.caja(f"puerta_{'izq' if sx < 0 else 'der'}", (w, 0.04, h - 0.2), (sx * w / 2, -d - 0.03, h / 2), m.cristal, sub)
        marco = bk.caja("puerta_marco", (w, 0.05, 0.06), (sx * w / 2, -d - 0.03, h - 0.12), m.metal_claro, sub)
        marco.parent = p
        marco.matrix_parent_inverse = p.matrix_world.inverted()
        puertas.append(p)
    for o in partes + puertas + [pant]:
        o.parent = raiz
    for o in sub.objects:
        if o.parent is None and o is not raiz:
            o.parent = raiz
    raiz.location = (ASCENSOR.x, ASCENSOR.y, base(0) + LOSA)
    return sub, raiz, puertas


def entorno(lib: bk.Biblioteca, col):
    sub = bk.coleccion("entorno", col)
    # Plaza elevada con borde de neón
    tierra = bpy.data.materials.new("plaza")
    n, l = tierra.node_tree.nodes, tierra.node_tree.links
    p = n["Principled BSDF"]
    ladr = n.new("ShaderNodeTexBrick")
    ladr.inputs["Scale"].default_value = 0.6
    ladr.inputs["Color1"].default_value = bk.rgb(0x252833)
    ladr.inputs["Color2"].default_value = bk.rgb(0x1C1F28)
    ladr.inputs["Mortar"].default_value = bk.rgb(0x0C0D11)
    ladr.inputs["Mortar Size"].default_value = 0.01
    coord = n.new("ShaderNodeTexCoord")
    l.new(coord.outputs["Object"], ladr.inputs["Vector"])
    l.new(ladr.outputs["Color"], p.inputs["Base Color"])
    p.inputs["Roughness"].default_value = 0.22
    p.inputs["Coat Weight"].default_value = 0.3
    bk.losa_redondeada("plaza", 31, 23, PLAZA, 3.0, (0, 0, PLAZA / 2), tierra, sub)
    aro("neon_plaza", 31.1, 23.1, 3.05, PLAZA - 0.05, 0.06, bk.emisivo("neon_plaza", 0x8B7BFF, 22), sub)
    # Suelo de la calle: asfalto mojado (refleja los neones)
    asf = bpy.data.materials.new("asfalto")
    n, l = asf.node_tree.nodes, asf.node_tree.links
    p = n["Principled BSDF"]
    p.inputs["Base Color"].default_value = bk.rgb(0x0A0C12)
    ruido = n.new("ShaderNodeTexNoise")
    ruido.inputs["Scale"].default_value = 0.08
    rampa = n.new("ShaderNodeMapRange")
    rampa.inputs["To Min"].default_value = 0.05
    rampa.inputs["To Max"].default_value = 0.45
    l.new(ruido.outputs["Fac"], rampa.inputs["Value"])
    l.new(rampa.outputs["Result"], p.inputs["Roughness"])
    bk.caja("calle", (700, 700, 0.1), (0, 0, -0.05), asf, sub)
    # Árboles, arbustos, farolas y bancos de la plaza
    for (x, y) in ((-14.0, -9.6), (14.0, -9.8), (-14.2, 9.0), (14.0, 9.2), (-14.4, -1.0), (14.3, 1.5)):
        lib.poner("tree_small_02", (x, y, PLAZA), sub, rot_z=rng.uniform(0, 6),
                  alto=rng.uniform(6.0, 8.0))
    for x in np.arange(-11, 11.5, 1.6):
        if abs(x - ASCENSOR.x) < 2.2:
            continue
        lib.poner("fern_02", (x + rng.uniform(-0.3, 0.3), -FONDO / 2 - 0.8, PLAZA), sub, rot_z=rng.uniform(0, 6),
                  alto=rng.uniform(0.7, 1.1))
    for (x, y) in ((-11.5, -10.8), (-15.0, 5.0)):
        lib.poner("street_lamp_01", (x, y, PLAZA), sub, rot_z=0, alto=4.6)
        bpy.ops.object.light_add(type="POINT", location=(x, y, PLAZA + 4.3))
        bpy.context.active_object.data.energy = 60
        bpy.context.active_object.data.color = (0.75, 0.82, 1.0)
        bk.mover(bpy.context.active_object, sub)
    for (x, y, r) in ((-5, -10.6, 0), (5, -10.6, 0)):
        lib.poner("modular_street_seating", (x, y, PLAZA), sub, rot_z=r, largo=3.0)
    return sub


def ciudad(col):
    """Ciudad de noche al fondo: bloques con ventanas encendidas al azar que se funden con la niebla azul de la distancia."""
    sub = bk.coleccion("ciudad", col)
    mat = bpy.data.materials.new("fachadas")
    n, l = mat.node_tree.nodes, mat.node_tree.links
    n.remove(n["Principled BSDF"])
    coord = n.new("ShaderNodeTexCoord")
    ladr = n.new("ShaderNodeTexBrick")
    ladr.inputs["Scale"].default_value = 0.35
    ladr.inputs["Brick Width"].default_value = 0.6
    ladr.inputs["Row Height"].default_value = 0.4
    ladr.inputs["Mortar Size"].default_value = 0.18
    ladr.inputs["Color1"].default_value = (1, 1, 1, 1)
    ladr.inputs["Color2"].default_value = (0, 0, 0, 1)
    ladr.inputs["Mortar"].default_value = (0, 0, 0, 1)
    ladr.inputs["Bias"].default_value = -0.92  # pocas ventanas encendidas
    sep = n.new("ShaderNodeSeparateXYZ")
    l.new(coord.outputs["Object"], sep.inputs["Vector"])
    suma_xy = n.new("ShaderNodeMath")
    l.new(sep.outputs["X"], suma_xy.inputs[0])
    l.new(sep.outputs["Y"], suma_xy.inputs[1])
    cara = n.new("ShaderNodeCombineXYZ")
    l.new(suma_xy.outputs[0], cara.inputs["X"])
    l.new(sep.outputs["Z"], cara.inputs["Y"])
    l.new(cara.outputs[0], ladr.inputs["Vector"])
    info = n.new("ShaderNodeObjectInfo")
    tono = n.new("ShaderNodeValToRGB")
    tono.color_ramp.elements[0].color = bk.rgb(0x6FA8FF)
    tono.color_ramp.elements[1].color = bk.rgb(0xFFD7A0)
    l.new(info.outputs["Random"], tono.inputs["Fac"])
    # Ventana encendida = ladrillo (1) por el tono del edificio; el «mortero» (0) es la fachada apagada
    ventanas = n.new("ShaderNodeVectorMath")
    ventanas.operation = "MULTIPLY"
    l.new(ladr.outputs["Color"], ventanas.inputs[0])
    l.new(tono.outputs["Color"], ventanas.inputs[1])
    em = n.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = 0.3
    l.new(ventanas.outputs["Vector"], em.inputs["Color"])
    cuerpo = n.new("ShaderNodeBsdfPrincipled")
    cuerpo.inputs["Base Color"].default_value = bk.rgb(0x0E1424)
    cuerpo.inputs["Roughness"].default_value = 0.3
    suma = n.new("ShaderNodeAddShader")
    l.new(cuerpo.outputs[0], suma.inputs[0])
    l.new(em.outputs[0], suma.inputs[1])
    # Niebla: cuanto más lejos, más azul noche (sin volumen: el render sigue siendo rápido)
    cam = n.new("ShaderNodeCameraData")
    dist = n.new("ShaderNodeMapRange")
    dist.inputs["From Min"].default_value = 45
    dist.inputs["From Max"].default_value = 150
    l.new(cam.outputs["View Distance"], dist.inputs["Value"])
    niebla = n.new("ShaderNodeEmission")
    niebla.inputs["Color"].default_value = bk.rgb(0x0B1630)
    niebla.inputs["Strength"].default_value = 1.0
    mezcla = n.new("ShaderNodeMixShader")
    l.new(dist.outputs["Result"], mezcla.inputs["Fac"])
    l.new(suma.outputs[0], mezcla.inputs[1])
    l.new(niebla.outputs[0], mezcla.inputs[2])
    l.new(mezcla.outputs[0], n["Material Output"].inputs["Surface"])
    r = random.Random(11)
    hacia_camara = Vector(CAMARA[:2]).normalized()
    puestos = 0
    while puestos < 220:
        ang = r.uniform(0, 2 * math.pi)
        dist_c = r.uniform(85, 300)
        x, y = math.cos(ang) * dist_c, math.sin(ang) * dist_c
        if Vector((x, y)).normalized().dot(hacia_camara) > -0.15:
            continue  # solo detrás y a los lados del edificio: nada entre la cámara y el estudio
        puestos += 1
        w, d, h = r.uniform(12, 28), r.uniform(12, 28), r.uniform(10, 18 + dist_c * 0.22)
        bk.caja("bloque", (w, d, h), (x, y, h / 2), mat, sub, rot_z=r.choice((0, 0.3, -0.2, math.pi / 4)))
    bk.unir([o for o in sub.objects], "ciudad")
    return sub


def mundo():
    w = bpy.data.worlds.new("noche")
    bpy.context.scene.world = w
    n, l = w.node_tree.nodes, w.node_tree.links
    fondo = n["Background"]
    hdri = n.new("ShaderNodeTexEnvironment")
    hdri.image = bpy.data.images.load(str(bk.POLYHAVEN / "hdri" / "modern_buildings_night_2k.exr"))
    hdri_bg = n.new("ShaderNodeBackground")
    hdri_bg.inputs["Strength"].default_value = 0.12
    l.new(hdri.outputs["Color"], hdri_bg.inputs["Color"])
    # Lo que ve la cámara: degradado azul noche (como el fondo de la app); el HDRI solo ilumina y se refleja
    grad = n.new("ShaderNodeTexGradient")
    coord = n.new("ShaderNodeTexCoord")
    sep = n.new("ShaderNodeSeparateXYZ")
    l.new(coord.outputs["Generated"], sep.inputs["Vector"])
    rampa = n.new("ShaderNodeValToRGB")
    rampa.color_ramp.elements[0].position = 0.5
    rampa.color_ramp.elements[0].color = bk.rgb(0x0B1736)
    rampa.color_ramp.elements[1].position = 0.75
    rampa.color_ramp.elements[1].color = bk.rgb(0x05070D)
    l.new(sep.outputs["Z"], rampa.inputs["Fac"])
    fondo.inputs["Strength"].default_value = 1.0
    l.new(rampa.outputs["Color"], fondo.inputs["Color"])
    camino = n.new("ShaderNodeLightPath")
    mezcla = n.new("ShaderNodeMixShader")
    l.new(camino.outputs["Is Camera Ray"], mezcla.inputs["Fac"])
    l.new(hdri_bg.outputs[0], mezcla.inputs[1])
    l.new(fondo.outputs[0], mezcla.inputs[2])
    l.new(mezcla.outputs[0], n["World Output"].inputs["Surface"])
    del grad


def camara():
    cam = bpy.data.cameras.new("camara")
    cam.lens = LENTE
    cam.sensor_fit = "HORIZONTAL"
    cam.sensor_width = 36
    o = bpy.data.objects.new("camara", cam)
    bpy.context.scene.collection.objects.link(o)
    o.location = CAMARA
    bk.apuntar(o, OBJETIVO)
    cam.dof.use_dof = True
    cam.dof.focus_distance = (o.location - Vector(OBJETIVO)).length
    cam.dof.aperture_fstop = 2.0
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
    s.render.use_persistent_data = True  # en el vídeo, el BVH se construye una vez
    s.cycles.denoiser = "OPTIX"
    s.cycles.max_bounces = 6
    s.cycles.transparent_max_bounces = 16
    s.cycles.sample_clamp_indirect = 8
    s.render.resolution_x, s.render.resolution_y = ancho, alto
    s.render.fps = FPS
    s.frame_start, s.frame_end = 1, PERIODO
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - Medium High Contrast"
    s.view_settings.exposure = 0.9
    # Bloom en el compositor: el halo de los neones de la imagen
    ng = bpy.data.node_groups.new("posproceso", "CompositorNodeTree")
    ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    capas = ng.nodes.new("CompositorNodeRLayers")
    brillo = ng.nodes.new("CompositorNodeGlare")
    brillo.inputs["Type"].default_value = "Bloom"
    brillo.inputs["Quality"].default_value = "High"
    brillo.inputs["Threshold"].default_value = 1.2
    brillo.inputs["Strength"].default_value = 0.8
    brillo.inputs["Size"].default_value = 0.6
    salida = ng.nodes.new("NodeGroupOutput")
    ng.links.new(capas.outputs["Image"], brillo.inputs["Image"])
    ng.links.new(brillo.outputs["Image"], salida.inputs[0])
    s.compositing_node_group = ng


def construir():
    bk.limpiar()
    lib = bk.Biblioteca()
    m = Mats()
    edificio = bk.coleccion("edificio")
    for i, (clave, _, color) in enumerate(PLANTAS):
        planta(i, clave, color, m, lib, edificio)
    azotea(m, lib, edificio)
    hueco_ascensor(m, edificio)
    cabina(m, bk.coleccion("ascensor"))
    entorno(lib, bk.coleccion("exterior"))
    ciudad(bpy.data.collections["exterior"])
    mundo()
    camara()


def argumentos() -> dict:
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    out = {"muestras": 64, "ancho": 1600, "alto": 1200}
    i = 0
    while i < len(args):
        clave = args[i].lstrip("-")
        out[clave] = args[i + 1]
        i += 2
    return out


if __name__ == "__main__":
    a = argumentos()
    construir()
    render(int(a["muestras"]), int(a["ancho"]), int(a["alto"]))
    if "guardar" in a:
        Path(a["guardar"]).parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(a["guardar"]).resolve()))
    if "vista" in a:
        bpy.context.scene.frame_set(int(a.get("fotograma", 1)))
        bpy.context.scene.render.filepath = str(Path(a["vista"]).resolve())
        bpy.ops.render.render(write_still=True)
