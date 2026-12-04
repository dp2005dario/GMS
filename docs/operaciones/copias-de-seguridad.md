# Copias de seguridad: manual de uso y de recuperación

Decisión y motivos: [ADR 0010](../adr/0010-copias-de-seguridad.md). Todo se ejecuta desde `infra/`.

## Puesta en marcha (una vez)

1. Genera las claves de age y la contraseña del rol de copias:

   ```sh
   docker compose build backup
   docker compose run --rm --no-deps backup keygen
   ```

   Copia las dos líneas `BACKUP_AGE_*` en `infra/.env` y pon una contraseña larga en `BACKUP_DB_PASSWORD`.
2. **Guarda la clave privada (`AGE-SECRET-KEY-…`) también fuera del PC**, por ejemplo en un gestor de contraseñas o
   impresa. Sin ella no se puede leer ninguna copia.
3. `docker compose up -d --build api backup`. La API crea el rol `gms_backup` (migración 0008) y el servicio hace
   la primera copia en cuanto puede entrar.

## Día a día

| Qué | Orden |
| --- | --- |
| Ver las copias | `docker compose exec backup gms-backup list` |
| Copia ahora | `docker compose exec backup gms-backup run` |
| Comprobar una copia (restaurar en una base temporal) | `docker compose exec backup gms-backup verify --base gms --copia ultima` |
| ¿Está sana? | `docker compose ps backup` (sale `healthy` si hubo una copia buena en las últimas 26 h) |
| Registros | `docker compose logs backup --tail 50` |

Las copias están en el bucket `gms-copias` de RustFS (consola: http://localhost:9001).

## Réplica en Azure (opcional, gratis con Azure for Students)

1. En el portal crea una cuenta de almacenamiento (LRS, nivel *Cool*) y un contenedor privado `gms-copias`.
2. Genera una **SAS del contenedor** solo con permisos **Crear** y **Escribir**, con caducidad de un año.
3. Ponla en `infra/.env` como `BACKUP_AZURE_SAS_URL=https://<cuenta>.blob.core.windows.net/gms-copias?sv=…`.
4. En *Administración del ciclo de vida*, añade una regla: borrar blobs con más de 180 días.
5. `docker compose up -d backup`. En `list`, la columna RÉPLICA pasa a «sí».

Con esa SAS no se puede leer ni borrar. Para recuperar desde Azure, descarga los blobs con el portal o con
`az storage blob download-batch` y súbelos al bucket `gms-copias` de un RustFS nuevo.

## Recuperación de desastre

Caso: el disco del PC ha muerto. Tienes el repositorio, `infra/.env` (o al menos la clave privada y las
contraseñas) y las copias (en Azure, o en un disco de RustFS que sobrevivió).

1. Levanta solo lo necesario, con volúmenes nuevos:

   ```sh
   docker compose up -d postgres storage
   ```

2. Si las copias vienen de Azure, súbelas al bucket `gms-copias` conservando las rutas `postgres/<base>/…`.
3. Restaura las dos bases. `--destino` es un **superusuario** del servidor nuevo y `--confirmar` es obligatorio,
   porque la base de destino se borra:

   ```sh
   docker compose run --rm --no-deps backup restore --base gms      --destino "postgresql://<POSTGRES_USER>:<POSTGRES_PASSWORD>@postgres:5432/postgres?sslmode=disable" --confirmar
   docker compose run --rm --no-deps backup restore --base keycloak --destino "postgresql://<POSTGRES_USER>:<POSTGRES_PASSWORD>@postgres:5432/postgres?sslmode=disable" --confirmar
   ```

   Cada orden recrea los roles (`gms_app`, `gms_backup`) con las contraseñas de `infra/.env`, restaura la base con
   sus dueños, permisos y políticas de RLS, y comprueba que filas y crónicas cuadran con la copia. Para una copia
   concreta en vez de la última: `--copia 20261204T023000Z` (las marcas salen en `list`).
4. Levanta el resto: `docker compose up -d`.
5. Comprueba en la web que entras con tu cuenta y que la crónica de cada estudio sale como «íntegra».

### Ensayo (cada pocos meses)

Restaurar en un servidor aparte, sin tocar el bueno:

```sh
docker run -d --name gms-simulacro-pg --network gms_default -e POSTGRES_USER=gms -e POSTGRES_PASSWORD=<la de .env> postgres:17
docker compose run --rm --no-deps backup restore --base gms --destino "postgresql://gms:<…>@gms-simulacro-pg:5432/postgres?sslmode=disable" --confirmar
docker compose run --rm --no-deps backup restore --base keycloak --destino "postgresql://gms:<…>@gms-simulacro-pg:5432/postgres?sslmode=disable" --confirmar
docker rm -f gms-simulacro-pg
```

Último ensayo: **2026-12-04**. Las dos bases se restauraron, las 3 crónicas pasaron `verify_chain`, `gms_app` entró
y RLS seguía aislando.
