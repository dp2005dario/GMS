"""Rol para las copias de seguridad: solo lectura de todo, sin ser superusuario.

- `pg_read_all_data`: puede leer cualquier tabla (también las de Keycloak) sin permiso de escritura.
- `BYPASSRLS`: Row Level Security no le esconde filas; una copia que se salta estudios no sirve.
- `CREATEDB`: tras cada copia la restaura en una base temporal para comprobar que se puede recuperar.

Si `GMS_BACKUP_DB_PASSWORD` no está definida (por ejemplo en los tests), el rol existe pero no puede entrar.

Revision ID: 0008
Revises: 0007
"""

import os

from alembic import op

revision = "0008"
down_revision = "0007"


def upgrade() -> None:
    password = os.environ.get("GMS_BACKUP_DB_PASSWORD", "").replace("'", "''")
    login = f"LOGIN PASSWORD '{password}'" if password else "NOLOGIN"
    op.execute(f"""
        DO $$ BEGIN
            IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'gms_backup') THEN
                CREATE ROLE gms_backup {login} BYPASSRLS CREATEDB;
            ELSE
                ALTER ROLE gms_backup {login} BYPASSRLS CREATEDB;
            END IF;
        END $$;
    """)
    op.execute("GRANT pg_read_all_data TO gms_backup")


def downgrade() -> None:
    op.execute("REVOKE pg_read_all_data FROM gms_backup")
    op.execute("DROP ROLE IF EXISTS gms_backup")
