"""Comprueba a las personas que caminan por el edificio, sin renderizar (ADR 0017).

    blender -b --factory-startup -P render/edificio/comprobar_paseo.py

Para cada caminante, en todos los fotogramas del bucle (y al cerrarlo, del último al primero):
- **mira hacia donde avanza**: ángulo entre la punta de los pies y el avance (debe ser pequeño, nunca de espaldas);
- **sin saltos**: lo que avanza de un fotograma al siguiente no pasa de lo normal, tampoco al dar la vuelta al bucle;
- **sin patinar**: el pie apoyado casi no se mueve (si el recorrido va más deprisa o más despacio que la animación,
  el pie apoyado resbala). Sugiere la velocidad del paseo que deja los pies quietos.
Sale con 1 si algo falla.
"""

import math
import runpy
import statistics
import sys
from pathlib import Path

import bpy
from mathutils import Vector

E = runpy.run_path(str(Path(__file__).with_name("escena.py")), run_name="escena")
E["construir"]()
s = bpy.context.scene
P = E["PERIODO"]
caminantes = [o for o in s.objects if o.name.startswith("persona_") and o.type == "EMPTY" and o.animation_data
              and o.animation_data.action and any(c.data_path == "location" for c in E["bk"]._curvas(o.animation_data))]
print(f"PASEO {len(caminantes)} caminantes")


def esqueleto(raiz):
    return next(c for c in raiz.children if c.type == "ARMATURE")


def punta(arm, lado):
    pb = arm.pose.bones[f"mixamorig:{lado}ToeBase"]
    return arm.matrix_world @ pb.head, arm.matrix_world @ pb.tail


datos = {o.name: [] for o in caminantes}
for f in list(range(1, P + 1)) + [P + 1, P + 2]:
    s.frame_set(f)
    for o in caminantes:
        arm = esqueleto(o)
        pies = {lado: punta(arm, lado) for lado in ("Left", "Right")}
        datos[o.name].append((f, o.matrix_world.translation.copy(), pies))

# Muebles: cajas en planta de lo que hay entre 0,3 y 1,2 m sobre el suelo de cada caminante (mesas, sillas, macetas…),
# sin la gente ni lo muy grande (suelos, paredes, cristales)
def cajas_a_la_altura(z_suelo):
    cajas = []
    for o in s.objects:
        if o.type != "MESH" or o.name.startswith("persona_") or (o.parent and o.parent.name.startswith("persona_")):
            continue
        if any(o.name.startswith(p) for p in ("persona", "cristal", "suelo", "losa", "pared", "techo")):
            continue
        esquinas = [o.matrix_world @ Vector(c) for c in o.bound_box]
        zs = [c.z for c in esquinas]
        if max(zs) < z_suelo + 0.3 or min(zs) > z_suelo + 1.2:
            continue
        xs, ys = [c.x for c in esquinas], [c.y for c in esquinas]
        if (max(xs) - min(xs)) * (max(ys) - min(ys)) > 12:
            continue
        cajas.append((o.name, min(xs), min(ys), max(xs), max(ys)))
    return cajas


fallos = 0
velocidades = []
for nombre, filas in datos.items():
    cajas = cajas_a_la_altura(filas[0][1].z)
    choques = {}
    for f, r, _ in filas:
        for n, x0, y0, x1, y1 in cajas:
            if x0 - 0.15 < r.x < x1 + 0.15 and y0 - 0.15 < r.y < y1 + 0.15:
                choques.setdefault(n, f)
    if choques:
        fallos += 1
        print(f"PASEO {nombre}: MAL · atraviesa {len(choques)} objetos: "
              + ", ".join(f"{n} (fotograma {f})" for n, f in list(choques.items())[:5]))
    else:
        print(f"PASEO {nombre}: no atraviesa nada ({len(cajas)} objetos a su altura)")
for nombre, filas in datos.items():
    peor_angulo, saltos, deslices, anim = 0.0, [], [], []
    for (f0, r0, p0), (f1, r1, p1) in zip(filas, filas[1:]):
        avance = (r1 - r0)
        avance.z = 0
        saltos.append(avance.length)
        if avance.length < 1e-6:
            continue
        frente = sum(((t - h) for h, t in p0.values()), Vector())
        frente.z = 0
        if frente.length > 1e-6:
            ang = math.degrees(avance.angle(frente))
            peor_angulo = max(peor_angulo, ang)
        # Pie apoyado: el más bajo; su velocidad a lo largo del avance
        lado = min(p0, key=lambda k: p0[k][0].z)
        v_pie = (p1[lado][0] - p0[lado][0])
        v_pie.z = 0
        deslices.append(v_pie.length)
        anim.append(avance.length - v_pie.dot(avance.normalized()))
    paso = statistics.median(saltos)
    salto_max = max(saltos)
    apoyo = statistics.median(sorted(deslices)[: max(1, len(deslices) // 4)])  # el cuarto más quieto: apoyos
    v_anim = statistics.median(anim) * E["FPS"]
    velocidades.append(v_anim)
    ok = peor_angulo < 60 and salto_max < 2.5 * paso and apoyo < 0.15 * paso
    fallos += not ok
    print(f"PASEO {nombre}: {'bien' if ok else 'MAL'} · peor ángulo {peor_angulo:.0f}° · paso {paso * E['FPS']:.2f} m/s"
          f" · mayor salto {salto_max / paso:.2f}× · pie apoyado {apoyo / paso:.0%} del paso"
          f" · la animación anda a {v_anim:.2f} m/s")
if velocidades:
    print(f"PASEO velocidad que deja los pies quietos: {statistics.median(velocidades):.2f} m/s"
          f" (VELOCIDAD_PASEO = {E['VELOCIDAD_PASEO']})")
print("PASEO", "todo bien" if not fallos else f"{fallos} caminantes con fallos")
sys.exit(1 if fallos else 0)
