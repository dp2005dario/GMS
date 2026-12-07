"""Complemento de Blender: «Subir al museo de GMS».

Exporta la selección (o la escena) a GLB y la sube con la CLI de GMS (`gms asset push … --origin blender`), así en
el museo sale «Subido desde Blender». No guarda tokens: usa la sesión de la CLI (`gms login`) y el proyecto de la
carpeta del .blend (`gms init`).

Instalar: Editar › Preferencias › Complementos › Instalar desde disco… → este archivo.
Usar: Archivo › Exportar › Museo de GMS (.glb).
"""

import shutil
import subprocess
import tempfile
from pathlib import Path

import bpy
from bpy.props import BoolProperty, EnumProperty, StringProperty
from bpy.types import Operator

bl_info = {
    "name": "GMS · Subir al museo",
    "author": "GMS",
    "version": (1, 0, 0),
    "blender": (4, 2, 0),
    "location": "Archivo › Exportar › Museo de GMS (.glb)",
    "description": "Exporta a GLB y lo sube al museo de assets de GMS con la CLI",
    "category": "Import-Export",
}

KINDS = [
    ("character", "Personaje", ""),
    ("prop", "Objeto", ""),
    ("environment", "Escenario", ""),
    ("vehicle", "Vehículo", ""),
    ("weapon", "Arma", ""),
    ("animation", "Animación", ""),
]


class GMS_OT_subir(Operator):
    bl_idname = "gms.subir_al_museo"
    bl_label = "Subir al museo de GMS"
    bl_description = "Exporta a GLB y lo sube al museo de assets de GMS"

    kind: EnumProperty(name="Tipo", items=KINDS, default="prop")
    to: StringProperty(name="Versión nueva de", description="Slug de un asset que ya existe (vacío: asset nuevo)")
    note: StringProperty(name="Nota", description="Qué cambió en esta versión")
    selection: BoolProperty(name="Solo la selección", default=True)

    def invoke(self, context, event):
        return context.window_manager.invoke_props_dialog(self)

    def execute(self, context):
        gms = shutil.which("gms")
        if gms is None:
            self.report({"ERROR"}, "No encuentro la CLI «gms»: instálala con «go install ./cmd/gms» y abre Blender de nuevo")
            return {"CANCELLED"}
        nombre = Path(bpy.data.filepath).stem if bpy.data.filepath else "asset"
        carpeta = Path(bpy.data.filepath).parent if bpy.data.filepath else Path.cwd()
        with tempfile.TemporaryDirectory() as tmp:
            ruta = Path(tmp) / f"{nombre}.glb"
            bpy.ops.export_scene.gltf(
                filepath=str(ruta), export_format="GLB", use_selection=self.selection, export_extras=True
            )
            orden = [gms, "asset", "push", str(ruta), "--origin", "blender", "--no-wait"]
            orden += ["--to", self.to] if self.to else ["--kind", self.kind]
            if self.note:
                orden += ["--note", self.note]
            resultado = subprocess.run(orden, cwd=carpeta, capture_output=True, text=True, encoding="utf-8")
        if resultado.returncode != 0:
            self.report({"ERROR"}, (resultado.stderr or resultado.stdout).strip()[-300:] or "La CLI de GMS falló")
            return {"CANCELLED"}
        self.report({"INFO"}, "Subido al museo de GMS: se está procesando")
        return {"FINISHED"}


def menu(self, context):
    self.layout.operator(GMS_OT_subir.bl_idname, text="Museo de GMS (.glb)")


def register():
    bpy.utils.register_class(GMS_OT_subir)
    bpy.types.TOPBAR_MT_file_export.append(menu)


def unregister():
    bpy.types.TOPBAR_MT_file_export.remove(menu)
    bpy.utils.unregister_class(GMS_OT_subir)
