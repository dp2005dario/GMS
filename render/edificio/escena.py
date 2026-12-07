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
import personas  # noqa: E402

# ---------- Medidas (metros) ----------
# Edificio escalonado, como en la imagen: las fachadas izquierda y trasera están alineadas y cada planta de abajo
# sobresale un poco más hacia la derecha y hacia delante (su terraza es el balcón de la de arriba).
ANCHO_ARRIBA, FONDO_ARRIBA = 23.0, 13.0  # forjado de la planta de arriba
PASO_ANCHO, PASO_FONDO = 1.0, 0.8  # lo que crece cada planta hacia abajo
IZQUIERDA, ATRAS = -12.0, 7.0  # fachada izquierda y trasera de la planta de arriba
CRECE_IZQUIERDA = 0.35  # de lo que crece cada planta, la parte que sale por la izquierda
VUELO = 1.2  # balcón: del cristal al borde del forjado
CERRADO = 0.3  # el tercio izquierdo de cada fachada es macizo, con puertas y ventanas de luz (como en la imagen)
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
# Neón del borde de cada forjado: violeta y azul, como en la imagen (el color del departamento va dentro)
BORDE = {"qa": 0x8B7BFF, "arte": 0x4F9DFF, "programacion": 0x9B6BFF, "liveops": 0x5C8BFF, "produccion": 0x7B6BFF}
# El ambiente de dentro (no el neón): como en la imagen asentada
AMBIENTE = {"qa": 0xE07BFF, "arte": 0x52C8FF, "programacion": 0x5CF29A, "liveops": 0xFF7AA8, "produccion": 0xFFB36B}
# Cámara: el ángulo y el encuadre de la imagen asentada (ajustados superponiendo el render a 09-equipo-*.png)
# Resuelta por mínimos cuadrados con cinco esquinas del edificio medidas en la imagen, fijando 18° de elevación y 8° de
# giro (la ilustración no tiene una perspectiva única: el ajuste libre la deja en 10° y entonces no se ven los suelos)
# Después, el objetivo se corre 1,6 m a la izquierda y la focal baja un poco: así entra el ascensor de cristal del
# lateral izquierdo (Darío lo pidió; en la imagen no se ve)
CAMARA = (-6.12, -48.38, 28.34)
OBJETIVO = (0.75, 0.5, 12.3)
LENTE = 44.0
ASCENSOR = Vector((IZQUIERDA - (len(PLANTAS) - 1) * PASO_ANCHO * CRECE_IZQUIERDA - 1.7, ATRAS - 5.6, 0))  # torre de
# cristal pegada a la fachada izquierda de la planta baja (la más ancha)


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


def huella(i: int) -> tuple[float, float, float, float]:
    """(centro x, centro y, ancho, fondo) del forjado de la planta i (0 = QA, la más grande; len = azotea)."""
    pasos = max(0, len(PLANTAS) - 1 - i)
    ancho, fondo = ANCHO_ARRIBA + pasos * PASO_ANCHO, FONDO_ARRIBA + pasos * PASO_FONDO
    izquierda = IZQUIERDA - pasos * PASO_ANCHO * CRECE_IZQUIERDA
    return izquierda + ancho / 2, ATRAS - fondo / 2, ancho, fondo


def trasladar(col, dx: float, dy: float) -> None:
    """Lleva lo construido en el origen a su sitio (las plantas se modelan centradas y luego se desplazan)."""
    for o in col.objects:
        if o.parent is None:
            o.location.x += dx
            o.location.y += dy


TECHO = base(len(PLANTAS))
rng = random.Random(7)
# Dónde va la gente (se rellena al construir cada planta, ya en coordenadas del mundo)
ASIENTOS: list[tuple[str, Vector, float]] = []  # (planta, pies, giro)
DE_PIE: list[tuple[str, Vector, float]] = []
PASILLOS: list[tuple[str, Vector, Vector]] = []  # (planta, desde, hasta)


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
        self.suelo = bk.principled("suelo_interior", 0x18151F, rough=0.3, coat=0.4)
        self.techo = bk.principled("techo", 0x15171D, rough=0.8)
        self.perfil = bk.principled("perfil", 0x0E1016, rough=0.3, metal=0.9)
        self.cristal = bk.cristal("cristal", reflejo=0.35, opacidad=0.08)
        self.cristal_baranda = bk.cristal("cristal_baranda", tinte=0xD8E6FF, reflejo=0.6, opacidad=0.05)
        self.luz_techo = bk.emisivo("luz_techo", 0xFFF3E2, 16)
        self.frente = bk.principled("frente", 0x1B1E2B, rough=0.3, metal=0.6)
        self.pared = bk.principled("pared", 0x221F33, rough=0.6)
        self.madera = bk.principled("madera", 0x5A3B26, rough=0.45)
        self.monitor = bk.principled("monitor", 0x0B0C10, rough=0.3, metal=0.5)
        self.metal_claro = bk.principled("metal_claro", 0x9AA0AB, rough=0.25, metal=1.0)
        self.terraza = bk.principled("terraza", 0x3A2A20, rough=0.5)
        self.neones = {k: bk.emisivo(f"neon_{k}", BORDE[k], 14) for k, _, _ in PLANTAS}
        self.neones_suaves = {k: bk.emisivo(f"neon_suave_{k}", BORDE[k], 5) for k, _, _ in PLANTAS}
        self.puertas_luz = {k: bk.emisivo(f"puerta_luz_{k}", AMBIENTE[k], 1.4) for k, _, _ in PLANTAS}
        self.puerta_azul = bk.emisivo("puerta_azul", 0x2F7BFF, 1.8)
        self.puerta_violeta = bk.emisivo("puerta_violeta", 0x9A4BFF, 1.8)
        self.neon_violeta = bk.emisivo("neon_violeta", 0x8B7BFF, 30)
        self.neon_cian = bk.emisivo("neon_cian", 0x5CC8FF, 26)
        self.baliza = bk.emisivo("baliza", 0xFF2A2A, 40)
        self.neon_hueco = bk.emisivo("neon_hueco", 0x5CC8FF, 9)
        self.ventana_lateral = {k: bk.emisivo(f"ventana_{k}", c, 3.5) for k, _, c in PLANTAS}
        self.puerta_lateral = bk.emisivo("puerta_lateral", 0xFFC98A, 3)


def planta(i: int, clave: str, color: int, m: Mats, lib: bk.Biblioteca, col):
    cx, cy, ANCHO, FONDO = huella(i)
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
            # Tercio izquierdo macizo, con marcos y puertas o ventanas de luz; el resto, abierto al interior
            xc = -hx + CERRADO * 2 * hx
            bk.caja(f"pared_frente_{clave}", (xc + hx, 0.25, altura), ((xc - hx) / 2, fijo, zc + altura / 2), m.frente, sub)
            bk.caja(f"tabique_{clave}", (0.2, 2 * hy, altura), (xc, 0, zc + altura / 2), m.pared, sub)
            huecos = np.linspace(-hx + 1.0, xc - 1.0, 3)
            for k, xx in enumerate(huecos):
                luz = (m.puerta_azul, m.puertas_luz[clave], m.puerta_violeta)[(k + i) % 3]
                alto_h = 2.5 if k % 2 == 0 else 1.6
                bk.caja("marco", (1.25, 0.1, alto_h + 0.25), (xx, fijo - 0.13, zc + 0.2 + alto_h / 2), m.perfil, sub)
                bk.caja("hueco_luz", (1.0, 0.06, alto_h), (xx, fijo - 0.17, zc + 0.2 + alto_h / 2), luz, sub)
            for t in np.linspace(xc, largo / 2, 4):
                piezas_perfil.append(bk.caja("pilar", (0.22, 0.22, altura), (t, fijo, zc + altura / 2), m.frente, sub))
            continue
        if lado == "atras":
            bk.caja(f"pared_fondo_{clave}", tam, pos, m.pared, sub)
        elif lado == "izq":
            bk.caja(f"pared_izq_{clave}", (0.25, largo, altura), (fijo, 0, zc + altura / 2), m.frente, sub)
            for k, yy in enumerate(np.arange(-largo / 2 + 1.8, largo / 2 - 1.0, 2.6)):
                if abs(yy + cy - ASCENSOR.y) < 1.6:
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
        0.85 * c + 0.15 * w for c, w in zip(bk.rgb(AMBIENTE[clave]), (1.0, 0.9, 0.78, 1.0)))
    for x in np.arange(-hx + 1.6, hx - 1.0, 2.4):
        for y in (-hy + 2.0, -1.0, 2.2, hy - 1.6):
            piezas_luz.append(bk.caja("panel_luz", (1.2, 0.18, 0.03), (x, y, z0 + ALTO_PLANTA - 0.02), luz_techo, sub))
    # Luz real del interior (los paneles se ven; estas iluminan)
    for x in (-hx / 2, hx / 2):
        bpy.ops.object.light_add(type="AREA", location=(x, 0, z0 + ALTO_PLANTA - 0.15))
        luz = bpy.context.active_object
        luz.data.shape = "RECTANGLE"
        luz.data.size, luz.data.size_y = hx - 0.5, 2 * hy - 1.5
        luz.data.energy = 950
        dep = bk.rgb(AMBIENTE[clave])
        luz.data.color = tuple(0.92 * c + 0.08 * w for c, w in zip(dep[:3], (1.0, 0.82, 0.62)))
        bk.mover(luz, sub)
    # Brillo de color del departamento desde el fondo (las plantas de la imagen tiñen su interior)
    bpy.ops.object.light_add(type="AREA", location=(0, hy - 0.4, zc + 1.6), rotation=(math.radians(90), 0, 0))
    tinte = bpy.context.active_object
    tinte.data.size, tinte.data.size_y = 2 * hx - 2, 2.5
    tinte.data.energy = 1600
    tinte.data.color = bk.rgb(AMBIENTE[clave])[:3]
    bk.mover(tinte, sub)

    # Pared del fondo: pantalla grande del departamento y franja de neón
    tipo = {"qa": "tabla", "arte": "arte", "programacion": "codigo", "liveops": "grafica", "produccion": "grafica"}[clave]
    muro = pantalla_img(f"muro_{clave}", color, tipo, 100 + i, 512, 256)
    bk.caja(f"pantalla_muro_{clave}", (5.0, 0.04, 1.8), (hx * 0.1, hy - 0.06, zc + 1.9),
            bk.imagen_material(f"muro_{clave}", muro, 2.5), sub)
    bk.caja(f"franja_{clave}", (2 * hx - 0.3, 0.03, 0.05), (0, hy - 0.05, zc + altura - 0.25), neon, sub)
    panel = bk.emisivo(f"panel_{clave}", color, 6)
    for k, x in enumerate((-hx + 2.2, hx - 1.6)):
        bk.caja(f"nicho_{clave}_{k}", (1.0, 0.05, 2.4), (x, hy - 0.08, zc + 1.4), panel, sub)
    puerta = bk.principled(f"puerta_{clave}", 0x2A2016, rough=0.4)
    bk.caja(f"puerta_{clave}", (1.1, 0.06, 2.4), (hx - 3.4, hy - 0.08, zc + 1.2), puerta, sub)
    lib.poner("Shelf_01", (hx - 2.2, hy - 0.45, zc), sub, rot_z=math.pi, alto=2.0)

    # Mesas: islas de dos puestos enfrentados; cada puesto con silla y dos monitores
    pantallas = [pantalla_img(f"p_{clave}_{k}", color, t, i * 10 + k)
                 for k, t in enumerate((tipo, "codigo", "grafica", "tabla"))]
    mats_pantalla = [bk.imagen_material(f"pantalla_{clave}_{k}", img, 3.2, desplazar_por_segundo=0.1 if k == 1 else 0,
                                        periodo=PERIODO) for k, img in enumerate(pantallas)]
    # Islas de dos puestos de ancho, enfrentados, con pasillos entre islas; la rejilla depende del tamaño de la planta
    reunion = clave in ("produccion", "liveops")
    columnas, x = [], -hx + CERRADO * 2 * hx + 1.3
    while x + 1.6 < hx - 1.0:
        columnas += [x, x + 1.6]
        x += 5.0
    filas, y = [], -hy + 1.4
    while y + 1.05 < hy - 1.6:
        filas += [(y, 0), (y + 1.05, math.pi)]
        y += 3.8
    puestos = [(xi, yi, mira) for xi in columnas for (yi, mira) in filas
               if not (reunion and xi > hx * 0.25 and yi > -0.6)]  # sala de reuniones en esa esquina
    monitores = []
    for n, (x, y, mira) in enumerate(puestos):
        lib.poner("metal_office_desk", (x, y, zc), sub, rot_z=mira, largo=1.55)
        delante = -1 if mira == 0 else 1  # el lado de la persona
        giro = rng.uniform(-0.12, 0.12)
        lib.poner("modern_arm_chair_01", (x, y + delante * 0.75, zc), sub, rot_z=mira + math.pi + giro, alto=0.95)
        ASIENTOS.append((clave, Vector((x + cx, y + delante * 0.72 + cy, zc)), mira + math.pi + giro))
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
    xc = -hx + CERRADO * 2 * hx
    PASILLOS.append((clave, Vector((xc + 0.8 + cx, -hy + 3.85 + cy, zc)), Vector((hx - 1.2 + cx, -hy + 3.85 + cy, zc))))
    if reunion:
        mx, my = hx * 0.62, hy * 0.35
        DE_PIE.append((clave, Vector((mx - 2.3 + cx, my - 1.1 + cy, zc)), -0.9))
        DE_PIE.append((clave, Vector((mx + 2.4 + cx, my - 0.9 + cy, zc)), 0.8))
        lib.poner("metal_office_desk", (mx, my, zc), sub, largo=2.4)
        for a in range(6):
            ang = a / 6 * 2 * math.pi
            lib.poner("modern_arm_chair_01", (mx + 1.6 * math.cos(ang), my + 1.0 * math.sin(ang), zc), sub,
                      rot_z=ang + math.pi / 2 + math.pi, alto=0.95)
    # Plantas: en las esquinas de dentro y en el balcón
    for (x, y) in ((-hx + 0.6, -hy + 0.6), (hx - 0.6, hy - 0.7), (-hx + 0.6, hy - 0.7)):
        lib.poner(rng.choice(["potted_plant_01", "potted_plant_02"]), (x, y, zc), sub, rot_z=rng.uniform(0, 6), alto=1.5)
    for (x, y) in ((-ANCHO / 2 + 0.7, -FONDO / 2 + 0.6), (ANCHO / 2 - 0.7, -FONDO / 2 + 0.6), (1.5, -FONDO / 2 + 0.5)):
        lib.poner(rng.choice(["potted_plant_01", "potted_plant_02", "potted_plant_04"]), (x, y, zc), sub,
                  rot_z=rng.uniform(0, 6), alto=rng.uniform(1.1, 1.8))

    for x in np.arange(-ANCHO / 2 + 2.5, ANCHO / 2 - 1.5, 3.3):
        if rng.random() < 0.75:
            lib.poner("planter_box_01", (x, -FONDO / 2 + 0.5, zc), sub, largo=1.2)
            lib.poner("fern_02", (x + rng.uniform(-0.2, 0.2), -FONDO / 2 + 0.5, zc + 0.35), sub,
                      rot_z=rng.uniform(0, 6), alto=rng.uniform(0.6, 0.9))
    for y in np.arange(-FONDO / 2 + 2.5, FONDO / 2 - 1.5, 3.5):
        lib.poner("fern_02", (-ANCHO / 2 + 0.55, y, zc), sub, rot_z=rng.uniform(0, 6), alto=rng.uniform(0.7, 1.0))
    bk.unir(piezas_perfil, f"perfiles_{clave}")
    bk.unir(piezas_cristal, f"cristales_{clave}")
    bk.unir(piezas_luz, f"luces_{clave}")
    bk.unir(monitores, f"monitores_{clave}")
    trasladar(sub, cx, cy)
    return sub


def azotea(m: Mats, lib: bk.Biblioteca, col):
    sub = bk.coleccion("azotea", col)
    cx, cy, ANCHO, FONDO = huella(len(PLANTAS) - 1)
    ex, ey = ANCHO / 24, FONDO / 16  # la azotea se diseñó para 24 × 16: sus piezas se reparten en proporción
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

    piezas_fijas = set(sub.objects)
    # Cartel «GMS · Estudio Cronos» sobre un bastidor
    cx, cy, cz = -1.0, -1.2, zt + 3.0
    bk.caja("cartel_caja", (7.6, 0.6, 3.4), (cx, cy, cz), bk.principled("cartel", 0x0B1638, rough=0.15, metal=0.3,
            emision=0x1A2C6B, fuerza=0.8), sub,
            bisel=0.08)
    for dx in (-2.2, 2.2):
        bk.caja("cartel_pata", (0.25, 0.25, 1.4), (cx + dx, cy, zt + 0.7), m.perfil, sub)
    marco = bk.emisivo("cartel_marco", 0x8B7BFF, 24)
    for (w, h, dz, dx) in ((7.6, 0.08, 1.7, 0), (7.6, 0.08, -1.7, 0), (0.08, 3.4, 0, -3.8), (0.08, 3.4, 0, 3.8)):
        bk.caja("cartel_neon", (w, 0.08, h), (cx + dx, cy - 0.32, cz + dz), marco, sub)
    # Solo «GMS»: el nombre del estudio lo escribe la web encima, en neón y con la perspectiva del cartel (el vídeo es
    # el mismo para todos los estudios). Debajo, el hueco del nombre: una franja oscura y su ancla.
    bk.caja("cartel_hueco", (6.6, 0.04, 1.0), (cx, cy - 0.31, cz - 1.0),
            bk.principled("cartel_hueco", 0x060B1E, rough=0.2, metal=0.2), sub)
    hueco = bpy.data.objects.new("cartel_hueco_nombre", None)
    hueco.location = (cx, cy - 0.34, cz - 1.0)
    hueco["ancho"], hueco["alto"] = 6.4, 0.9
    sub.objects.link(hueco)
    for texto, tam, dz, tono, fuerza in (("GMS", 1.9, 0.35, 0x4FB4FF, 16),):
        letra = bk.emisivo(f"cartel_{texto}", tono, fuerza)
        bpy.ops.object.text_add(location=(cx, cy - 0.32, cz + dz), rotation=(math.radians(90), 0, 0))
        t = bpy.context.active_object
        t.data.body = texto
        t.data.align_x, t.data.align_y = "CENTER", "CENTER"
        t.data.size = tam
        t.data.extrude = 0.03
        t.data.space_character = 1.05
        t.data.materials.append(letra)
        bk.mover(t, sub)

    # Antena de celosía con balizas (al fondo, a la izquierda)
    ax, ay = -3.2, 4.4  # detrás del cartel, como en la imagen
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
    # Segundo mástil, más fino, con su baliza
    mx, my = 1.4, 5.2
    bk.barra("mastil_2", (mx, my, zt), (mx, my, zt + 9.5), 0.07, m.metal_claro, sub)
    for h in (3.0, 6.0):
        bk.barra("brazo_mastil", (mx - 0.5, my, zt + h), (mx + 0.5, my, zt + h), 0.03, m.metal_claro, sub)
    b2 = bk.cilindro("baliza", 0.1, 0.18, (mx, my, zt + 9.6), bk.emisivo("baliza_3", 0xFF3030, 40), sub)
    bk.parpadeo(b2.data.materials[0].node_tree.nodes["Emission"].inputs["Strength"], 1.5, 60, PERIODO // 2, fase=40,
                encendido=10)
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
    for o in sub.objects:
        if o.parent is None and o not in piezas_fijas and not o.name.startswith(("cartel", "GMS", "Estudio", "Text")):
            o.location.x *= ex
            o.location.y *= ey
    trasladar(sub, huella(len(PLANTAS) - 1)[0], huella(len(PLANTAS) - 1)[1])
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
        cx, _, ancho, _ = huella(k)
        largo = (cx - ancho / 2) - (x + w) + 0.3
        bk.caja("pasarela", (largo, 1.8, 0.12), (x + w + largo / 2 - 0.1, y, base(k) + LOSA - 0.06), m.losa, sub)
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
    cx, cy, ANCHO, FONDO = huella(0)
    pa, pf = ANCHO + 7.5, FONDO + 7.0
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
    bk.losa_redondeada("plaza", pa, pf, PLAZA, 3.0, (0, 0, PLAZA / 2), tierra, sub)
    aro("neon_plaza", pa + 0.1, pf + 0.1, 3.05, PLAZA - 0.05, 0.06, bk.emisivo("neon_plaza", 0x8B7BFF, 22), sub)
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
    ex, ey = pa / 31, pf / 23
    for (x, y) in ((-14.0 * ex, -9.6 * ey), (14.0 * ex, -9.8 * ey), (-14.2 * ex, 9.0 * ey), (14.0 * ex, 9.2 * ey),
                   (-14.4 * ex, -1.0), (14.3 * ex, 1.5)):
        lib.poner("tree_small_02", (x, y, PLAZA), sub, rot_z=rng.uniform(0, 6),
                  alto=rng.uniform(6.0, 8.0))
    for x in np.arange(-ANCHO / 2 + 1, ANCHO / 2 - 0.5, 1.6):
        if abs(x + cx - ASCENSOR.x) < 2.2:
            continue
        lib.poner("fern_02", (x + rng.uniform(-0.3, 0.3), -FONDO / 2 - 0.8, PLAZA), sub, rot_z=rng.uniform(0, 6),
                  alto=rng.uniform(0.7, 1.1))
    for (x, y) in ((-pa / 2 + 3.5, -pf / 2 + 0.7), (-pa / 2 + 0.6, 5.0)):
        lib.poner("street_lamp_01", (x, y, PLAZA), sub, rot_z=0, alto=4.6)
        bpy.ops.object.light_add(type="POINT", location=(x, y, PLAZA + 4.3))
        bpy.context.active_object.data.energy = 60
        bpy.context.active_object.data.color = (0.75, 0.82, 1.0)
        bk.mover(bpy.context.active_object, sub)
    for (x, y, r) in ((-5, -pf / 2 + 0.9, 0), (5, -pf / 2 + 0.9, 0)):
        lib.poner("modular_street_seating", (x, y, PLAZA), sub, rot_z=r, largo=3.0)
    trasladar(sub, cx, cy)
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
    em.inputs["Strength"].default_value = 0.18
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
        dist_c = r.uniform(55, 300)
        x, y = math.cos(ang) * dist_c, math.sin(ang) * dist_c
        if Vector((x, y)).normalized().dot(hacia_camara) > -0.15:
            continue  # solo detrás y a los lados del edificio: nada entre la cámara y el estudio
        puestos += 1
        w, d, h = r.uniform(12, 28), r.uniform(12, 28), r.uniform(10, 18 + dist_c * 0.22)
        bk.caja("bloque", (w, d, h), (x, y, h / 2), mat, sub, rot_z=r.choice((0, 0.3, -0.2, math.pi / 4)))
    bk.unir([o for o in sub.objects], "ciudad")
    # Luces sueltas de la ciudad (farolas, ventanas, coches): el desenfoque las convierte en el bokeh de la imagen
    luces = []
    tonos = [bk.emisivo(f"luz_ciudad_{k}", c, 30) for k, c in enumerate((0xFFC27A, 0x6FA8FF, 0xB07BFF, 0xFF7AB0))]
    puestas = 0
    # Desde 18° de altura, detrás del edificio se ve el suelo de 40 a 250 m: ahí van las luces
    while puestas < 700:
        x, y = r.uniform(-160, 170), r.uniform(28, 260)
        if abs(x) < 30 and y < 45:
            continue
        puestas += 1
        bpy.ops.mesh.primitive_ico_sphere_add(radius=r.uniform(0.2, 0.55), subdivisions=1,
                                              location=(x, y, r.choice((0.6, 0.6, 4.0)) + r.uniform(0, 18) * r.random()))
        o = bpy.context.active_object
        o.data.materials.append(r.choice(tonos))
        o.visible_shadow = False
        bk.mover(o, sub)
        luces.append(o)
    bk.unir(luces, "luces_ciudad")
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
    s.cycles.texture_limit_render = "1024"  # las personas y los muebles miden decenas de píxeles: 4K no aporta
    s.render.resolution_x, s.render.resolution_y = ancho, alto
    s.render.fps = FPS
    s.frame_start, s.frame_end = 1, PERIODO
    # Khronos PBR Neutral conserva la saturación de los neones y las luces de color (AgX las lleva al pastel)
    s.view_settings.view_transform = "Khronos PBR Neutral"
    s.view_settings.look = "None"
    s.view_settings.exposure = 0.3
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


def oscurecer(lib: bk.Biblioteca, nombre: str, factor: float) -> None:
    """Los tableros blancos de Poly Haven brillan demasiado bajo la luz de color: se oscurecen (como en la imagen)."""
    col, _, _ = lib.modelo(nombre)
    for o in col.all_objects:
        for ms in getattr(o, "material_slots", []):
            mat = ms.material
            if mat and mat.node_tree and not mat.get("oscurecido"):
                for n in mat.node_tree.nodes:
                    if n.type == "BSDF_PRINCIPLED" and not n.inputs["Base Color"].is_linked:
                        n.inputs["Base Color"].default_value = tuple(c * factor for c in n.inputs["Base Color"].default_value[:3]) + (1,)
                    if n.type == "BSDF_PRINCIPLED" and n.inputs["Base Color"].is_linked:
                        mezcla = mat.node_tree.nodes.new("ShaderNodeVectorMath")
                        mezcla.operation = "SCALE"
                        mezcla.inputs["Scale"].default_value = factor
                        origen = n.inputs["Base Color"].links[0].from_socket
                        mat.node_tree.links.new(origen, mezcla.inputs[0])
                        mat.node_tree.links.new(mezcla.outputs["Vector"], n.inputs["Base Color"])
                mat["oscurecido"] = True


def ambiente_exterior(col):
    """La ilustración baña el edificio de violeta desde la izquierda y de azul desde la derecha."""
    for nombre, pos, color, energia in (("violeta", (-30, -25, 30), 0x7A4BFF, 60000), ("azul", (35, -20, 22), 0x2F6BFF, 35000)):
        bpy.ops.object.light_add(type="AREA", location=pos)
        luz = bpy.context.active_object
        luz.name = f"ambiente_{nombre}"
        luz.data.size = 20
        luz.data.energy = energia
        luz.data.color = bk.rgb(color)[:3]
        bk.apuntar(luz, (0, 0, 10))
        bk.mover(luz, col)


def gente(col) -> None:
    """Personas de Mixamo: la mayoría escribiendo en su puesto (como en la imagen), algunas charlando o riéndose, dos
    de pie junto a la sala de reuniones y alguien cruzando el pasillo. Todo cíclico en el periodo del vídeo."""
    if not personas.Elenco.disponible():
        print("AVISO: sin personas (faltan los FBX de Mixamo en render/.mixamo/)")
        return
    elenco = personas.Elenco(col, PERIODO, FPS, semilla=9, excluir=("claire",))  # Claire es de dibujos animados
    elenco.cargar()
    r = random.Random(13)
    sentados = ["Typing"] * 6 + ["Sitting Talking", "Sitting Laughing", "Sitting Idle", "Talking"]
    for clave, pies, giro in ASIENTOS:
        if r.random() < 0.4:
            elenco.poner(r.choice(sentados), pies, giro)
    for clave, pies, giro in DE_PIE:
        elenco.poner(r.choice(["Talking On A Cell Phone", "Idle"]), pies, giro)
    for k, (clave, desde, hasta) in enumerate(PASILLOS):
        if clave not in ("programacion", "arte", "qa"):
            continue
        # El circuito, centrado en el pasillo y con el carril de vuelta hacia la fachada (-Y)
        centro = (desde + hasta) / 2 - Vector((0, CARRIL / 2, 0))
        caminar(elenco.poner("Walking", centro, 0), centro, fase=(k * 0.37) % 1)


VELOCIDAD_PASEO = 1.6  # m/s: lo que anda la animación Walking con la altura de los figurantes (comprobar_paseo.py)
CARRIL = 1.2  # separación entre la ida y la vuelta del circuito (m)


def circuito(centro: Vector, largo: float, radio: float, s: float):
    """Punto y dirección en un estadio (dos rectas paralelas al eje X unidas por dos medias vueltas), a la distancia
    `s` del inicio. Se recorre en sentido antihorario visto desde arriba: ida hacia +X por el carril de atrás (+Y),
    vuelta hacia -X por el de delante."""
    recta = largo
    curva = math.pi * radio
    total = 2 * recta + 2 * curva
    s %= total
    x0, x1 = centro.x - largo / 2, centro.x + largo / 2
    if s < recta:  # ida, carril de delante (-Y), hacia +X
        return Vector((x0 + s, centro.y - radio, centro.z)), Vector((1, 0, 0))
    s -= recta
    if s < curva:  # media vuelta por la derecha
        a = -math.pi / 2 + s / radio
        return Vector((x1 + radio * math.cos(a), centro.y + radio * math.sin(a), centro.z)), Vector((-math.sin(a), math.cos(a), 0))
    s -= curva
    if s < recta:  # vuelta, carril de atrás (+Y), hacia -X
        return Vector((x1 - s, centro.y + radio, centro.z)), Vector((-1, 0, 0))
    s -= recta
    a = math.pi / 2 + s / radio  # media vuelta por la izquierda
    return Vector((x0 + radio * math.cos(a), centro.y + radio * math.sin(a), centro.z)), Vector((-math.sin(a), math.cos(a), 0))


def rumbo(d: Vector) -> float:
    """Giro en Z para que una persona de Mixamo (que con giro 0 mira a -Y) mire hacia `d`."""
    return math.atan2(d.x, -d.y)


def caminar(raiz, centro: Vector, fase: float = 0.0, paso: int = 2) -> None:
    """Recorre un circuito cerrado en un periodo exacto, mirando siempre hacia donde avanza. La animación Walking va
    en el sitio (`personas.Elenco` le quita el avance de la cadera); el desplazamiento lo pone este recorrido, con
    la longitud que la animación anda en un periodo (así los pies no patinan). `fase`: 0–1, dónde empieza."""
    total = VELOCIDAD_PASEO * PERIODO / FPS  # metros que anda en un periodo
    radio = CARRIL / 2
    largo = (total - 2 * math.pi * radio) / 2
    giro_anterior = None
    for f in range(0, PERIODO + 1, paso):
        p, d = circuito(centro, largo, radio, (fase + f / PERIODO) * total)
        g = rumbo(d)
        if giro_anterior is not None:  # sin saltos de 2π entre claves
            while g - giro_anterior > math.pi:
                g -= 2 * math.pi
            while g - giro_anterior < -math.pi:
                g += 2 * math.pi
        giro_anterior = g
        raiz.location = p
        raiz.rotation_euler = (0, 0, g)
        raiz.keyframe_insert("location", frame=1 + f)
        raiz.keyframe_insert("rotation_euler", index=2, frame=1 + f)
    for c in bk._curvas(raiz.animation_data):
        for k in c.keyframe_points:
            k.interpolation = "LINEAR"
        m = c.modifiers.new("CYCLES")
        if c.data_path == "rotation_euler":
            m.mode_before = m.mode_after = "REPEAT_OFFSET"  # cada vuelta suma 2π: sigue girando sin volver atrás


def construir(rapido: bool = False):
    """`rapido`: solo la estructura, sin modelos de Poly Haven (para encuadrar en segundos)."""
    bk.limpiar()
    lib = bk.Biblioteca()
    if rapido:
        lib.poner = lambda *a, **k: None
    m = Mats()
    if not rapido:
        oscurecer(lib, "metal_office_desk", 0.25)
    edificio = bk.coleccion("edificio")
    for i, (clave, _, color) in enumerate(PLANTAS):
        planta(i, clave, color, m, lib, edificio)
    azotea(m, lib, edificio)
    hueco_ascensor(m, edificio)
    cabina(m, bk.coleccion("ascensor"))
    entorno(lib, bk.coleccion("exterior"))
    ciudad(bpy.data.collections["exterior"])
    ambiente_exterior(bpy.data.collections["exterior"])
    if not rapido:
        gente(bk.coleccion("gente", edificio))
    mundo()
    camara()


def argumentos() -> dict:
    args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    out = {"muestras": 64, "ancho": 1600, "alto": 1200}
    i = 0
    while i < len(args):
        clave = args[i].lstrip("-")
        if i + 1 < len(args) and not args[i + 1].startswith("--"):
            out[clave] = args[i + 1]
            i += 2
        else:
            out[clave] = "1"
            i += 1
    return out


if __name__ == "__main__":
    a = argumentos()
    construir(rapido="rapido" in a)
    render(int(a["muestras"]), int(a["ancho"]), int(a["alto"]))
    if "guardar" in a:
        Path(a["guardar"]).parent.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(a["guardar"]).resolve()))
    if "vista" in a:
        bpy.context.scene.frame_set(int(a.get("fotograma", 1)))
        bpy.context.scene.render.filepath = str(Path(a["vista"]).resolve())
        bpy.ops.render.render(write_still=True)
