# ADR 0015 · Personas y accesos: edificio 3D, guardián de producción, uso de permisos y salida segura

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
La pantalla 9 · A (imagen asentada `09-equipo-a-accesos.png`) presenta el equipo como un edificio: una planta por
departamento, un simulador que enseña qué puertas abre cada rol o persona y, a los lados, el guardián de producción, el
pase de freelance, la limpieza de permisos, la actividad, las reglas, el almacenamiento y las conexiones. Para que no
sea un decorado, cada pieza tiene que salir de datos reales:

- las plantas y sus estados, de la misma matriz de permisos que aplica la API (`app/permissions.py`);
- «doble llave para publicar en producción» tiene que frenar de verdad un despliegue;
- «N accesos sin usar en 30 días» tiene que medir algo sin vigilar a nadie;
- cuando alguien se va, sus cosas no pueden quedar huérfanas ni cambiar de autor.

Correcciones de la lluvia de ideas que se respetan:

- las plantas sin acceso, en gris;
- la crónica registra acciones sobre recursos, nunca «X accedió a…»;
- el cartel del edificio dice «Estudio Cronos»;
- cada conexión con el color de su estado, sin pintar «Conectado» sin una comprobación real;
- la presencia, solo voluntaria.

## Decisión
1. **Motor de escenas 3D propio y pequeño** (`apps/web/src/scene/engine.ts`) sobre Three.js, que reutilizarán las
   demás pantallas 3D.
   - Órbita limitada, vuelos de cámara y bloom.
   - Dibuja solo cuando algo cambia y se pausa fuera de la vista.
   - Presupuesto de rendimiento: sin bloom y a resolución 1 si los fotogramas tardan, y sin giro automático si se
     dibuja por software.
   - `prefers-reduced-motion`: sin animaciones automáticas, y los vuelos de cámara son saltos.
   - El edificio es procedural (sin modelos que descargar) y va en un trozo diferido.
   - `scene/support.ts` decide 3D o Vista 2D sin importar Three.js.
   - **Vista 2D** accesible con la misma información, y ascensor manejable con teclado.
   - Descartado react-three-fiber: más dependencias y otro modelo de ciclo de vida para una escena que se actualiza
     con cuatro métodos.
2. **Zonas = plantas, definidas en la matriz de permisos** (`ZONES` en `app/permissions.py`).
   - Cada permiso de escritura pertenece a una sola zona.
   - `zone_state(zona, rol, pase)` da tres estados: la abre, solo la ve, cerrada.
   - La web no repite la lógica: un fixture que genera la API (`apps/web/src/fixtures/permissions.json`) lo comprueban
     pytest (que está al día) y vitest (que la web calcula lo mismo).
3. **Guardián de producción** con tabla `guard_rules` (estudio, acción, 1–2 aprobaciones).
   - `deploys.production` es configurable por un propietario (`studio.rules`).
   - Con 2 llaves, un despliegue a prod nace en estado `awaiting`, sin Release y al 0 %. Otra persona con
     `deploys.approve` lo aprueba (empieza) o lo rechaza (se cancela).
   - Nadie se aprueba a sí mismo.
   - `liveops.critical` sigue fijo en 2 llaves (ADR 0005).
4. **Uso de permisos sin vigilancia** (`permission_uses`).
   - Al escribir una entrada de la crónica, se guarda la *última fecha* en que cada persona usó cada permiso. Es un
     upsert de una fila por persona y permiso.
   - No se guarda qué hizo, ni cuándo entra, ni cuánto tiempo pasa dentro.
   - La limpieza propone bajar a un rol más ligero solo si con él podría seguir haciendo todo lo que sí usa. Si no,
     «Se queda como está», que silencia el aviso 30 días.
5. **Presencia voluntaria**: disponible, ocupado o ausente, puesta a mano y caducada a las 8 h. Sin presencia, «No
   comparte». GMS no la deduce de la actividad.
6. **Salida segura**.
   - `assets.owner_id` (responsable) es distinto de `created_by` (autor, que nunca cambia).
   - La salida revoca la membresía y sus invitaciones pendientes, y pasa los assets a quien se elija.
   - Un pase que caduca entrega sus assets a quien le invitó, con una tarea de fondo cada 10 minutos.
   - Todo queda en la crónica.
7. **Invitaciones por correo** opcionales con el SMTP de Keycloak (`GMS_SMTP_*`, Mailpit en local).
   - El enlace sigue siendo de un solo uso y solo se guarda su sha256 (ADR 0013).
   - La demo nunca envía correo.
8. **Almacenamiento y conexiones reales**.
   - El almacenamiento se mide listando el bucket por estudio y tipo, con una cuota de 25 GB.
   - Las conexiones comprueban Keycloak, RustFS, SMTP, el worker de IA y Jaeger, y dicen qué deja de funcionar si
     caen.
   - Las integraciones externas (Discord, GitHub, motores…) se enseñarán cuando existan de verdad.

## Consecuencias
- Positivas:
  - La pantalla no puede mentir: si la matriz cambia, cambian el edificio y el simulador, y un test lo avisa.
  - La comprobación de conexiones ya encontró un fallo real: el worker de IA devolvía 500 en todas sus rutas por la
    telemetría nativa de FastAPI.
- Negativas:
  - Un despliegue a prod con doble llave espera a una persona. En la demo, Noelia o Lucía aprueban en segundos lo
    que propone el visitante.
  - Medir el almacenamiento lista el bucket en cada petición. Vale para cuotas de GB; con muchos objetos habrá que
    guardarlo en caché o llevar la cuenta al subir.
  - Three.js por software (sin GPU) es lento: el motor lo detecta y deja de animar.
