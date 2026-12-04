"""Supervisión del estudio (fase 6, bloque 6.5): accesos acordados, reglas de conservación y builds liberadas.

- `access_agreements`: la foto de los accesos que el estudio dio por buenos (quién tiene qué rol, qué pases y qué
  reglas del guardián). Lo que cambie después y no esté en la foto es una «desviación» hasta que un propietario la
  acepte (o la deshaga). Una fila por estudio: la última foto acordada.
- `retention_rules`: cuántas builds se conservan de cada juego y plataforma. Las más antiguas se liberan (se borra el
  archivo, la build sigue en el historial y en la crónica). Nunca se liberan las que están publicadas en algún
  entorno ni las de un despliegue en curso.
- `builds.status = 'purged'` y `builds.purged_at`: build liberada por una regla de conservación.

Revision ID: 0014
Revises: 0013
"""

from alembic import op

revision = "0014"
down_revision = "0013"

STUDIO_CTX = "nullif(current_setting('app.studio_id', true), '')::uuid"
TENANT_CHECK = f"studio_id = {STUDIO_CTX} AND (SELECT gms_access())"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE access_agreements (
            studio_id uuid PRIMARY KEY REFERENCES studios(id),
            snapshot jsonb NOT NULL,
            agreed_by uuid REFERENCES users(id),
            agreed_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    op.execute("""
        CREATE TABLE retention_rules (
            studio_id uuid PRIMARY KEY REFERENCES studios(id),
            keep_builds smallint NOT NULL CHECK (keep_builds BETWEEN 1 AND 100),
            updated_by uuid REFERENCES users(id),
            updated_at timestamptz NOT NULL DEFAULT now()
        )
    """)
    for table in ("access_agreements", "retention_rules"):
        op.execute(f"GRANT SELECT, INSERT, UPDATE, DELETE ON {table} TO gms_app")
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"CREATE POLICY tenant_isolation ON {table} USING ({TENANT_CHECK}) WITH CHECK ({TENANT_CHECK})")

    op.execute("ALTER TABLE builds DROP CONSTRAINT IF EXISTS builds_status_check")
    op.execute("""
        ALTER TABLE builds
            ADD CONSTRAINT builds_status_check CHECK (status IN ('pending_upload', 'uploaded', 'failed', 'purged')),
            ADD COLUMN purged_at timestamptz
    """)


def downgrade() -> None:
    op.execute("UPDATE builds SET status = 'failed' WHERE status = 'purged'")
    op.execute("ALTER TABLE builds DROP CONSTRAINT builds_status_check")
    op.execute("""
        ALTER TABLE builds
            ADD CONSTRAINT builds_status_check CHECK (status IN ('pending_upload', 'uploaded', 'failed')),
            DROP COLUMN purged_at
    """)
    op.execute("DROP TABLE access_agreements, retention_rules")
