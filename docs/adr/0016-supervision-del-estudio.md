# ADR 0016 · Supervisión del estudio: simulacro, recibos de aprobación, desviaciones y conservación

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
La pantalla 9 · B (imagen asentada `09-equipo-b-simulacro.png`) añade a «Personas y accesos» lo que mira quien
supervisa un estudio:

- ¿qué pasaría si roban una cuenta?;
- ¿la crónica está intacta?;
- ¿lo que se aprobó es lo que se publicó?;
- ¿los accesos siguen siendo los acordados?;
- ¿cuánto ocupa todo y qué se puede liberar?

Ninguna de estas tarjetas puede ser decorado. El simulacro no puede cambiar nada real. La crónica registra acciones
sobre recursos, nunca «X accedió a…».

## Decisión
1. **Simulacro de cuenta comprometida** (`GET /v1/studios/{id}/drill/{user_id}`, `app/oversight.py:drill`): una función
   pura sobre la matriz de permisos (`app/permissions.py`) y las reglas del guardián.
   - Una planta es **alcanzable** (coral, candado abierto) si la cuenta puede cambiar algo en ella sin nadie más.
   - Es **protegida** si sus permisos solo sirven con la llave de otra persona: dar la segunda llave a un despliegue,
     o aprobar un cambio crítico de LiveOps.
   - Lanzar despliegues alcanza producción solo si la regla está en una llave.
   - Cambiar la configuración queda acotado al corredor seguro.
   - Quien puede **invitar** tiene una vía de escalada: con una cuenta suya daría la segunda llave. El simulacro lo dice,
     en vez de esconderlo.
   - Solo lee: no escribe en la crónica ni en ninguna tabla.
2. **Recibos de aprobación** (`GET /receipts`): cada aprobación queda atada a la huella exacta de lo aprobado.
   - Qué se ata: el sha256 de la build, de los valores de configuración o de la versión del asset.
   - `deploy.approved` guarda ahora `build_id` y `sha256`.
   - Estados: **vigente**, **sustituido** (ya hay otra versión aprobada), **hay que aprobar de nuevo** (salió una
     versión nueva después) o **no cuadra** (lo aprobado cambió por debajo).
3. **Desviaciones** (`GET /access-drift`, `POST /access-agreement`, tabla `access_agreements`): el propietario fija una
   foto de los accesos.
   - Qué entra en la foto: rol, juegos y fin del pase de cada miembro, y las llaves de cada regla.
   - Cada diferencia con la foto de ahora se enseña, primero lo que da más acceso. Lo que lo reduce también, porque
     tampoco estaba acordado.
   - «Darlos por buenos» guarda la foto nueva y deja en la crónica (`access.agreed`) la lista de lo aceptado.
4. **Conservación de builds** (`retention_rules`, `GET/PUT /retention`, `POST /storage/cleanup`): se guardan las N
   builds más recientes de cada juego y plataforma.
   - **Nunca se liberan** las publicadas en algún entorno ni las de un despliegue activo (también la base).
   - Liberar borra el archivo del almacenamiento y deja la build en el historial con estado `purged` y `purged_at`;
     ya no se puede desplegar.
   - El simulador calcula sin borrar. La regla guardada la aplica la tarea de fondo de los pases (`run_pass_expiry`).
   - En la demo solo se simula (409).
5. **Crónica verificada** en la pantalla: el mismo `GET /audit/verify` de la fase 2. Si un hash no cuadra, el sello dice
   «Registro manipulado» y en qué entrada, con borde de grieta y latido (nunca solo color).
6. En la web, el simulacro es un **modo** (botón rojo «Simulacro · no se cambia nada real» junto a las pestañas, o
   `?simulacro`) que recoloca la pantalla como en la imagen: simulación a la izquierda, edificio en coral, conexiones y
   crónica abajo, resumen, almacenamiento y simulador de limpieza a la derecha.

## Consecuencias
- El simulacro y el edificio no repiten la lógica de permisos: la API la calcula y la web la pinta.
- Los recibos dependen de que cada aprobación guarde su huella. Las de antes de este bloque se dan por vigentes si no
  hay una versión posterior.
- Liberar es irreversible: hace falta confirmarlo en un diálogo, queda en la crónica (`storage.cleaned`) y solo puede
  hacerlo quien edita el estudio.
- Lo que la imagen enseña y aún no existe (Discord, GitHub, Blender, Godot, Ollama en Conexiones) sigue fuera hasta
  que haya una integración que se pueda comprobar.
