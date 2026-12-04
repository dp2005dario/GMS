"""Utilidades compartidas por las escenas de Blender de GMS (ADR 0017): materiales, primitivas, biblioteca de modelos de
Poly Haven instanciados y animación cíclica. Se importa desde los scripts de cada escena (`render/<escena>/escena.py`).
"""

import math
from pathlib import Path

import bpy
from mathutils import Vector

RAIZ = Path(__file__).resolve().parents[1]
POLYHAVEN = RAIZ / ".cache" / "polyhaven"


def limpiar() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def coleccion(nombre: str, padre=None):
    col = bpy.data.collections.new(nombre)
    (padre or bpy.context.scene.collection).children.link(col)
    return col


def rgb(hexa: int) -> tuple[float, float, float, float]:
    """Color sRGB (0xRRGGBB) a lineal, como lo espera Cycles."""

    def lin(c: float) -> float:
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    return (lin((hexa >> 16 & 255) / 255), lin((hexa >> 8 & 255) / 255), lin((hexa & 255) / 255), 1.0)


# ---------- Materiales ----------


def _nuevo(nombre: str):
    m = bpy.data.materials.new(nombre)
    return m, m.node_tree.nodes, m.node_tree.links


def principled(nombre: str, color=0x808080, rough=0.5, metal=0.0, emision=None, fuerza=0.0, coat=0.0):
    m, n, _ = _nuevo(nombre)
    p = n["Principled BSDF"]
    p.inputs["Base Color"].default_value = rgb(color) if isinstance(color, int) else color
    p.inputs["Roughness"].default_value = rough
    p.inputs["Metallic"].default_value = metal
    p.inputs["Coat Weight"].default_value = coat
    if emision is not None:
        p.inputs["Emission Color"].default_value = rgb(emision) if isinstance(emision, int) else emision
        p.inputs["Emission Strength"].default_value = fuerza
    return m


def emisivo(nombre: str, color: int, fuerza: float):
    """Neón: emisión pura (sin sombra propia), visible también en reflejos."""
    m, n, l = _nuevo(nombre)
    n.remove(n["Principled BSDF"])
    e = n.new("ShaderNodeEmission")
    e.inputs["Color"].default_value = rgb(color)
    e.inputs["Strength"].default_value = fuerza
    l.new(e.outputs[0], n["Material Output"].inputs["Surface"])
    return m


def cristal(nombre: str, tinte=0xb8d4ff, reflejo=0.9, opacidad=0.12):
    """Cristal arquitectónico fino: transparente con reflejo de Fresnel. Sin refracción (es una lámina), así no hay
    cáusticas ni ruido y se ve el interior como en la imagen."""
    m, n, l = _nuevo(nombre)
    n.remove(n["Principled BSDF"])
    t = n.new("ShaderNodeBsdfTransparent")
    t.inputs["Color"].default_value = rgb(tinte)
    g = n.new("ShaderNodeBsdfGlossy")
    g.inputs["Roughness"].default_value = 0.02
    g.inputs["Color"].default_value = (reflejo, reflejo, reflejo, 1)
    d = n.new("ShaderNodeBsdfDiffuse")
    d.inputs["Color"].default_value = rgb(0x0b1220)
    fr = n.new("ShaderNodeLayerWeight")
    fr.inputs["Blend"].default_value = 0.18
    capa = n.new("ShaderNodeMixShader")  # un poco de cuerpo para que el cristal no desaparezca
    capa.inputs["Fac"].default_value = opacidad
    l.new(t.outputs[0], capa.inputs[1])
    l.new(d.outputs[0], capa.inputs[2])
    mix = n.new("ShaderNodeMixShader")
    l.new(fr.outputs["Fresnel"], mix.inputs["Fac"])
    l.new(capa.outputs[0], mix.inputs[1])
    l.new(g.outputs[0], mix.inputs[2])
    l.new(mix.outputs[0], n["Material Output"].inputs["Surface"])
    m.surface_render_method = "BLENDED" if hasattr(m, "surface_render_method") else None
    return m


def imagen_material(nombre: str, imagen, fuerza: float, desplazar_por_segundo: float = 0.0, periodo: int = 0):
    """Pantalla: imagen emisiva; si `desplazar_por_segundo`, el contenido se desliza en bucle (código que avanza)."""
    m, n, l = _nuevo(nombre)
    n.remove(n["Principled BSDF"])
    tex = n.new("ShaderNodeTexImage")
    tex.image = imagen
    tex.interpolation = "Linear"
    e = n.new("ShaderNodeEmission")
    e.inputs["Strength"].default_value = fuerza
    l.new(tex.outputs["Color"], e.inputs["Color"])
    # Un poco de reflejo encima, como una pantalla de verdad
    g = n.new("ShaderNodeBsdfGlossy")
    g.inputs["Roughness"].default_value = 0.08
    add = n.new("ShaderNodeAddShader")
    l.new(e.outputs[0], add.inputs[0])
    mixg = n.new("ShaderNodeMixShader")
    mixg.inputs["Fac"].default_value = 0.94
    l.new(g.outputs[0], mixg.inputs[1])
    l.new(e.outputs[0], mixg.inputs[2])
    l.new(mixg.outputs[0], n["Material Output"].inputs["Surface"])
    if desplazar_por_segundo and periodo:
        coord = n.new("ShaderNodeTexCoord")
        mapa = n.new("ShaderNodeMapping")
        l.new(coord.outputs["UV"], mapa.inputs["Vector"])
        l.new(mapa.outputs["Vector"], tex.inputs["Vector"])
        tex.extension = "REPEAT"
        ciclico(mapa.inputs["Location"], 1, 0.0, 1.0, periodo)
    return m


def ciclico(socket_o_obj, indice: int, desde: float, hasta: float, periodo: int, ruta: str = "default_value"):
    """Anima un valor de `desde` a `hasta` linealmente en `periodo` fotogramas y lo repite: el bucle del vídeo cierra
    sin salto si `hasta - desde` es un ciclo completo (1.0 en UV, 2π en ángulos)."""
    socket_o_obj.keyframe_insert(ruta, index=indice, frame=0) if False else None
    v = getattr(socket_o_obj, ruta)
    v[indice] = desde
    socket_o_obj.keyframe_insert(ruta, index=indice, frame=1)
    v[indice] = hasta
    socket_o_obj.keyframe_insert(ruta, index=indice, frame=1 + periodo)
    _lineal_y_ciclico(socket_o_obj)


def _lineal_y_ciclico(propietario) -> None:
    datos = propietario.id_data if hasattr(propietario, "id_data") else propietario
    anim = datos.animation_data
    if not anim or not anim.action:
        return
    for curva in _curvas(anim):
        for k in curva.keyframe_points:
            k.interpolation = "LINEAR"
        if not any(m.type == "CYCLES" for m in curva.modifiers):
            curva.modifiers.new("CYCLES")


def _curvas(anim):
    """Curvas F de una acción, con el modelo de capas de Blender 4.4+ o el antiguo."""
    accion = anim.action
    if hasattr(accion, "fcurves") and len(getattr(accion, "fcurves", [])):
        return list(accion.fcurves)
    out = []
    for capa in getattr(accion, "layers", []):
        for tira in capa.strips:
            for bolsa in tira.channelbags:
                out.extend(bolsa.fcurves)
    return out


def parpadeo(socket, base: float, pico: float, periodo: int, fase: int = 0, encendido: int = 6) -> None:
    """Baliza: `pico` durante `encendido` fotogramas cada `periodo`, `base` el resto. Cíclico."""
    for f, v in ((0, base), (fase, base), (fase + 1, pico), (fase + encendido, pico), (fase + encendido + 1, base), (periodo, base)):
        socket.default_value = v
        socket.keyframe_insert("default_value", frame=1 + f)
    _lineal_y_ciclico(socket)
    for curva in _curvas(socket.id_data.animation_data):
        for k in curva.keyframe_points:
            k.interpolation = "CONSTANT"


# ---------- Geometría ----------


def caja(nombre: str, tam, pos, mat, col, rot_z: float = 0.0, bisel: float = 0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos, rotation=(0, 0, rot_z))
    o = bpy.context.active_object
    o.name = nombre
    o.scale = tam
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bisel:
        b = o.modifiers.new("bisel", "BEVEL")
        b.width = bisel
        b.segments = 2
    o.data.materials.append(mat)
    mover(o, col)
    return o


def losa_redondeada(nombre: str, ancho: float, fondo: float, grosor: float, radio: float, pos, mat, col, lados: int = 8):
    """Prisma con las esquinas redondeadas en planta (forjados, cubiertas y la plaza de la imagen)."""
    import bmesh

    hx, hy = ancho / 2 - radio, fondo / 2 - radio
    puntos = []
    for cx, cy, a0 in ((hx, hy, 0), (-hx, hy, 90), (-hx, -hy, 180), (hx, -hy, 270)):
        for k in range(lados + 1):
            a = math.radians(a0 + 90 * k / lados)
            puntos.append((cx + radio * math.cos(a), cy + radio * math.sin(a)))
    malla = bpy.data.meshes.new(nombre)
    bm = bmesh.new()
    abajo = [bm.verts.new((x, y, -grosor / 2)) for x, y in puntos]
    cara = bm.faces.new(abajo)
    hecho = bmesh.ops.extrude_face_region(bm, geom=[cara])
    arriba = [v for v in hecho["geom"] if isinstance(v, bmesh.types.BMVert)]
    bmesh.ops.translate(bm, verts=arriba, vec=(0, 0, grosor))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bm.to_mesh(malla)
    bm.free()
    o = bpy.data.objects.new(nombre, malla)
    o.location = pos
    malla.materials.append(mat)
    col.objects.link(o)
    b = o.modifiers.new("canto", "BEVEL")
    b.width = min(0.05, grosor / 4)
    b.segments = 2
    b.limit_method = "ANGLE"
    return o


def cilindro(nombre: str, radio: float, alto: float, pos, mat, col, rot=(0, 0, 0), lados: int = 16):
    bpy.ops.mesh.primitive_cylinder_add(vertices=lados, radius=radio, depth=alto, location=pos, rotation=rot)
    o = bpy.context.active_object
    o.name = nombre
    o.data.materials.append(mat)
    mover(o, col)
    return o


def barra(nombre: str, a, b, grosor: float, mat, col, lados: int = 8):
    """Cilindro de `a` a `b` (celosías, cables, perfiles)."""
    a, b = Vector(a), Vector(b)
    d = b - a
    o = cilindro(nombre, grosor, d.length, (a + b) / 2, mat, col, lados=lados)
    o.rotation_mode = "QUATERNION"
    o.rotation_quaternion = d.to_track_quat("Z", "Y")
    return o


def mover(o, col) -> None:
    for c in list(o.users_collection):
        c.objects.unlink(o)
    col.objects.link(o)


def unir(objetos, nombre: str):
    """Une mallas con el mismo papel en una sola (menos objetos, render más rápido)."""
    if not objetos:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for o in objetos:
        for m in o.modifiers:
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=m.name)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objetos[0]
    bpy.ops.object.join()
    o = bpy.context.active_object
    o.name = nombre
    return o


# ---------- Biblioteca de modelos (Poly Haven) ----------


class Biblioteca:
    """Importa cada modelo una vez en una colección oculta y lo coloca como instancia de colección (memoria y tiempo de
    carga constantes aunque haya cien sillas)."""

    def __init__(self, max_tris: int = 150_000) -> None:
        self.max_tris = max_tris
        self.col = coleccion("biblioteca")
        self.col.hide_render = True
        self.col.hide_viewport = True
        self.modelos: dict[str, tuple] = {}

    def modelo(self, nombre: str):
        if nombre in self.modelos:
            return self.modelos[nombre]
        ruta = POLYHAVEN / nombre / f"{nombre}.gltf"
        if not ruta.exists():
            raise FileNotFoundError(f"{ruta}: ejecuta antes `python render/comun/polyhaven.py`")
        antes = set(bpy.data.objects)
        bpy.ops.import_scene.gltf(filepath=str(ruta))
        nuevos = [o for o in bpy.data.objects if o not in antes]
        # Presupuesto de triángulos: un árbol de Poly Haven trae 2 millones; repetido no cabe en 12 GB. Se simplifica
        # al importarlo (a esta distancia y con desenfoque no se nota).
        mallas = [o for o in nuevos if o.type == "MESH"]
        tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in mallas)
        if tris > self.max_tris:
            for o in mallas:
                d = o.modifiers.new("simplificar", "DECIMATE")
                d.ratio = self.max_tris / tris
                bpy.context.view_layer.objects.active = o
                bpy.ops.object.modifier_apply(modifier=d.name)
        col = bpy.data.collections.new(f"ph_{nombre}")
        self.col.children.link(col)
        for o in nuevos:
            mover(o, col)
        # Caja envolvente del modelo (en su origen): para escalarlo a un tamaño real
        mins = Vector((1e9, 1e9, 1e9))
        maxs = Vector((-1e9, -1e9, -1e9))
        for o in nuevos:
            if o.type != "MESH":
                continue
            for c in o.bound_box:
                w = o.matrix_world @ Vector(c)
                mins = Vector(map(min, mins, w))
                maxs = Vector(map(max, maxs, w))
        self.modelos[nombre] = (col, mins, maxs)
        return self.modelos[nombre]

    def poner(self, nombre: str, pos, col, rot_z: float = 0.0, alto: float | None = None, largo: float | None = None,
              escala: float = 1.0, indice: int = 0):
        coleccion_modelo, mins, maxs = self.modelo(nombre)
        tam = maxs - mins
        if alto:
            escala = alto / max(tam.z, 1e-6)
        elif largo:
            escala = largo / max(tam.x, tam.y, 1e-6)
        e = bpy.data.objects.new(f"{nombre}", None)
        e.instance_type = "COLLECTION"
        e.instance_collection = coleccion_modelo
        e.location = Vector(pos) - Vector((0, 0, mins.z * escala))
        e.rotation_euler = (0, 0, rot_z)
        e.scale = (escala, escala, escala)
        e.pass_index = indice
        col.objects.link(e)
        return e


def apuntar(objeto, destino) -> None:
    d = Vector(destino) - objeto.location
    objeto.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def grados(g: float) -> float:
    return math.radians(g)
