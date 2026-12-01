"""Juegos archivables y bandeja de salida de eventos (patrón outbox).

Revision ID: 0003
Revises: 0002
"""

from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade() -> None:
    op.execute("ALTER TABLE games ADD COLUMN archived_at timestamptz")

    # Cada acción que entra en la crónica deja también un evento aquí, en la MISMA transacción.
    # Un proceso aparte lo publica en Redis Streams: si Redis cae, nada se pierde; se publica después.
    op.execute("""
        CREATE TABLE outbox (
            id bigserial PRIMARY KEY,
            studio_id uuid NOT NULL REFERENCES studios(id),
            event_type varchar(60) NOT NULL,
            resource_type varchar(40) NOT NULL,
            resource_id uuid,
            payload jsonb NOT NULL DEFAULT '{}',
            created_at timestamptz NOT NULL DEFAULT now(),
            published_at timestamptz
        )
    """)
    op.execute("CREATE INDEX outbox_pending_idx ON outbox (id) WHERE published_at IS NULL")
    # La API solo puede escribir eventos, no leerlos: el publicador usa su propia conexión.
    op.execute("GRANT INSERT ON outbox TO gms_app")
    op.execute("GRANT USAGE ON SEQUENCE outbox_id_seq TO gms_app")


def downgrade() -> None:
    op.execute("DROP TABLE outbox")
    op.execute("ALTER TABLE games DROP COLUMN archived_at")
