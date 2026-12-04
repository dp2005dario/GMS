# ADR 0010 · Copias de seguridad: pg_dump cifrado con age y restauración comprobada en cada copia

**Estado:** aceptada · **Fecha:** 2026-12-04

## Contexto
Todo lo que un estudio confía a GMS vive en PostgreSQL: juegos, builds, configuración de LiveOps, bugs, despliegues y la crónica encadenada. Las cuentas viven en la base de Keycloak. Si el disco del PC muere, o alguien borra un volumen de Docker, se pierde todo. Hay condiciones:

- **Gratis**: nada con cargos recurrentes ni por uso.
- **Cifrado**: las copias pueden acabar fuera del PC (Azure). Quien las lea no debe ver datos de los estudios.
- **Comprobado**: una copia que nunca se ha restaurado no es una copia. Es una esperanza.

## Decisión
Un servicio pequeño en **Go** (`services/backup`, imagen basada en `postgres:17-alpine` para usar `pg_dump` de la misma versión que el servidor):

1. **Cada noche a las 03:30 (Madrid)** copia las bases `gms` y `keycloak`. Si el PC estaba apagado a esa hora, la copia se hace al arrancar. Si falla, se reintenta cada hora.
2. **Instantánea compartida.** Abre una transacción `REPEATABLE READ`, exporta su instantánea (`pg_export_snapshot`) y cuenta las filas de cada tabla dentro de ella. Luego lanza `pg_dump --snapshot=…`. Así el recuento y el volcado ven exactamente los mismos datos, aunque la API siga escribiendo. También guarda la última entrada (`seq:hash`) de la crónica de cada estudio.
3. **Cifrado con [age](https://age-encryption.org)** hacia una clave pública X25519, en flujo: `pg_dump` → age → subida por partes a RustFS. No pasa nada por disco. age autentica cada bloque de 64 KB: una copia alterada o cortada da error y nunca se descifra «a medias».
4. **Restauración en cada copia.** Descarga la copia, comprueba su SHA-256, la descifra y la restaura con `pg_restore --single-transaction --exit-on-error` en una base temporal. Después compara las filas de cada tabla y la cabeza de cada crónica con lo que se contó en el paso 2. La crónica está encadenada: si la cabeza coincide, coincide toda la cadena. El resultado se guarda en el manifiesto y una copia que falla no cuenta como buena.
5. **Rol mínimo `gms_backup`** (migración 0008): `pg_read_all_data` (leer todo, escribir nada), `BYPASSRLS` (una copia filtrada por Row Level Security perdería estudios) y `CREATEDB` (para la base temporal de comprobación). No es superusuario. La contraseña se pasa a las herramientas por `PGPASSWORD`, no en la línea de órdenes.
6. **Retención abuelo-padre-hijo:** la última copia de cada uno de los últimos 7 días, 4 semanas y 6 meses. Las copias que fallaron la comprobación no ocupan hueco y se borran a la semana. La última copia buena nunca se borra.
7. **Réplica externa opcional en Azure Blob Storage** (Azure for Students, sin tarjeta): un `PUT` con una URL SAS que solo permite crear y escribir. Si roban la SAS, no se pueden leer ni borrar las réplicas. Las réplicas viejas las borra una regla de ciclo de vida de Azure.
8. **Recuperación de desastre:** `gms-backup restore` recrea los roles (se guardan con `pg_dumpall --globals-only`, sin contraseñas). Las contraseñas las fija desde el entorno con la convención `<ROL>_DB_PASSWORD`. Luego restaura la base con sus dueños y permisos y comprueba que cuadra. Sin `--confirmar` no hace nada.

## Alternativas descartadas
- **pgBackRest / WAL-G** (copia física y archivado continuo del WAL, recuperación a un instante concreto): son lo correcto con muchos datos o con un RPO de minutos. Para unos MB de datos y un RPO de 24 h, son complejidad que no se usa. Quedan para la fase 7.
- **GPG:** sirve, pero su gestión de claves y sus modos antiguos son fáciles de usar mal. age tiene una sola forma de hacerlo y está bien hecha.
- **Copiar el volumen de Docker en caliente:** el resultado puede ser inconsistente y no se puede comprobar sin parar PostgreSQL.
- **Cifrar con la clave del almacenamiento (SSE):** protege el disco del proveedor, no a quien tenga acceso al bucket.

## Consecuencias
- Medido en local: las dos bases (84 KB y 205 KB cifradas) se copian y comprueban en menos de 2 s.
- **Ensayo de desastre hecho:** en un PostgreSQL 17 nuevo y vacío, `gms-backup restore` recreó roles, contraseñas y las dos bases. Las tres crónicas pasaron `verify_chain` de la API, `gms_app` pudo entrar y Row Level Security seguía aislando estudios.
- Hay un test que lo demuestra contra PostgreSQL real en CI: una copia con un solo bit cambiado falla la comprobación, y la instantánea no incluye filas escritas durante la copia.
- **RPO de 24 h:** si el disco muere a las 03:29, se pierde casi un día. Es aceptable para un proyecto de portfolio en un PC. Para producción hace falta archivado de WAL.
- La clave privada vive en `infra/.env` para poder comprobar las copias. Quien tenga ese archivo ya tiene las contraseñas de la base, así que no añade exposición en el PC. Lo que protege el cifrado son las copias que salen del PC. **La privada debe guardarse también fuera del PC**: si el disco muere, con ella muere la única forma de leer las réplicas.
- La comprobación restaura en el mismo servidor. Prueba que la copia está entera y se restaura, pero no que el servidor de destino sea sano. El ensayo en un servidor nuevo (ver `docs/operaciones/copias-de-seguridad.md`) conviene repetirlo cada pocos meses.
- Los archivos de las builds (RustFS) no se copian: se pueden regenerar desde el CI de cada estudio, y copiarlos todos no es gratis en Azure. Se decidirá en la fase 7 junto con el alojamiento serio.
