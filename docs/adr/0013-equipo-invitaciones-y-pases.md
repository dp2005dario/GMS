# ADR 0013 · Equipo: invitaciones por enlace, pases de freelance en RLS y una sola matriz de permisos

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
Hasta ahora quien creaba un estudio era su único miembro: no había forma de traer al equipo. Un estudio real mezcla
plantilla fija con **freelances** (una animadora para un juego durante dos semanas, una QA externa para un playtest).
A esas personas hay que darles acceso solo a lo suyo y quitárselo a tiempo, porque lo habitual es que nadie se acuerde
de hacerlo.

Las condiciones son las de siempre: **gratis** (sin servicio de email de pago) y **registro abierto**. Además, la
seguridad no puede depender de que cada endpoint recuerde un filtro.

## Decisión
1. **Invitación = enlace con un secreto, no un email.** No hay un servicio de email gratuito y fiable, y quien
   invita ya tiene su canal (Discord, Slack, WhatsApp).
   - Formato: `gmsinv_` + 256 bits aleatorios.
   - El secreto va en el **fragmento** (`/invitacion#t=…`): el navegador no lo envía nunca al servidor ni a los logs
     de Caddy.
   - La base solo guarda su **SHA-256**, y la crónica registra que la invitación existe, nunca el secreto.
   - Es de **un solo uso** y caduca entre 1 hora y 30 días (por defecto, 7).
   - Se puede revocar. Al aceptarla se bloquea su fila con `FOR UPDATE`: dos personas con el mismo enlace no pueden
     entrar las dos.
   - Si no hay cuenta, la web guarda el secreto en `sessionStorage`, manda a Keycloak con `prompt=create` (registro
     abierto) y al volver acepta.
2. **Pase de freelance = la misma membresía, con dos límites.**
   - Límites: `game_ids` (solo esos juegos) y `expires_at` (hasta esa fecha).
   - Un pase limitado a juegos solo admite roles de trabajo (desarrollo, QA, arte, lectura). Nada que gestione el
     estudio entero.
   - Al caducar, la fila no se borra: el equipo lo ve como «pase caducado» y lo puede renovar con un clic.
3. **Los límites se aplican en PostgreSQL (RLS), no solo en la API.** Dos funciones SQL `STABLE`:
   - `gms_access()`: si la petición es de una persona, exige una membresía **activa y no caducada** en el estudio del
     contexto;
   - `gms_games()`: devuelve sus juegos.

   Cada política `tenant_isolation` las usa como `(SELECT …)`. Así PostgreSQL las calcula **una vez por consulta**
   (InitPlan), no una vez por fila: está medido con `EXPLAIN ANALYZE`.

   Las tablas con `game_id` filtran además por juego. Sin `app.user_id` (tareas de sistema, claves de los juegos) se
   sigue aislando solo por estudio, como antes.

   Resultado: aunque un endpoint olvidara comprobar algo, un pase caducado no lee ni una fila. Los tests lo comprueban
   con SQL directo como `gms_app`.
4. **Una sola fuente de verdad para los permisos** (`app/permissions.py`).
   - Cada permiso tiene una clave, los roles que lo tienen y si vale para un pase.
   - Los routers piden `require("assets.upload")` en vez de listas de roles sueltas.
   - La web pinta la matriz con `GET /v1/permissions`, que sale de la misma tabla.
   - Un test recorre la matriz con una persona de cada rol y comprueba que la API da 403 **si y solo si** la matriz
     dice que no.
5. **Lo del estudio entero no es para pases**: crónica, equipo, invitaciones, ajustes y presupuestos.
   - En la base, la crónica sigue legible para cualquier miembro activo, porque encadenar el hash exige leer la
     entrada anterior.
   - El bloqueo para los pases está en la API.
   - El flujo de eventos en tiempo real de un pase solo trae eventos de sus juegos, y se corta con `access.expired`
     cuando llega la fecha.
6. **Reglas del equipo**, comprobadas en la API con el estudio bloqueado (`FOR UPDATE`) para que dos cambios a la vez
   no se las salten:
   - nadie cambia su propio acceso;
   - a un propietario solo lo nombra o lo toca otro propietario;
   - **el último propietario activo no puede irse ni dejar de serlo**.

   Todo va a la crónica, que ahora se puede filtrar por tipo de acción, persona y recurso, se pagina por `seq` y
   enseña la verificación de la cadena.

## Alternativas descartadas
- **Email con un servicio externo** (SendGrid, Resend…): las capas gratuitas cambian, piden dominio verificado y
  meten un proveedor más. Un enlace de un solo uso es igual de seguro y funciona hoy.
- **Grupos y roles en Keycloak**: Keycloak se queda solo con la identidad, y los permisos viven donde viven los datos.
  Así RLS puede usarlos, y caducar un pase no depende de sincronizar dos sistemas.
- **Una tarea que borre los pases caducados**: deja una ventana entre que caduca y que pasa la tarea, y además pierde
  el historial. Comprobar la fecha en cada consulta no deja ventana y cuesta una subconsulta por consulta.
- **Filtrar los juegos solo en la API**: cada endpoint nuevo sería un sitio más donde olvidarlo.

## Consecuencias
- Los juegos no se pueden llamar «equipo»: `/:estudio/equipo` es la página del equipo, y la API añade `-juego` al
  identificador.
- Un asset subido por un pase tiene que ser de uno de sus juegos: si fuera de todo el estudio, el pase no lo vería
  después.
- En la demo, el visitante es compartido: no puede salir ni ser quitado. Las invitaciones de la demo se pueden crear y
  abrir para verlas, pero no sirven para entrar.
- La demo trae equipo sembrado: un pase activo (Iván, arte, solo Cripta Cronos), uno caducado (Paula, QA) e
  invitaciones en todos los estados.
