"""Personas y accesos (fase 6, bloque 6.4): presencia voluntaria, encargos, kit de bienvenida, uso de permisos,
guardián de producción y salida segura.

- `users.presence` / `presence_until`: disponibilidad que la persona decide compartir («Disponible», «Ocupado»,
  «Ausente»). Caduca sola (por defecto a las 8 horas): GMS no deduce nada de la actividad de nadie.
- `memberships.title` (puesto: «Productor»), `task` (encargo de un pase: «Animaciones del jefe final»),
  `onboarding` (pasos del kit de bienvenida marcados a mano) y `reviewed_at` (la última vez que alguien revisó sus
  accesos en «Limpieza de permisos»).
- `invitations.task`, `sent_to` y `sent_at`: el encargo viaja con la invitación, que ahora también se puede mandar
  por correo.
- `permission_uses`: la última vez que cada persona usó cada permiso (se anota al escribir la crónica). Solo dice
  «usó el permiso de subir builds el día X», nunca qué miró ni cuándo entró: es lo que necesita la limpieza de
  permisos y nada más.
- `guard_rules`: cuántas llaves pide cada acción crítica del estudio (el guardián de producción).
- `rollouts.status = 'awaiting'`, `approved_by`, `approved_at`: un lanzamiento a producción que espera la segunda llave.
- `assets.owner_id`: responsable de un asset. La autoría (`created_by`, la crónica) no cambia nunca; el responsable
  pasa a otra persona en una salida segura o cuando caduca un pase de freelance.

Revision ID: 0013
Revises: 0012
"""

from alembic import op

revision = "0013"
down_revision = "0012"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"
TENANT_CHECK = f"studio_id = {STUDIO_CTX} AND (SELECT gms_access())"


def upgrade() -> None:
    op.execute("""
        ALTER TABLE users
            ADD COLUMN presence varchar(10) CHECK (presence IN ('available', 'busy', 'away')),
            ADD COLUMN presence_until timestamptz
    """)
    op.execute("""
        ALTER TABLE memberships
            ADD COLUMN title varchar(60),
            ADD COLUMN task varchar(160),
            ADD COLUMN onboarding text[] NOT NULL DEFAULT '{}',
            ADD COLUMN reviewed_at timestamptz
    """)
    op.execute("""
        ALTER TABLE invitations
            ADD COLUMN task varchar(160),
            ADD COLUMN sent_to varchar(254),
            ADD COLUMN sent_at timestamptz
    """)

    op.execute("""
        CREATE TABLE permission_uses (
            studio_id uuid NOT NULL REFERENCES studios(id),
            user_id uuid NOT NULL REFERENCES users(id),
            permission varchar(40) NOT NULL,
            last_used_at timestamptz NOT NULL,
            PRIMARY KEY (studio_id, user_id, permission)
        )
    """)
    op.execute("""
        CREATE TABLE guard_rules (
            studio_id uuid NOT NULL REFERENCES studios(id),
            action varchar(40) NOT NULL,
            approvals smallint NOT NULL CHECK (approvals BETWEEN 1 AND 2),
            updated_by uuid REFERENCES users(id),
            updated_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (studio_id, action)
        )
    """)
    for table in ("permission_uses", "guard_rules"):
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO gms_app")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY tenant_isolation ON {table} USING ({TENANT_CHECK}) WITH CHECK ({TENANT_CHECK})")
    # Las copias de seguridad ya las leen: gms_backup tiene pg_read_all_data (migración 0008)

    op.execute("ALTER TABLE rollouts DROP CONSTRAINT IF EXISTS rollouts_status_check")
    op.execute("""
        ALTER TABLE rollouts
            ADD CONSTRAINT rollouts_status_check
                CHECK (status IN ('awaiting', 'running', 'paused', 'completed', 'rolled_back', 'cancelled')),
            ADD COLUMN approved_by uuid REFERENCES users(id),
            ADD COLUMN approved_at timestamptz
    """)
    # Uno vivo por entorno y plataforma, contando el que espera la segunda llave
    op.execute("DROP INDEX rollouts_one_live")
    op.execute(
        "CREATE UNIQUE INDEX rollouts_one_live ON rollouts (environment_id, platform) "
        "WHERE status IN ('awaiting', 'running', 'paused')"
    )

    op.execute("ALTER TABLE assets ADD COLUMN owner_id uuid REFERENCES users(id)")
    op.execute("UPDATE assets SET owner_id = created_by")


def downgrade() -> None:
    op.execute("ALTER TABLE assets DROP COLUMN owner_id")
    op.execute("UPDATE rollouts SET status = 'cancelled' WHERE status = 'awaiting'")
    op.execute("DROP INDEX rollouts_one_live")
    op.execute(
        "CREATE UNIQUE INDEX rollouts_one_live ON rollouts (environment_id, platform) "
        "WHERE status IN ('running', 'paused')"
    )
    op.execute("ALTER TABLE rollouts DROP CONSTRAINT rollouts_status_check")
    op.execute("""
        ALTER TABLE rollouts
            ADD CONSTRAINT rollouts_status_check
                CHECK (status IN ('running', 'paused', 'completed', 'rolled_back', 'cancelled')),
            DROP COLUMN approved_by,
            DROP COLUMN approved_at
    """)
    op.execute("DROP TABLE guard_rules, permission_uses")
    op.execute("ALTER TABLE invitations DROP COLUMN task, DROP COLUMN sent_to, DROP COLUMN sent_at")
    op.execute(
        "ALTER TABLE memberships DROP COLUMN title, DROP COLUMN task, DROP COLUMN onboarding, DROP COLUMN reviewed_at"
    )
    op.execute("ALTER TABLE users DROP COLUMN presence, DROP COLUMN presence_until")
