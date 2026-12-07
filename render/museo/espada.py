"""Contenido propio de la demo del museo (pantalla 7), generado en Blender sin nada de fuera (CC0, del propio GMS).

- Espada rúnica v1, v2 y v3: partes con nombre («Hoja», «Guarda», «Empuñadura», «Pomo», «Gema»), una textura 4K
  con runas que brillan, el punto de agarre («Agarre») y una malla de colisión («Colision») marcados con extras
  `gms_tipo` para los rayos X de la web.
    · v1: la primera, sin gema y con poco brillo.
    · v2: con gema y el brillo muy alto (lo que Rafa pide bajar «en móviles»).
    · v3: la hoja un 21 % más larga (Lucía pidió un 20 %) y el brillo moderado.
- Runas de la hoja: la textura sola (4096 px), como asset de tipo textura.
- Icono de habilidad: PNG de 512 px con transparencia, como asset de interfaz.

Uso: blender -b --factory-startup -P render/museo/espada.py -- [--salida apps/web/public/assets/demo]
"""

import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np

RAIZ = Path(__file__).resolve().parents[2]
SALIDA = RAIZ / "apps/web/public/assets/demo"
LADO = 4096
SEMILLA = 7

# Hoja: longitud (m) de cada versión. v3 = v2 × 1,21
HOJA = {1: 0.80, 2: 0.80, 3: 0.968}
BRILLO = {1: 1.0, 2: 4.5, 3: 1.6}


def args() -> Path:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    if "--salida" in argv:
        return Path(argv[argv.index("--salida") + 1]).resolve()
    return SALIDA


def limpiar() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


# ---------- Textura de las runas ----------


def segmento(canvas, a, b, radio, intensidad=1.0, halo=0.0):
    """Dibuja un trazo con antialias (y un halo suave) en `canvas` (alto × ancho), coordenadas en píxeles."""
    h, w = canvas.shape
    margen = radio * (6 if halo else 2) + 2
    x0, x1 = int(max(0, min(a[0], b[0]) - margen)), int(min(w, max(a[0], b[0]) + margen))
    y0, y1 = int(max(0, min(a[1], b[1]) - margen)), int(min(h, max(a[1], b[1]) + margen))
    if x1 <= x0 or y1 <= y0:
        return
    ys, xs = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    ax, ay = a
    dx, dy = b[0] - ax, b[1] - ay
    largo2 = max(dx * dx + dy * dy, 1e-6)
    t = np.clip(((xs - ax) * dx + (ys - ay) * dy) / largo2, 0, 1)
    d = np.hypot(xs - (ax + t * dx), ys - (ay + t * dy))
    trazo = np.clip(radio + 1 - d, 0, 1) * intensidad
    if halo:
        trazo = np.maximum(trazo, np.exp(-((d / (radio * 4)) ** 2)) * halo)
    region = canvas[y0:y1, x0:x1]
    np.maximum(region, trazo, out=region)


def runas(lado: int) -> np.ndarray:
    """RGB (lado × lado, 0–1): acero azulado y una columna de runas en la franja de la hoja (u 0,05–0,45)."""
    rng = np.random.default_rng(SEMILLA)
    v = np.linspace(0, 1, lado, dtype=np.float32)[:, None]
    u = np.linspace(0, 1, lado, dtype=np.float32)[None, :]
    # Acero: más claro en el filo (u lejos del centro de la franja), un poco más oscuro hacia la punta
    centro = 0.25
    filo = np.clip(np.abs(u - centro) / 0.2, 0, 1) ** 2
    base = np.stack(
        [
            0.10 + 0.10 * filo - 0.02 * v,
            0.12 + 0.11 * filo - 0.02 * v,
            0.17 + 0.12 * filo - 0.01 * v,
        ],
        axis=-1,
    )
    base = np.broadcast_to(base, (lado, lado, 3)).copy()
    # Fuera de la franja de la hoja: metal neutro (la usan solo las runas sueltas como textura)
    luz = np.zeros((lado, lado), np.float32)
    s = lado / 4096
    y = 0.10 * lado
    while y < 0.90 * lado:
        alto = rng.uniform(150, 210) * s
        ancho = 120 * s
        cx = centro * lado
        puntos = [(cx + rng.uniform(-1, 1) * ancho / 2, y + rng.uniform(0, 1) * alto) for _ in range(5)]
        # Un trazo vertical (el «tallo» de la runa) y 2–3 ramas
        segmento(luz, (cx, y), (cx, y + alto), 9 * s, 1.0, 0.45)
        for i in range(rng.integers(2, 4)):
            a = (cx, y + alto * rng.uniform(0.1, 0.8))
            segmento(luz, a, puntos[i], 8 * s, 1.0, 0.45)
        y += alto + rng.uniform(70, 110) * s
    # Borde del filo con una línea fina de luz
    for lado_u in (centro - 0.17, centro + 0.17):
        segmento(luz, (lado_u * lado, 0.04 * lado), (lado_u * lado, 0.96 * lado), 3 * s, 0.55, 0.0)
    color = np.array([0.32, 0.72, 1.0], np.float32)
    rgb = base * (1 - luz[..., None]) + color * luz[..., None]
    return np.clip(rgb, 0, 1)


def imagen(nombre: str, rgb: np.ndarray, ruta: Path, formato: str, alfa: np.ndarray | None = None) -> bpy.types.Image:
    alto, ancho = rgb.shape[:2]
    img = bpy.data.images.new(nombre, ancho, alto, alpha=alfa is not None)
    rgba = np.ones((alto, ancho, 4), np.float32)
    rgba[..., :3] = rgb
    if alfa is not None:
        rgba[..., 3] = alfa
    # Blender guarda las filas de abajo arriba
    img.pixels.foreach_set(np.flipud(rgba).ravel())
    img.filepath_raw = str(ruta)
    img.file_format = formato
    ruta.parent.mkdir(parents=True, exist_ok=True)
    if formato == "JPEG":
        bpy.context.scene.render.image_settings.quality = 90
        img.save(filepath=str(ruta), quality=90)
    else:
        img.save(filepath=str(ruta))
    return img


def icono(ruta: Path) -> None:
    """Icono de habilidad: círculo con borde violeta y una runa que brilla, fondo transparente."""
    n = 512
    ys, xs = np.mgrid[0:n, 0:n].astype(np.float32)
    r = np.hypot(xs - n / 2, ys - n / 2) / (n / 2)
    alfa = np.clip((0.96 - r) * 60, 0, 1)
    fondo = np.stack([0.05 + 0.10 * (1 - r), 0.04 + 0.05 * (1 - r), 0.16 + 0.22 * (1 - r)], -1)
    aro = np.exp(-(((r - 0.86) / 0.035) ** 2))
    rgb = fondo + aro[..., None] * np.array([0.55, 0.45, 1.0], np.float32)
    luz = np.zeros((n, n), np.float32)
    c = n / 2
    segmento(luz, (c, c - 150), (c, c + 150), 13, 1.0, 0.6)
    segmento(luz, (c, c - 40), (c + 95, c - 125), 12, 1.0, 0.6)
    segmento(luz, (c, c + 30), (c - 100, c - 60), 12, 1.0, 0.6)
    segmento(luz, (c, c + 80), (c + 80, c + 140), 11, 1.0, 0.6)
    rgb = rgb * (1 - luz[..., None]) + np.array([0.45, 0.85, 1.0], np.float32) * luz[..., None]
    imagen("icono", np.clip(rgb, 0, 1), ruta, "PNG", alfa)


# ---------- Malla ----------


def objeto(nombre: str, verts, caras, material, uvs=None) -> bpy.types.Object:
    malla = bpy.data.meshes.new(nombre)
    malla.from_pydata(verts, [], caras)
    malla.update()
    if uvs is not None:
        capa = malla.uv_layers.new(name="UVMap")
        for poly in malla.polygons:
            for li in poly.loop_indices:
                capa.data[li].uv = uvs[malla.loops[li].vertex_index]
    malla.materials.append(material)
    for poly in malla.polygons:
        poly.use_smooth = False
    obj = bpy.data.objects.new(nombre, malla)
    bpy.context.scene.collection.objects.link(obj)
    return obj


def ancho_hoja(t: float) -> float:
    """Medio ancho de la hoja a lo largo (t 0 = guarda, 1 = punta): hoja de sauce con punta larga."""
    base = 0.040 + 0.006 * math.sin(math.pi * min(t / 0.7, 1))
    if t > 0.78:
        base *= max(0.0, 1 - ((t - 0.78) / 0.22) ** 1.3)
    return max(base, 0.0008)


def hoja(largo: float, z0: float, material, segmentos: int) -> bpy.types.Object:
    seccion = [(-1, 0), (-0.55, 0.6), (0, 1), (0.55, 0.6), (1, 0), (0.55, -0.6), (0, -1), (-0.55, -0.6)]
    grosor = 0.011
    verts, uvs, caras = [], [], []
    for i in range(segmentos + 1):
        t = i / segmentos
        w = ancho_hoja(t)
        g = grosor * (1 - 0.6 * t)
        for sx, sy in seccion:
            verts.append((sx * w, sy * g, z0 + t * largo))
            uvs.append((0.25 + sx * w / 0.046 * 0.17, 0.04 + 0.92 * t))
    n = len(seccion)
    for i in range(segmentos):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            caras.append((a, b, b + n, a + n))
    caras.append(tuple(reversed(range(n))))  # tapa de la base (dentro de la guarda)
    punta = len(verts)
    verts.append((0, 0, z0 + largo + 0.004))
    uvs.append((0.25, 0.97))
    for j in range(n):
        a, b = segmentos * n + j, segmentos * n + (j + 1) % n
        caras.append((a, b, punta))
    return objeto("Hoja", verts, caras, material, uvs)


def revolucion(nombre, perfil, lados, material, z0=0.0) -> bpy.types.Object:
    """Sólido de revolución alrededor de Z: `perfil` = [(radio, z)] de abajo arriba."""
    verts, caras = [], []
    for r, z in perfil:
        for k in range(lados):
            a = 2 * math.pi * k / lados
            verts.append((r * math.cos(a), r * math.sin(a), z0 + z))
    for i in range(len(perfil) - 1):
        for k in range(lados):
            a, b = i * lados + k, i * lados + (k + 1) % lados
            caras.append((a, b, b + lados, a + lados))
    caras.append(tuple(reversed(range(lados))))
    ultimo = (len(perfil) - 1) * lados
    caras.append(tuple(range(ultimo, ultimo + lados)))
    return objeto(nombre, verts, caras, material)


def guarda(z: float, material) -> bpy.types.Object:
    """Brazos curvos hacia la hoja, de sección elíptica, con un bloque central."""
    lados, pasos = 14, 44
    verts, caras = [], []
    for signo in (-1, 1):
        inicio = len(verts)
        for i in range(pasos + 1):
            t = i / pasos
            x = signo * (0.02 + 0.15 * t)
            zc = z + 0.035 * t**2 + 0.012 * math.sin(math.pi * t)
            r = 0.016 * (1 - 0.55 * t) + 0.004 * math.sin(6 * math.pi * t) ** 2
            for k in range(lados):
                a = 2 * math.pi * k / lados
                verts.append((x, r * math.cos(a), zc + r * 1.3 * math.sin(a)))
        for i in range(pasos):
            for k in range(lados):
                a = inicio + i * lados + k
                b = inicio + i * lados + (k + 1) % lados
                caras.append((a, b, b + lados, a + lados) if signo > 0 else (a, a + lados, b + lados, b))
        fin = inicio + pasos * lados
        caras.append(tuple(range(fin, fin + lados)) if signo > 0 else tuple(reversed(range(fin, fin + lados))))
    obj = objeto("Guarda", verts, caras, material)
    # Bloque central
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(0.05, 0.03, 0.045), verts=bm.verts)
    bmesh.ops.translate(bm, vec=(0, 0, z), verts=bm.verts)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=0.006, segments=3, affect="EDGES")
    extra = bpy.data.meshes.new("bloque")
    bm.to_mesh(extra)
    bm.free()
    centro = bpy.data.objects.new("bloque", extra)
    bpy.context.scene.collection.objects.link(centro)
    centro.data.materials.append(material)
    unir(obj, [centro])
    return obj


def unir(destino, otros):
    bpy.ops.object.select_all(action="DESELECT")
    for o in [destino, *otros]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = destino
    bpy.ops.object.join()


def material(nombre, color, metal, rugosidad, textura=None, brillo=0.0, emision=(0, 0, 0)) -> bpy.types.Material:
    mat = bpy.data.materials.new(nombre)
    mat.use_nodes = True
    nodos = mat.node_tree.nodes
    bsdf = nodos["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Roughness"].default_value = rugosidad
    if textura is not None:
        tex = nodos.new("ShaderNodeTexImage")
        tex.image = textura
        mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if brillo:
            mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
            bsdf.inputs["Emission Strength"].default_value = brillo
    elif brillo:
        bsdf.inputs["Emission Color"].default_value = (*emision, 1)
        bsdf.inputs["Emission Strength"].default_value = brillo
    return mat


def vacio(nombre, posicion, tipo, tam=0.05) -> bpy.types.Object:
    obj = bpy.data.objects.new(nombre, None)
    obj.empty_display_type = "SPHERE"
    obj.empty_display_size = tam
    obj.location = posicion
    obj["gms_tipo"] = tipo
    bpy.context.scene.collection.objects.link(obj)
    return obj


def espada(version: int, textura, salida: Path) -> int:
    for obj in list(bpy.context.scene.collection.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    acero = material("Acero rúnico", (1, 1, 1), 0.85, 0.28, textura, BRILLO[version])
    oro = material("Guarnición", (0.62, 0.66, 0.78), 1.0, 0.32)
    cuero = material("Cuero", (0.08, 0.06, 0.07), 0.0, 0.7)
    gema = material("Gema", (0.2, 0.5, 1.0), 0.0, 0.1, brillo=BRILLO[version] * 1.5, emision=(0.25, 0.6, 1.0))

    pomo_alto, mango, z_guarda = 0.06, 0.2, 0.26
    # Pomo: esfera achatada con un remate
    perfil_pomo = [(0.0005, 0.0)] + [
        (0.032 * math.sin(math.pi * i / 22) + 0.0005, 0.05 * (1 - math.cos(math.pi * i / 22)) / 2) for i in range(1, 22)
    ]
    perfil_pomo += [(0.012, 0.052), (0.012, pomo_alto)]
    revolucion("Pomo", perfil_pomo, 36, oro)
    # Empuñadura: cuero enrollado (ondas en el radio)
    perfil_mango = [(0.016 + 0.0022 * abs(math.sin(math.pi * i / 4)), pomo_alto + mango * i / 60) for i in range(61)]
    revolucion("Empuñadura", perfil_mango, 48, cuero)
    guarda(z_guarda, oro)
    hoja(HOJA[version], z_guarda + 0.02, acero, 124)
    if version >= 2:
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.017, location=(0, -0.022, z_guarda))
        g = bpy.context.active_object
        g.name = "Gema"
        g.scale = (1, 0.45, 1)
        g.data.materials.append(gema)

    # Rayos X: punto de agarre y colisión (caja alrededor de la hoja y el mango)
    vacio("Agarre", (0, 0, pomo_alto + mango * 0.55), "agarre")
    vacio("Punta", (0, 0, z_guarda + 0.02 + HOJA[version]), "punta", 0.02)
    largo = z_guarda + 0.02 + HOJA[version]
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, largo / 2))
    col = bpy.context.active_object
    col.name = "Colision"
    col.scale = (0.34, 0.06, largo)
    col["gms_tipo"] = "colision"
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)

    triangulos = 0
    for obj in bpy.context.scene.objects:
        if obj.type == "MESH":
            obj.data.calc_loop_triangles()
            triangulos += len(obj.data.loop_triangles)
    ruta = salida / f"espada-runica-v{version}.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(ruta),
        export_format="GLB",
        export_extras=True,
        export_yup=True,
        export_apply=True,
        export_image_format="JPEG",
        export_jpeg_quality=90,
        export_materials="EXPORT",
    )
    print(f"v{version}: {triangulos} triángulos → {ruta.name} ({ruta.stat().st_size / 1e6:.1f} MB)")
    return triangulos


def main() -> None:
    salida = args()
    limpiar()
    textura = imagen("runas", runas(LADO), salida / "runas-de-la-hoja.jpg", "JPEG")
    icono(salida / "icono-de-habilidad.png")
    for version in (1, 2, 3):
        espada(version, textura, salida)


main()
