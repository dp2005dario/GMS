"""Personas animadas de Mixamo para las escenas de Blender (ADR 0017).

Los FBX están en `render/.mixamo/` (fuera de git: Mixamo no deja redistribuirlos):
- `personajes/*.fbx`: «With Skin», en T-pose. De cada uno se usan la malla y el esqueleto.
- `animaciones/*.fbx`: también vienen «With Skin». Solo se usa la acción del esqueleto; la malla se tira.

Qué arregla este módulo:
- **Nombres de los huesos.** Cada FBX trae su prefijo (`mixamorig:`, `mixamorig2:`, `mixamorig7:`…). Todos se
  renombran a `mixamorig:`. Blender actualiza los grupos de vértices y las curvas de la acción al renombrar.
- **Escala.** Cada personaje se lleva a una altura real (1,60–1,85 m). El desplazamiento de las caderas de cada
  animación se escala según el esqueleto de cada personaje: Remy viene al doble y, sin esto, flotaría sobre la silla.
- **«In Place».** Si una animación avanza (Walking avanza 1,77 m por ciclo), se le quita la deriva de la cadera. Así
  camina en el sitio y la escena la desplaza por su camino.
- **Bucle sin salto.** El vídeo dura `periodo` fotogramas. Cada persona reproduce una ventana de su animación a
  velocidad real (30 → 24 fps), desde un desfase propio. En los últimos `fundido` fotogramas, una segunda tira del NLA
  funde hacia la pose del principio: el último fotograma enlaza con el primero.
"""

import math
import random
import re
from pathlib import Path

import bpy
from mathutils import Vector

RAIZ = Path(__file__).resolve().parents[1] / ".mixamo"
FPS_MIXAMO = 30
PREFIJO = re.compile(r"^mixamorig\d*:")


def _importar(ruta: Path):
    antes = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=str(ruta), automatic_bone_orientation=False)
    nuevos = [o for o in bpy.data.objects if o not in antes]
    arm = next(o for o in nuevos if o.type == "ARMATURE")
    for b in arm.data.bones:
        b.name = PREFIJO.sub("mixamorig:", b.name)
    return arm, nuevos


def _curvas(accion):
    if hasattr(accion, "fcurves") and len(getattr(accion, "fcurves", [])):
        return list(accion.fcurves)
    out = []
    for capa in getattr(accion, "layers", []):
        for tira in capa.strips:
            for bolsa in tira.channelbags:
                out.extend(bolsa.fcurves)
    return out


def _altura_caderas(arm) -> float:
    """Altura de las caderas en reposo, en unidades del esqueleto (antes de la escala del objeto)."""
    return arm.data.bones["mixamorig:Hips"].head_local.length


class Elenco:
    """Personajes y animaciones cargados una vez, en una colección oculta; `poner` crea cada persona."""

    def __init__(self, coleccion_destino, periodo: int, fps: int, semilla: int = 5, excluir: tuple = (),
                 max_poligonos: int = 7000) -> None:
        self.excluir = set(excluir)
        self.max_poligonos = max_poligonos
        self.destino = coleccion_destino
        self.periodo = periodo
        self.fps = fps
        self.rng = random.Random(semilla)
        self.oculta = bpy.data.collections.new("mixamo_originales")
        bpy.context.scene.collection.children.link(self.oculta)
        self.oculta.hide_render = True
        self.oculta.hide_viewport = True
        self.personajes: dict[str, dict] = {}
        self.animaciones: dict[str, dict] = {}
        self._acciones: dict[tuple[str, str], object] = {}
        self.n = 0

    @staticmethod
    def disponible() -> bool:
        return (RAIZ / "personajes").is_dir() and any((RAIZ / "personajes").glob("*.fbx"))

    def cargar(self) -> None:
        for ruta in sorted((RAIZ / "personajes").glob("*.fbx")):
            if ruta.stem in self.excluir:
                continue
            arm, objs = _importar(ruta)
            mallas = [o for o in objs if o.type == "MESH"]
            self._mate(mallas)
            self._simplificar(mallas)
            self._reducir_texturas(mallas)
            for o in objs:
                for c in list(o.users_collection):
                    c.objects.unlink(o)
                self.oculta.objects.link(o)
            # Altura real del personaje en reposo (caja de sus mallas en el mundo)
            bpy.context.view_layer.update()
            zs = [(o.matrix_world @ Vector(c)).z for o in mallas for c in o.bound_box]
            self.personajes[ruta.stem] = {"arm": arm, "mallas": mallas, "alto": max(zs) - min(zs),
                                          "caderas": _altura_caderas(arm)}
            if arm.animation_data:
                arm.animation_data_clear()
        for ruta in sorted((RAIZ / "animaciones").glob("*.fbx")):
            arm, objs = _importar(ruta)
            accion = arm.animation_data.action
            accion.name = f"mixamo_{ruta.stem}"
            accion.use_fake_user = True
            inicio, fin = accion.frame_range
            self._en_el_sitio(accion, inicio, fin)
            self.animaciones[ruta.stem] = {"accion": accion, "inicio": inicio, "fin": fin, "caderas": _altura_caderas(arm)}
            arm.animation_data_clear()
            for o in objs:
                bpy.data.objects.remove(o, do_unlink=True)
        bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)  # mallas y texturas de las
        # animaciones (las acciones se quedan: tienen usuario falso)

    @staticmethod
    def _reducir_texturas(mallas, lado: int = 1024) -> None:
        """Las texturas de Mixamo son de 4096 px. `texture_limit_render` no evitó que la gente ocupara 2,6 GB: se
        reducen de verdad al cargarlas."""
        for o in mallas:
            for ms in o.material_slots:
                if not ms.material or not ms.material.node_tree:
                    continue
                for n in ms.material.node_tree.nodes:
                    img = getattr(n, "image", None)
                    if img and max(img.size) > lado:
                        img.scale(lado, round(lado * img.size[1] / img.size[0]))

    def _simplificar(self, mallas) -> None:
        """Cada persona se deforma aparte (no se instancia): a 30 px de alto, 28 000 polígonos por persona agotan la
        GPU. Se simplifica la malla compartida una vez, antes del esqueleto (los pesos se conservan)."""
        total = sum(len(o.data.polygons) for o in mallas)
        if total <= self.max_poligonos:
            return
        for o in mallas:
            d = o.modifiers.new("simplificar", "DECIMATE")
            d.ratio = self.max_poligonos / total
            while o.modifiers.find(d.name) > 0:
                bpy.context.view_layer.objects.active = o
                bpy.ops.object.modifier_move_up(modifier=d.name)
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=d.name)

    @staticmethod
    def _mate(mallas) -> None:
        """Los FBX «nonPBR» entran con mucho brillo especular (ropa de plástico): tela y piel mates."""
        for o in mallas:
            for ms in o.material_slots:
                mat = ms.material
                if not mat or not mat.node_tree or mat.get("mate"):
                    continue
                for n in mat.node_tree.nodes:
                    if n.type != "BSDF_PRINCIPLED":
                        continue
                    if not n.inputs["Roughness"].is_linked:
                        n.inputs["Roughness"].default_value = 0.7
                    if not n.inputs["Specular IOR Level"].is_linked:
                        n.inputs["Specular IOR Level"].default_value = 0.25
                mat["mate"] = True

    @staticmethod
    def _en_el_sitio(accion, inicio: float, fin: float) -> None:
        """Quita la deriva lineal de la cadera en el plano del suelo (Walking sin «In Place»)."""
        for c in _curvas(accion):
            if c.data_path != 'pose.bones["mixamorig:Hips"].location' or c.array_index == 1:
                continue  # el índice 1 es la altura en el espacio del hueso de las caderas de Mixamo
            v0, v1 = c.evaluate(inicio), c.evaluate(fin)
            if abs(v1 - v0) < 20:  # en centímetros del esqueleto: menos de 20 cm es balanceo, no avance
                continue
            for k in c.keyframe_points:
                t = (k.co.x - inicio) / (fin - inicio)
                d = (v1 - v0) * t
                k.co.y -= d
                k.handle_left.y -= d
                k.handle_right.y -= d
            c.update()

    def _accion(self, personaje: str, animacion: str):
        """Copia de la acción con el desplazamiento de las caderas escalado al esqueleto del personaje."""
        clave = (personaje, animacion)
        if clave in self._acciones:
            return self._acciones[clave]
        a = self.animaciones[animacion]
        factor = self.personajes[personaje]["caderas"] / a["caderas"]
        if abs(factor - 1) < 0.03:
            self._acciones[clave] = a["accion"]
            return a["accion"]
        copia = a["accion"].copy()
        copia.name = f"{a['accion'].name}_{personaje}"
        for c in _curvas(copia):
            if c.data_path == 'pose.bones["mixamorig:Hips"].location':
                for k in c.keyframe_points:
                    k.co.y *= factor
                    k.handle_left.y *= factor
                    k.handle_right.y *= factor
                c.update()
        self._acciones[clave] = copia
        return copia

    def poner(self, animacion: str, pos, rot_z: float, personaje: str | None = None, alto: float | None = None,
              fundido: int = 18, desfase: float | None = None, indice: int = 0):
        """Una persona en `pos` (sus pies), mirando a `rot_z` (0 = hacia -Y, como Mixamo). Devuelve su empty raíz, que se
        puede animar (caminar). `indice` va al pass_index (máscaras)."""
        self.n += 1
        nombre = personaje or self.rng.choice(sorted(self.personajes))
        p = self.personajes[nombre]
        alto = alto or self.rng.uniform(1.62, 1.84)
        raiz = bpy.data.objects.new(f"persona_{self.n}", None)
        raiz.location = pos
        raiz.rotation_euler = (0, 0, rot_z)
        raiz.scale = (alto / p["alto"],) * 3
        self.destino.objects.link(raiz)
        arm = p["arm"].copy()
        arm.name = f"persona_{self.n}_esqueleto"
        arm.parent = raiz
        self.destino.objects.link(arm)
        for m in p["mallas"]:
            mm = m.copy()  # comparte la malla y los materiales; la deformación es de cada uno
            mm.parent = arm
            mm.pass_index = indice
            for mod in mm.modifiers:
                if mod.type == "ARMATURE":
                    mod.object = arm
            self.destino.objects.link(mm)
        self._animar(arm, self._accion(nombre, animacion), self.animaciones[animacion], fundido, desfase)
        return raiz

    def _animar(self, arm, accion, info, fundido: int, desfase: float | None) -> None:
        """Ventana de `periodo` fotogramas a velocidad real, desde un desfase al azar, con fundido de cierre."""
        escala = FPS_MIXAMO / self.fps  # fotogramas de la acción por fotograma de la escena
        inicio, fin = info["inicio"], info["fin"]
        largo = fin - inicio  # el último fotograma de Mixamo repite el primero: la acción ya es cíclica
        f_fundido = fundido * escala
        t0 = desfase if desfase is not None else self.rng.uniform(0, largo)
        t0 = inicio + f_fundido + (t0 % max(largo - f_fundido, 1))  # sin dar la vuelta durante el fundido
        ad = arm.animation_data_create()
        ad.action = None

        def tira(pista, accion_desde: float, accion_hasta: float, repeticiones: float, comienzo: float):
            s = pista.strips.new(accion.name, 1, accion)
            if hasattr(s, "action_slot") and accion.slots:
                s.action_slot = accion.slots[0]
            s.use_auto_blend = False
            s.use_sync_length = False
            s.action_frame_start, s.action_frame_end = accion_desde, accion_hasta
            s.scale = 1 / escala
            s.repeat = repeticiones
            s.frame_start_ui = comienzo  # mueve la tira entera (admite fracciones)
            return s

        # Bucle principal: la acción entera repetida, desplazada para que en el fotograma 1 esté en `t0`
        base = ad.nla_tracks.new()
        base.name = "bucle"
        antes = (t0 - inicio) / escala
        veces = math.ceil((self.periodo + antes) / (largo / escala)) + 1
        s = tira(base, inicio, fin, veces, 1 - antes)
        s.extrapolation = "HOLD"
        # Cierre: en los últimos `fundido` fotogramas entra, poco a poco, lo que precede a la pose del fotograma 1
        cierre = ad.nla_tracks.new()
        cierre.name = "cierre"
        c = tira(cierre, t0 - f_fundido, t0, 1, 1 + self.periodo - fundido)
        c.blend_in = fundido - 0.01
        c.extrapolation = "NOTHING"
